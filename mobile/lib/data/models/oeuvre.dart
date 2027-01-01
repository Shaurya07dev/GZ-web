/// Mirrors the backend `OeuvreArtworkView`, `OeuvreTransferView` and
/// `OeuvrePassportView` shapes (backend/packages/db/src/oeuvre.ts).
///
/// Plain classes (not freezed): they're read-only data from the server
/// and only crossed once per screen. If a future feature needs in-place
/// edits with copyWith, convert then — not pre-emptively.
library;

enum OeuvreArtForm { painting, sculpture, photography, print, mixedMedia, digital, other }

String oeuvreArtFormLabel(OeuvreArtForm form) => switch (form) {
  OeuvreArtForm.painting => 'Painting',
  OeuvreArtForm.sculpture => 'Sculpture',
  OeuvreArtForm.photography => 'Photography',
  OeuvreArtForm.print => 'Print',
  OeuvreArtForm.mixedMedia => 'Mixed media',
  OeuvreArtForm.digital => 'Digital',
  OeuvreArtForm.other => 'Other',
};

/// Server wire format uses snake_case `mixed_media`; map explicitly rather
/// than trusting `name` since Dart enum members cannot have underscores
/// without the awkward `mixed_media` shape.
String oeuvreArtFormWire(OeuvreArtForm form) => switch (form) {
  OeuvreArtForm.mixedMedia => 'mixed_media',
  _ => form.name,
};

OeuvreArtForm? oeuvreArtFormFromWire(String? wire) => switch (wire) {
  'painting' => OeuvreArtForm.painting,
  'sculpture' => OeuvreArtForm.sculpture,
  'photography' => OeuvreArtForm.photography,
  'print' => OeuvreArtForm.print,
  'mixed_media' => OeuvreArtForm.mixedMedia,
  'digital' => OeuvreArtForm.digital,
  'other' => OeuvreArtForm.other,
  _ => null,
};

enum OeuvreReviewStatus { draft, submitted, approved, rejected }

OeuvreReviewStatus oeuvreReviewStatusFromWire(String? wire) => switch (wire) {
  'submitted' => OeuvreReviewStatus.submitted,
  'approved' => OeuvreReviewStatus.approved,
  'rejected' => OeuvreReviewStatus.rejected,
  _ => OeuvreReviewStatus.draft,
};

String oeuvreReviewStatusLabel(OeuvreReviewStatus status) => switch (status) {
  OeuvreReviewStatus.draft => 'Draft',
  OeuvreReviewStatus.submitted => 'In review',
  OeuvreReviewStatus.approved => 'Approved',
  OeuvreReviewStatus.rejected => 'Needs changes',
};

enum OeuvreFeeStatus { unpaid, paid }

OeuvreFeeStatus oeuvreFeeStatusFromWire(String? wire) =>
    wire == 'paid' ? OeuvreFeeStatus.paid : OeuvreFeeStatus.unpaid;

enum OeuvreFeeCurrency { inr, usd }

OeuvreFeeCurrency? oeuvreFeeCurrencyFromWire(String? wire) => switch (wire) {
  'INR' => OeuvreFeeCurrency.inr,
  'USD' => OeuvreFeeCurrency.usd,
  _ => null,
};

class OeuvreArtwork {
  const OeuvreArtwork({
    required this.id,
    required this.ownerId,
    required this.title,
    required this.description,
    required this.artForm,
    required this.medium,
    required this.dimensions,
    required this.artistName,
    required this.photoPaths,
    required this.passportId,
    required this.hasNfc,
    required this.reviewStatus,
    required this.isCommission,
    required this.feeStatus,
    required this.createdAt,
    required this.updatedAt,
    this.yearCreated,
    this.acquiredNote,
    this.weightKg,
    this.pricePaise,
    this.productCode,
    this.rejectReason,
    this.submittedAt,
    this.reviewedAt,
    this.feeAmountPaise,
    this.feeCurrency,
    this.feePaidAt,
  });

  final String id;
  final String ownerId;
  final String title;
  final String description;
  final OeuvreArtForm artForm;
  final String medium;
  final String dimensions;
  final String artistName;
  final int? yearCreated;
  final String? acquiredNote;
  final double? weightKg;
  /// Asking price in paise. Null = "Price on request". Shown on
  /// passport under the title per 1 Jan 2027 owner directive.
  final int? pricePaise;
  /// Short human-readable ID — "GZO000123". Null on pre-1-Jan-2027
  /// pieces.
  final String? productCode;
  final List<String> photoPaths;
  final String passportId;
  final bool hasNfc;
  final OeuvreReviewStatus reviewStatus;
  final String? rejectReason;
  final DateTime? submittedAt;
  final DateTime? reviewedAt;
  final bool isCommission;
  final OeuvreFeeStatus feeStatus;
  final int? feeAmountPaise;
  final OeuvreFeeCurrency? feeCurrency;
  final DateTime? feePaidAt;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory OeuvreArtwork.fromJson(Map<String, dynamic> json) => OeuvreArtwork(
    id: json['id'] as String,
    ownerId: json['ownerId'] as String,
    title: json['title'] as String? ?? '',
    description: json['description'] as String? ?? '',
    artForm: oeuvreArtFormFromWire(json['artForm'] as String?) ?? OeuvreArtForm.other,
    medium: json['medium'] as String? ?? '',
    dimensions: json['dimensions'] as String? ?? '',
    artistName: json['artistName'] as String? ?? '',
    yearCreated: (json['yearCreated'] as num?)?.toInt(),
    acquiredNote: json['acquiredNote'] as String?,
    weightKg: (json['weightKg'] as num?)?.toDouble(),
    pricePaise: (json['pricePaise'] as num?)?.toInt(),
    productCode: json['productCode'] as String?,
    photoPaths: ((json['photoPaths'] as List?) ?? const []).cast<String>(),
    passportId: json['passportId'] as String? ?? '',
    hasNfc: json['hasNfc'] as bool? ?? false,
    reviewStatus: oeuvreReviewStatusFromWire(json['reviewStatus'] as String?),
    rejectReason: json['rejectReason'] as String?,
    submittedAt: _parseDate(json['submittedAt']),
    reviewedAt: _parseDate(json['reviewedAt']),
    isCommission: json['isCommission'] as bool? ?? false,
    feeStatus: oeuvreFeeStatusFromWire(json['feeStatus'] as String?),
    feeAmountPaise: (json['feeAmountPaise'] as num?)?.toInt(),
    feeCurrency: oeuvreFeeCurrencyFromWire(json['feeCurrency'] as String?),
    feePaidAt: _parseDate(json['feePaidAt']),
    createdAt: _parseDate(json['createdAt']) ?? DateTime.fromMillisecondsSinceEpoch(0),
    updatedAt: _parseDate(json['updatedAt']) ?? DateTime.fromMillisecondsSinceEpoch(0),
  );
}

enum OeuvreTransferStatus { pending, accepted, rejected, expired, cancelled }

OeuvreTransferStatus oeuvreTransferStatusFromWire(String? wire) => switch (wire) {
  'accepted' => OeuvreTransferStatus.accepted,
  'rejected' => OeuvreTransferStatus.rejected,
  'expired' => OeuvreTransferStatus.expired,
  'cancelled' => OeuvreTransferStatus.cancelled,
  _ => OeuvreTransferStatus.pending,
};

String oeuvreTransferStatusLabel(OeuvreTransferStatus status) => switch (status) {
  OeuvreTransferStatus.pending => 'Pending',
  OeuvreTransferStatus.accepted => 'Accepted',
  OeuvreTransferStatus.rejected => 'Rejected',
  OeuvreTransferStatus.expired => 'Expired',
  OeuvreTransferStatus.cancelled => 'Cancelled',
};

class OeuvreTransferContact {
  const OeuvreTransferContact({this.email, this.phone});
  final String? email;
  final String? phone;

  factory OeuvreTransferContact.fromJson(Map<String, dynamic> json) =>
      OeuvreTransferContact(
        email: json['email'] as String?,
        phone: json['phone'] as String?,
      );
}

enum OeuvreTransferFeeStatus { unpaid, paid, notApplicable }

OeuvreTransferFeeStatus oeuvreTransferFeeStatusFromWire(String? wire) => switch (wire) {
  'paid' => OeuvreTransferFeeStatus.paid,
  'not_applicable' => OeuvreTransferFeeStatus.notApplicable,
  _ => OeuvreTransferFeeStatus.unpaid,
};

class OeuvreTransfer {
  const OeuvreTransfer({
    required this.id,
    required this.artworkId,
    required this.artworkTitle,
    required this.fromUserId,
    required this.toContact,
    required this.toUserId,
    required this.status,
    required this.initiatedAt,
    required this.expiresAt,
    required this.givingPricePaise,
    required this.feeAmountPaise,
    required this.artistRoyaltyPaise,
    required this.platformFeePaise,
    required this.feeStatus,
    this.decidedAt,
    this.reason,
    this.feePaidAt,
  });

  final String id;
  final String artworkId;
  final String artworkTitle;
  final String fromUserId;
  final OeuvreTransferContact toContact;
  final String? toUserId;
  final OeuvreTransferStatus status;
  final DateTime initiatedAt;
  final DateTime? decidedAt;
  final String? reason;
  final DateTime expiresAt;
  final int givingPricePaise;
  final int feeAmountPaise;
  final int artistRoyaltyPaise;
  final int platformFeePaise;
  final OeuvreTransferFeeStatus feeStatus;
  final DateTime? feePaidAt;

  factory OeuvreTransfer.fromJson(Map<String, dynamic> json) => OeuvreTransfer(
    id: json['id'] as String,
    artworkId: json['artworkId'] as String? ?? '',
    artworkTitle: json['artworkTitle'] as String? ?? '(artwork removed)',
    fromUserId: json['fromUserId'] as String? ?? '',
    toContact: OeuvreTransferContact.fromJson(
      (json['toContact'] as Map?)?.cast<String, dynamic>() ?? const {},
    ),
    toUserId: json['toUserId'] as String?,
    status: oeuvreTransferStatusFromWire(json['status'] as String?),
    initiatedAt: _parseDate(json['initiatedAt']) ?? DateTime.fromMillisecondsSinceEpoch(0),
    decidedAt: _parseDate(json['decidedAt']),
    reason: json['reason'] as String?,
    expiresAt: _parseDate(json['expiresAt']) ?? DateTime.fromMillisecondsSinceEpoch(0),
    givingPricePaise: (json['givingPricePaise'] as num?)?.toInt() ?? 0,
    feeAmountPaise: (json['feeAmountPaise'] as num?)?.toInt() ?? 0,
    artistRoyaltyPaise: (json['artistRoyaltyPaise'] as num?)?.toInt() ?? 0,
    platformFeePaise: (json['platformFeePaise'] as num?)?.toInt() ?? 0,
    feeStatus: oeuvreTransferFeeStatusFromWire(json['feeStatus'] as String?),
    feePaidAt: _parseDate(json['feePaidAt']),
  );
}

/// The fee-intent response for a resale transfer — shape of
/// /v2/oeuvre/transfers/:id/fee/intent.
class OeuvreTransferFeeIntent {
  const OeuvreTransferFeeIntent({
    required this.razorpayOrderId,
    required this.razorpayKeyId,
    required this.amountPaise,
    required this.givingPricePaise,
    required this.artistRoyaltyPaise,
    required this.platformFeePaise,
    required this.displayAmount,
  });

  final String razorpayOrderId;
  final String razorpayKeyId;
  final int amountPaise;
  final int givingPricePaise;
  final int artistRoyaltyPaise;
  final int platformFeePaise;
  final String displayAmount;

  factory OeuvreTransferFeeIntent.fromJson(Map<String, dynamic> json) =>
      OeuvreTransferFeeIntent(
        razorpayOrderId: json['razorpayOrderId'] as String? ?? '',
        razorpayKeyId: json['razorpayKeyId'] as String? ?? '',
        amountPaise: (json['amountPaise'] as num?)?.toInt() ?? 0,
        givingPricePaise: (json['givingPricePaise'] as num?)?.toInt() ?? 0,
        artistRoyaltyPaise: (json['artistRoyaltyPaise'] as num?)?.toInt() ?? 0,
        platformFeePaise: (json['platformFeePaise'] as num?)?.toInt() ?? 0,
        displayAmount: json['displayAmount'] as String? ?? '',
      );
}

class OeuvrePassportChain {
  const OeuvrePassportChain({
    required this.userId,
    required this.displayName,
    required this.sinceAt,
    this.untilAt,
  });
  final String userId;
  final String displayName;
  final DateTime sinceAt;
  final DateTime? untilAt;

  factory OeuvrePassportChain.fromJson(Map<String, dynamic> json) =>
      OeuvrePassportChain(
        userId: json['userId'] as String? ?? '',
        displayName: json['displayName'] as String? ?? '',
        sinceAt: _parseDate(json['sinceAt']) ?? DateTime.fromMillisecondsSinceEpoch(0),
        untilAt: _parseDate(json['untilAt']),
      );
}

class OeuvrePassport {
  const OeuvrePassport({
    required this.passportId,
    required this.artworkId,
    required this.currentOwnerId,
    required this.currentOwnerDisplayName,
    required this.chain,
    this.artwork,
  });

  final String passportId;
  final String artworkId;
  final String currentOwnerId;
  final String currentOwnerDisplayName;
  final List<OeuvrePassportChain> chain;
  final OeuvrePassportArtwork? artwork;

  factory OeuvrePassport.fromJson(Map<String, dynamic> json) => OeuvrePassport(
    passportId: json['passportId'] as String? ?? '',
    artworkId: json['artworkId'] as String? ?? '',
    currentOwnerId: json['currentOwnerId'] as String? ?? '',
    currentOwnerDisplayName: json['currentOwnerDisplayName'] as String? ?? '',
    chain: ((json['chain'] as List?) ?? const [])
        .map((row) => OeuvrePassportChain.fromJson((row as Map).cast<String, dynamic>()))
        .toList(),
    artwork: json['artwork'] is Map
        ? OeuvrePassportArtwork.fromJson((json['artwork'] as Map).cast<String, dynamic>())
        : null,
  );
}

class OeuvrePassportArtwork {
  const OeuvrePassportArtwork({
    required this.title,
    required this.artForm,
    required this.medium,
    required this.dimensions,
    required this.artistName,
    required this.isCommission,
    required this.photoPaths,
    this.yearCreated,
    this.acquiredNote,
  });

  final String title;
  final OeuvreArtForm artForm;
  final String medium;
  final String dimensions;
  final String artistName;
  final int? yearCreated;
  final String? acquiredNote;
  final bool isCommission;
  final List<String> photoPaths;

  factory OeuvrePassportArtwork.fromJson(Map<String, dynamic> json) =>
      OeuvrePassportArtwork(
        title: json['title'] as String? ?? '',
        artForm: oeuvreArtFormFromWire(json['artForm'] as String?) ?? OeuvreArtForm.other,
        medium: json['medium'] as String? ?? '',
        dimensions: json['dimensions'] as String? ?? '',
        artistName: json['artistName'] as String? ?? '',
        yearCreated: (json['yearCreated'] as num?)?.toInt(),
        acquiredNote: json['acquiredNote'] as String?,
        isCommission: json['isCommission'] as bool? ?? false,
        photoPaths: ((json['photoPaths'] as List?) ?? const []).cast<String>(),
      );
}

/// The POST /fee/intent response — everything the Razorpay checkout sheet
/// needs plus the exact amount the server committed the user to.
class OeuvreFeeIntent {
  const OeuvreFeeIntent({
    required this.amountPaise,
    required this.currency,
    required this.keyId,
    required this.orderId,
    required this.description,
    this.prefillName,
    this.prefillEmail,
    this.prefillContact,
  });

  final int amountPaise;
  final OeuvreFeeCurrency currency;
  final String keyId;
  final String orderId;
  final String description;
  final String? prefillName;
  final String? prefillEmail;
  final String? prefillContact;

  factory OeuvreFeeIntent.fromJson(Map<String, dynamic> json) {
    final prefill = json['prefill'];
    final prefillMap = prefill is Map
        ? prefill.cast<String, dynamic>()
        : const <String, dynamic>{};
    return OeuvreFeeIntent(
      amountPaise: (json['amountPaise'] as num?)?.toInt() ?? 0,
      currency: oeuvreFeeCurrencyFromWire(json['currency'] as String?) ?? OeuvreFeeCurrency.inr,
      keyId: json['keyId'] as String? ?? '',
      orderId: json['orderId'] as String? ?? '',
      description: json['description'] as String? ?? 'GalleryZone Oeuvre registration',
      prefillName: prefillMap['name'] as String?,
      prefillEmail: prefillMap['email'] as String?,
      prefillContact: prefillMap['contact'] as String?,
    );
  }
}

DateTime? _parseDate(Object? value) {
  if (value == null) return null;
  if (value is String && value.isNotEmpty) return DateTime.tryParse(value);
  return null;
}

/// What the /v1/me/profile endpoint returns for an Oeuvre user. Only the
/// fields the mobile profile page edits are typed; the server sends more
/// but the extras are opaque to this client.
class OeuvreProfile {
  const OeuvreProfile({
    required this.uid,
    required this.email,
    this.fullName,
    this.phone,
    this.bankAccountMasked,
    this.ifsc,
    this.bankHolderName,
  });

  final String uid;
  final String email;
  final String? fullName;
  final String? phone;
  final String? bankAccountMasked;
  final String? ifsc;
  final String? bankHolderName;

  bool get hasBankAccount =>
      (bankAccountMasked?.isNotEmpty ?? false) && (ifsc?.isNotEmpty ?? false);

  factory OeuvreProfile.fromJson(Map<String, dynamic> json) => OeuvreProfile(
    uid: (json['uid'] as String?) ?? '',
    email: (json['email'] as String?) ?? '',
    fullName: json['fullName'] as String?,
    phone: json['phone'] as String?,
    bankAccountMasked: json['bankAccountMasked'] as String?,
    ifsc: json['ifsc'] as String?,
    bankHolderName: json['bankHolderName'] as String?,
  );
}

/// The /v2/oeuvre/earnings response.
class OeuvreEarnings {
  const OeuvreEarnings({
    required this.balancePaise,
    required this.minWithdrawalPaise,
    required this.canWithdraw,
    required this.bankAccountOnFile,
    required this.withdrawals,
  });

  final int balancePaise;
  final int minWithdrawalPaise;
  final bool canWithdraw;
  final bool bankAccountOnFile;
  final List<OeuvreWithdrawal> withdrawals;

  factory OeuvreEarnings.fromJson(Map<String, dynamic> json) => OeuvreEarnings(
    balancePaise: (json['balancePaise'] as num?)?.toInt() ?? 0,
    minWithdrawalPaise: (json['minWithdrawalPaise'] as num?)?.toInt() ?? 100000,
    canWithdraw: json['canWithdraw'] as bool? ?? false,
    bankAccountOnFile: json['bankAccountOnFile'] as bool? ?? false,
    withdrawals: ((json['withdrawals'] as List?) ?? const [])
        .map((row) =>
            OeuvreWithdrawal.fromJson((row as Map).cast<String, dynamic>()))
        .toList(),
  );
}

enum OeuvreWithdrawalStatus { pending, completed, rejected, failed }

OeuvreWithdrawalStatus oeuvreWithdrawalStatusFromWire(String? wire) =>
    switch (wire) {
      'completed' => OeuvreWithdrawalStatus.completed,
      'rejected' => OeuvreWithdrawalStatus.rejected,
      'failed' => OeuvreWithdrawalStatus.failed,
      _ => OeuvreWithdrawalStatus.pending,
    };

class OeuvreWithdrawal {
  const OeuvreWithdrawal({
    required this.id,
    required this.amountPaise,
    required this.status,
    required this.requestedAt,
    this.processedAt,
  });

  final String id;
  final int amountPaise;
  final OeuvreWithdrawalStatus status;
  final DateTime requestedAt;
  final DateTime? processedAt;

  factory OeuvreWithdrawal.fromJson(Map<String, dynamic> json) =>
      OeuvreWithdrawal(
        id: (json['id'] as String?) ?? '',
        amountPaise: (json['amountPaise'] as num?)?.toInt() ?? 0,
        status: oeuvreWithdrawalStatusFromWire(json['status'] as String?),
        requestedAt: _parseDate(json['requestedAt']) ??
            DateTime.fromMillisecondsSinceEpoch(0),
        processedAt: _parseDate(json['processedAt']),
      );
}
