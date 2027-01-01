// ignore_for_file: use_null_aware_elements

import '../../core/api/api_client.dart';
import '../../core/api/api_error.dart';
import '../../core/api/json_utils.dart';
import '../models/oeuvre.dart';
import '../repositories/oeuvre_repository.dart';

/// Real-API implementation of [OeuvreRepository] — hits `/v2/oeuvre/*` on
/// the NestJS backend. The route map is held authoritatively in
/// `backend/packages/contracts/src/api-routes.ts`.
class RemoteOeuvreRepository implements OeuvreRepository {
  RemoteOeuvreRepository(this.api);

  final ApiClient api;

  @override
  Future<void> enable() async {
    await api.post('/v2/oeuvre/enable');
  }

  @override
  Future<List<OeuvreArtwork>> myArtworks() async {
    final rows = await api.getList('/v2/oeuvre/artworks');
    return rows.map(OeuvreArtwork.fromJson).toList();
  }

  @override
  Future<OeuvreArtwork?> getArtwork(String id) async {
    try {
      final json = await api.getMap('/v2/oeuvre/artworks/${Uri.encodeComponent(id)}');
      return OeuvreArtwork.fromJson(json);
    } on ApiError catch (error) {
      if (error.isNotFound) return null;
      rethrow;
    }
  }

  @override
  Future<OeuvreArtwork> createArtwork({
    required String title,
    required String description,
    required OeuvreArtForm artForm,
    required String medium,
    required String dimensions,
    required String artistName,
    int? yearCreated,
    String? acquiredNote,
    double? weightKg,
    int? pricePaise,
  }) async {
    final json = asMap(await api.post('/v2/oeuvre/artworks', body: {
      'title': title.trim(),
      'description': description.trim(),
      'artForm': oeuvreArtFormWire(artForm),
      'medium': medium.trim(),
      'dimensions': dimensions.trim(),
      'artistName': artistName.trim(),
      if (yearCreated != null) 'yearCreated': yearCreated,
      if (acquiredNote != null && acquiredNote.trim().isNotEmpty)
        'acquiredNote': acquiredNote.trim(),
      if (weightKg != null) 'weightKg': weightKg,
      if (pricePaise != null) 'pricePaise': pricePaise,
    }));
    return OeuvreArtwork.fromJson(json);
  }

  @override
  Future<OeuvreArtwork> updateArtwork(
    String id, {
    String? title,
    String? description,
    OeuvreArtForm? artForm,
    String? medium,
    String? dimensions,
    String? artistName,
    int? yearCreated,
    String? acquiredNote,
    double? weightKg,
    int? pricePaise,
  }) async {
    final json = asMap(await api.patch(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(id)}',
      body: {
        if (title != null) 'title': title.trim(),
        if (description != null) 'description': description.trim(),
        if (artForm != null) 'artForm': oeuvreArtFormWire(artForm),
        if (medium != null) 'medium': medium.trim(),
        if (dimensions != null) 'dimensions': dimensions.trim(),
        if (artistName != null) 'artistName': artistName.trim(),
        if (yearCreated != null) 'yearCreated': yearCreated,
        if (acquiredNote != null) 'acquiredNote': acquiredNote.trim(),
        if (weightKg != null) 'weightKg': weightKg,
        if (pricePaise != null) 'pricePaise': pricePaise,
      },
    ));
    return OeuvreArtwork.fromJson(json);
  }

  @override
  Future<void> deleteArtwork(String id) async {
    await api.delete('/v2/oeuvre/artworks/${Uri.encodeComponent(id)}');
  }

  @override
  Future<OeuvreArtwork> linkNfc({
    required String artworkId,
    required String tagUid,
  }) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(artworkId)}/nfc/link',
      body: {'tagUid': tagUid},
    ));
    return OeuvreArtwork.fromJson(json);
  }

  @override
  Future<OeuvreArtwork> lockNfc(String artworkId) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(artworkId)}/nfc/lock',
    ));
    return OeuvreArtwork.fromJson(json);
  }

  @override
  Future<OeuvreArtwork> uploadPhoto({
    required String artworkId,
    required List<int> bytes,
    required String contentType,
  }) async {
    // 10 MB server cap. Check client-side so we fail fast instead of
    // making the user wait for the upload to reject.
    if (bytes.length > 10 * 1024 * 1024) {
      throw ApiError(
        status: 400,
        code: 'photo_too_large',
        message: 'Photo is larger than 10 MB. Resize it and try again.',
      );
    }
    final slot = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(artworkId)}/photos/upload-url',
      body: {'contentType': contentType, 'contentLength': bytes.length},
    ));
    final uploadUrl = slot['uploadUrl'] as String;
    final key = slot['key'] as String;
    final headers = <String, String>{
      for (final entry in asMap(slot['headers']).entries)
        entry.key: '${entry.value}',
    };
    await api.putToSignedUrl(uploadUrl, bytes, headers: headers);
    final confirmed = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(artworkId)}/photos/confirm',
      body: {'key': key},
    ));
    return OeuvreArtwork.fromJson(confirmed);
  }

  @override
  Future<OeuvreArtwork> submitForReview(String id) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(id)}/submit-for-review',
    ));
    return OeuvreArtwork.fromJson(json);
  }

  @override
  Future<OeuvreFeeIntent> createFeeIntent(String artworkId) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(artworkId)}/fee/intent',
    ));
    return OeuvreFeeIntent.fromJson(json);
  }

  @override
  Future<OeuvreArtwork> verifyFee(
    String artworkId, {
    required String razorpayOrderId,
    required String razorpayPaymentId,
    required String razorpaySignature,
  }) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/artworks/${Uri.encodeComponent(artworkId)}/fee/verify',
      body: {
        'razorpayOrderId': razorpayOrderId,
        'razorpayPaymentId': razorpayPaymentId,
        'razorpaySignature': razorpaySignature,
      },
    ));
    return OeuvreArtwork.fromJson(json);
  }

  @override
  Future<List<OeuvreTransfer>> myTransfers() async {
    final rows = await api.getList('/v2/oeuvre/transfers');
    return rows.map(OeuvreTransfer.fromJson).toList();
  }

  @override
  Future<OeuvreTransfer> initiateTransfer({
    required String artworkId,
    required String toEmail,
    required int givingPricePaise,
    String? toPhone,
  }) async {
    final json = asMap(await api.post('/v2/oeuvre/transfers', body: {
      'artworkId': artworkId,
      'toEmail': toEmail.trim(),
      'givingPricePaise': givingPricePaise,
      if (toPhone != null && toPhone.trim().isNotEmpty) 'toPhone': toPhone.trim(),
    }));
    // Initiate currently returns {transferId, toUserId} not the full view;
    // the mobile list screen refreshes right after, so we fetch the row by
    // id from listMy ... actually, simpler: return a lightweight stub
    // and let the caller re-fetch via the provider. But the method
    // signature promises an OeuvreTransfer, and the UI uses the returned
    // id to navigate to the fee-pay screen. Treat the returned map as the
    // transfer when it looks full; otherwise reconstruct from the id.
    if (json.containsKey('artworkId')) {
      return OeuvreTransfer.fromJson(json);
    }
    final transferId = json['transferId'] as String? ?? '';
    final rows = await myTransfers();
    final match = rows.where((t) => t.id == transferId).toList();
    if (match.isEmpty) {
      throw ApiError(
        status: 500,
        code: 'post_initiate_missing',
        message: 'Transfer was initiated but could not be read back',
      );
    }
    return match.first;
  }

  @override
  Future<OeuvreTransferFeeIntent> createTransferFeeIntent(String transferId) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/transfers/${Uri.encodeComponent(transferId)}/fee/intent',
    ));
    return OeuvreTransferFeeIntent.fromJson(json);
  }

  @override
  Future<OeuvreTransfer> verifyTransferFee(
    String transferId, {
    required String razorpayOrderId,
    required String razorpayPaymentId,
    required String razorpaySignature,
  }) async {
    // Poll through the UPI "authorized but not captured yet" lag window
    // so a successful Razorpay payment never gets reported as a failure
    // just because its capture is still finalising on Razorpay's side.
    // The server returns `{paid: false, processing: true}` while capture
    // is in flight; retry with a 2s pause up to ~20s total. Fixes the
    // 22 Dec 2026 client report where paying on Razorpay bounced the
    // user back to the pay-fee screen with an "order id" error.
    for (var i = 0; i < 10; i++) {
      final res = asMap(await api.post(
        '/v2/oeuvre/transfers/${Uri.encodeComponent(transferId)}/fee/verify',
        body: {
          'razorpayOrderId': razorpayOrderId,
          'razorpayPaymentId': razorpayPaymentId,
          'razorpaySignature': razorpaySignature,
        },
      ));
      if (res['paid'] == true) break;
      if (res['processing'] != true) break;
      await Future<void>.delayed(const Duration(seconds: 2));
    }
    // The verify endpoint returns {paid, feePaidAt}, not the transfer row.
    // Pull the fresh row for callers who want it.
    final rows = await myTransfers();
    final match = rows.where((t) => t.id == transferId).toList();
    if (match.isEmpty) {
      throw ApiError(
        status: 500,
        code: 'post_verify_missing',
        message: 'Fee verified but the transfer could not be read back',
      );
    }
    return match.first;
  }

  @override
  Future<OeuvreTransfer> acceptTransfer(String transferId) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/transfers/${Uri.encodeComponent(transferId)}/accept',
    ));
    return OeuvreTransfer.fromJson(json);
  }

  @override
  Future<OeuvreTransfer> rejectTransfer(
    String transferId, {
    required String reason,
  }) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/transfers/${Uri.encodeComponent(transferId)}/reject',
      body: {'reason': reason.trim()},
    ));
    return OeuvreTransfer.fromJson(json);
  }

  @override
  Future<OeuvreTransfer> cancelTransfer(String transferId) async {
    final json = asMap(await api.post(
      '/v2/oeuvre/transfers/${Uri.encodeComponent(transferId)}/cancel',
    ));
    return OeuvreTransfer.fromJson(json);
  }

  @override
  Future<OeuvrePassport?> getPassport(String passportId) async {
    try {
      final json = await api.getMap(
        '/v1/verify/oeuvre/${Uri.encodeComponent(passportId)}',
        auth: false,
      );
      return OeuvrePassport.fromJson(json);
    } on ApiError catch (error) {
      if (error.isNotFound) return null;
      rethrow;
    }
  }

  @override
  Future<OeuvreProfile> getProfile() async {
    final json = await api.getMap('/v1/me/profile');
    return OeuvreProfile.fromJson(json);
  }

  @override
  Future<OeuvreProfile> updateProfile({
    String? fullName,
    String? phone,
    String? bankAccountNumber,
    String? ifsc,
    String? bankHolderName,
  }) async {
    final body = <String, dynamic>{};
    if (fullName != null) body['fullName'] = fullName.trim();
    if (phone != null) body['phone'] = phone.trim();
    if (bankAccountNumber != null) {
      body['bankAccountNumber'] = bankAccountNumber.trim();
    }
    if (ifsc != null) body['ifsc'] = ifsc.trim().toUpperCase();
    if (bankHolderName != null) body['bankHolderName'] = bankHolderName.trim();
    final json = asMap(await api.patch('/v1/me/profile', body: body));
    return OeuvreProfile.fromJson(json);
  }

  @override
  Future<OeuvreEarnings> getEarnings() async {
    final json = await api.getMap('/v2/oeuvre/earnings');
    return OeuvreEarnings.fromJson(json);
  }

  @override
  Future<void> requestPayout(int amountPaise) async {
    await api.post('/v2/oeuvre/withdrawals', body: {'amountPaise': amountPaise});
  }
}
