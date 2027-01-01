import '../models/oeuvre.dart';

/// galleryzone.art self-custody collector platform, mobile side. Mirrors the
/// web app's `frontend-art/lib/oeuvre-service.ts` surface against the same
/// backend routes (`/v2/oeuvre/*`).
abstract class OeuvreRepository {
  /// Opt an existing account into Oeuvre. Idempotent — safe to call on a
  /// user that's already got the role.
  Future<void> enable();

  /// The signed-in user's Oeuvre artworks, newest first.
  Future<List<OeuvreArtwork>> myArtworks();

  /// One artwork. Null if it doesn't exist or isn't owned by the caller.
  Future<OeuvreArtwork?> getArtwork(String id);

  /// Create a new artwork in draft state. Returns the freshly-serialised row.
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
  });

  /// Edit a draft or rejected artwork. The server refuses edits once the
  /// piece is in `submitted` or `approved` state.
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
  });

  /// Delete an unlinked artwork + its passport. The server refuses once an
  /// NFC tag is linked.
  Future<void> deleteArtwork(String id);

  /// Upload a photo: picks a presigned GCS PUT URL from the API, PUTs the
  /// raw bytes to it, then tells the API to append the resulting key to the
  /// artwork's photo list. `contentType` must be image/jpeg|png|webp;
  /// bytes must be ≤ 10 MB (server enforces both). Returns the updated
  /// artwork row.
  Future<OeuvreArtwork> uploadPhoto({
    required String artworkId,
    required List<int> bytes,
    required String contentType,
  });

  /// Record the NFC tag UID we wrote to the chip. Server refuses if the
  /// artwork isn't approved for NFC yet. Returns the updated artwork.
  Future<OeuvreArtwork> linkNfc({
    required String artworkId,
    required String tagUid,
  });

  /// Mark the NFC tag as permanently locked (static-lock bytes on the
  /// chip have been set). Returns the updated artwork. Idempotent —
  /// safe to re-call for a chip already recorded as locked.
  Future<OeuvreArtwork> lockNfc(String artworkId);

  /// Owner submits draft (or rejected) piece for admin review. The server
  /// refuses unless the fee is paid, the title is set, the artist name is
  /// set, and there's at least one photo.
  Future<OeuvreArtwork> submitForReview(String id);

  /// Create a Razorpay order for this artwork's one-time registration fee.
  /// Idempotent — reuses the existing order id if the piece already has one
  /// awaiting capture.
  Future<OeuvreFeeIntent> createFeeIntent(String artworkId);

  /// Verify the fee capture with Razorpay (server re-reads from the gateway
  /// — never trusts the browser-only callback) and mark the piece fee-paid.
  Future<OeuvreArtwork> verifyFee(
    String artworkId, {
    required String razorpayOrderId,
    required String razorpayPaymentId,
    required String razorpaySignature,
  });

  /// Every transfer touching the signed-in account, both directions.
  Future<List<OeuvreTransfer>> myTransfers();

  /// Owner initiates an ownership transfer to someone identified by email
  /// (and optional phone) at a declared [givingPricePaise]. The sender's
  /// 5% resale fee is computed server-side from this (2% artist royalty
  /// to the original registrant, 3% platform). The recipient CANNOT
  /// accept until the sender captures the fee — see
  /// [createTransferFeeIntent] + [verifyTransferFee].
  Future<OeuvreTransfer> initiateTransfer({
    required String artworkId,
    required String toEmail,
    required int givingPricePaise,
    String? toPhone,
  });

  /// Create (or resume) a Razorpay order for the sender's 5% resale fee
  /// on a pending transfer. Idempotent server-side.
  Future<OeuvreTransferFeeIntent> createTransferFeeIntent(String transferId);

  /// Verify the resale-fee capture with Razorpay and mark the transfer
  /// fee-paid. The server re-reads the gateway (never trusts the browser
  /// callback) and writes the OeuvreSettlement ledger row in the same
  /// transaction. Returns the updated transfer.
  Future<OeuvreTransfer> verifyTransferFee(
    String transferId, {
    required String razorpayOrderId,
    required String razorpayPaymentId,
    required String razorpaySignature,
  });

  /// The recipient accepts. Ownership shifts atomically.
  Future<OeuvreTransfer> acceptTransfer(String transferId);

  /// The recipient rejects with a reason.
  Future<OeuvreTransfer> rejectTransfer(String transferId, {required String reason});

  /// The sender cancels a still-pending transfer.
  Future<OeuvreTransfer> cancelTransfer(String transferId);

  /// Public passport (same shape the web verify page uses). Returns null
  /// when the id doesn't resolve — same 404 the public endpoint returns.
  Future<OeuvrePassport?> getPassport(String passportId);

  /// The signed-in user's profile, as /v1/me/profile returns it. Only
  /// the Oeuvre-relevant fields are typed; the server sends more.
  Future<OeuvreProfile> getProfile();

  /// Patch the profile. `bankAccountNumber` is the full (raw) number
  /// the user typed; the server stores only a masked version and
  /// returns bankAccountMasked in subsequent reads.
  Future<OeuvreProfile> updateProfile({
    String? fullName,
    String? phone,
    String? bankAccountNumber,
    String? ifsc,
    String? bankHolderName,
  });

  /// Oeuvre artist-royalty balance + withdrawal history.
  Future<OeuvreEarnings> getEarnings();

  /// Request a payout from the Oeuvre royalty balance. Server checks
  /// ≥ minWithdrawalPaise, available balance, bank account on profile.
  Future<void> requestPayout(int amountPaise);
}
