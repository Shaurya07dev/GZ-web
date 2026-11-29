import 'dart:async';
import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../models/nfc.dart';
import '../repositories/nfc_repository.dart';

/// Offline-tolerant wrapper around [NfcRepository] (audit 10.1).
///
/// The physical lock on the NFC chip is irreversible: once the lock
/// bytes are set on the tag, there's no "unlock" — the server HAS to
/// learn about it eventually or the artwork is stuck "linked but not
/// locked" forever on the admin console. In the field, artists lock
/// tags in galleries and basements where cellular signal drops; the
/// previous implementation just threw and the lock state was lost.
///
/// This wrapper catches connectivity errors on [confirmLinked] and
/// [confirmLocked], persists the call in SharedPreferences, and retries
/// on every subsequent interaction with the repository (and when the
/// app foregrounds). Only [confirmLocked] is business-critical — the
/// server side treats confirmLocked as idempotent (same artwork+tag
/// returns the same state), so retrying is safe. Caller still gets a
/// synthesized "optimistic" NfcState so the UI advances.
class OfflineQueuedNfcRepository implements NfcRepository {
  OfflineQueuedNfcRepository(this.inner, this.prefs);

  final NfcRepository inner;
  final SharedPreferences prefs;

  static const _queueKey = 'nfc.offline_queue.v1';

  @override
  Future<NfcCheckAction> check(
    String artworkId,
    String tagUid,
    NfcIntent intent,
  ) =>
      inner.check(artworkId, tagUid, intent);

  @override
  Future<NfcState> confirmLinked(String artworkId, String tagUid) async {
    unawaited(_flushQueue());
    try {
      return await inner.confirmLinked(artworkId, tagUid);
    } on Object catch (e) {
      if (!_looksTransient(e)) rethrow;
      await _enqueue(_QueuedCall.linked(artworkId, tagUid));
      return _optimisticState(
        artworkId: artworkId,
        tagUid: tagUid,
        linked: true,
        locked: false,
      );
    }
  }

  @override
  Future<NfcState> confirmLocked(String artworkId, String tagUid) async {
    unawaited(_flushQueue());
    try {
      final state = await inner.confirmLocked(artworkId, tagUid);
      return state;
    } on Object catch (e) {
      if (!_looksTransient(e)) rethrow;
      await _enqueue(_QueuedCall.locked(artworkId, tagUid));
      return _optimisticState(
        artworkId: artworkId,
        tagUid: tagUid,
        linked: true,
        locked: true,
      );
    }
  }

  @override
  Future<void> reportFailure(
    String artworkId,
    NfcFailureStep step,
    String message, {
    String? tagUid,
  }) =>
      inner.reportFailure(artworkId, step, message, tagUid: tagUid);

  /// Call this when the app returns to the foreground or regains
  /// connectivity so pending confirmLink / confirmLock calls get a
  /// chance to replay.
  Future<void> flushNow() => _flushQueue();

  Future<void> _enqueue(_QueuedCall call) async {
    final list = _readQueue();
    // Dedupe on (artworkId, kind) — if the same artwork's lock failed
    // twice offline we only need to replay once; the server is
    // idempotent.
    list.removeWhere(
      (q) => q.artworkId == call.artworkId && q.kind == call.kind,
    );
    list.add(call);
    await prefs.setString(_queueKey, jsonEncode(list.map((q) => q.toJson()).toList()));
  }

  List<_QueuedCall> _readQueue() {
    final raw = prefs.getString(_queueKey);
    if (raw == null || raw.isEmpty) return [];
    try {
      final parsed = jsonDecode(raw) as List;
      return parsed
          .whereType<Map>()
          .map((m) => _QueuedCall.fromJson(Map<String, dynamic>.from(m)))
          .toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> _flushQueue() async {
    final list = _readQueue();
    if (list.isEmpty) return;
    final survivors = <_QueuedCall>[];
    for (final q in list) {
      try {
        if (q.kind == 'linked') {
          await inner.confirmLinked(q.artworkId, q.tagUid);
        } else if (q.kind == 'locked') {
          await inner.confirmLocked(q.artworkId, q.tagUid);
        }
      } on Object catch (e) {
        if (_looksTransient(e)) {
          // Still offline / server still flaky — keep it queued.
          survivors.add(q);
        }
        // Non-transient (4xx with the user's wrong input) — drop it;
        // the admin can clean up. Logging to Sentry is handled by the
        // caller that reported the original failure.
      }
    }
    if (survivors.isEmpty) {
      await prefs.remove(_queueKey);
    } else {
      await prefs.setString(_queueKey, jsonEncode(survivors.map((q) => q.toJson()).toList()));
    }
  }

  /// Transient = network / 5xx / timeout. Business errors (409, 404,
  /// "wrong tag for this piece") are caller-visible and should NOT be
  /// queued, because a queued replay would just hit the same error.
  bool _looksTransient(Object e) {
    final msg = e.toString().toLowerCase();
    return msg.contains('socket') ||
        msg.contains('timeout') ||
        msg.contains('timed out') ||
        msg.contains('network') ||
        msg.contains('connection') ||
        msg.contains('unreachable') ||
        msg.contains('5') && (msg.contains('http 5') || msg.contains('status: 5'));
  }

  NfcState _optimisticState({
    required String artworkId,
    required String tagUid,
    required bool linked,
    required bool locked,
  }) {
    // The queue will reconcile with the server shortly; the UI just
    // needs to advance. Stamp times are the client's local clock —
    // the server values will overwrite on the next refresh.
    // NfcState carries timestamps as ISO strings (same shape the API
    // returns), not DateTime — the model parses them lazily when
    // the UI needs a comparable value.
    final nowIso = DateTime.now().toUtc().toIso8601String();
    return NfcState(
      artworkId: artworkId,
      tagUid: tagUid,
      linkedAt: linked ? nowIso : null,
      lockedAt: locked ? nowIso : null,
    );
  }
}

class _QueuedCall {
  _QueuedCall(this.artworkId, this.tagUid, this.kind);

  factory _QueuedCall.linked(String artworkId, String tagUid) =>
      _QueuedCall(artworkId, tagUid, 'linked');

  factory _QueuedCall.locked(String artworkId, String tagUid) =>
      _QueuedCall(artworkId, tagUid, 'locked');

  factory _QueuedCall.fromJson(Map<String, dynamic> m) => _QueuedCall(
        m['artworkId'] as String? ?? '',
        m['tagUid'] as String? ?? '',
        m['kind'] as String? ?? 'locked',
      );

  final String artworkId;
  final String tagUid;
  final String kind;

  Map<String, dynamic> toJson() => {
        'artworkId': artworkId,
        'tagUid': tagUid,
        'kind': kind,
      };
}
