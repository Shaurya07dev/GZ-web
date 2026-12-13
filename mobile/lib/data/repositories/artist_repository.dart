import '../models/artist_portal.dart';
import '../models/artwork.dart';
import '../models/customer.dart';
import '../models/mou.dart';
import '../models/pricing_rules.dart';
import '../models/order.dart';

/// What the artist submits from the upload screen. `artistPrice` is the
/// artist's own figure — the customer price is derived from it, and this
/// value never appears in a customer-facing payload (SAD §8.7).
class SubmitArtworkInput {
  const SubmitArtworkInput({
    required this.title,
    required this.description,
    required this.category,
    required this.medium,
    required this.artistPrice,
    required this.listingType,
    required this.images,
    required this.asDraft,
    this.dimensions,
    this.yearCreated,
    this.physical,
    this.artworkType,
    this.paintingStyle,
    this.exclusive = false,
  });

  final String title;
  final String description;
  final String category;
  final String medium;
  final double artistPrice;
  final ListingType listingType;
  final List<ArtworkImage> images;

  /// Draft stays with the artist; otherwise it enters the review queue.
  final bool asDraft;

  /// `L x W [x H] unit`, written by the form (ASCII `x`, unit `in` or `cm`) —
  /// the API derives the size band from this exact shape.
  final String? dimensions;
  final int? yearCreated;

  /// One of the 28 regional Indian art traditions, or artist-supplied text.
  final String? artworkType;

  /// Which painting tradition — only asked when the category is painting.
  final String? paintingStyle;

  /// One-way declaration: once an accepted artwork is exclusive, the backend
  /// refuses attempts to clear it.
  final bool exclusive;

  /// Weight, framing and packing. Required in practice once the aggregator
  /// channel is picked — see [missingForAggregator].
  final ArtworkPhysical? physical;
}

/// The piece was created and is safe as a draft, but a photo could not be
/// uploaded. The form must not offer to submit it again - that would make a
/// second copy - so it is told apart from an ordinary failure.
class ArtworkSavedAsDraft implements Exception {
  const ArtworkSavedAsDraft(this.artworkId, this.message);

  final String artworkId;
  final String message;

  @override
  String toString() => 'Exception: $message';
}

/// An order for one of this artist's pieces, with what she actually receives
/// and where its courier booking stands.
class ArtistOrder {
  const ArtistOrder({
    required this.order,
    required this.artistPayout,
    this.courierStage,
    this.trackingId,
    this.carrier,
    this.labelUrl,
    this.pickupDate,
    this.expectedDate,
    this.courierPending = false,
    this.bookingFailed = false,
  });

  final Order order;
  final double artistPayout;

  /// `pickup`, `in_transit`, `out_for_delivery` or `delivered`; null until booked.
  final String? courierStage;
  final String? trackingId;
  final String? carrier;

  /// The courier's label, to print and stick on the parcel.
  final String? labelUrl;

  /// ISO dates; [pickupDate] carries the courier's time of day too.
  final String? pickupDate;
  final String? expectedDate;

  /// The courier company has the order but nobody is assigned yet.
  final bool courierPending;

  /// Retries won't fix it: GalleryZone books it by hand.
  final bool bookingFailed;
}

/// What Ready to ship asks about the packed parcel.
class ParcelInput {
  const ParcelInput({
    required this.weightKg,
    required this.lengthCm,
    required this.breadthCm,
    required this.heightCm,
    required this.photoPaths,
  });

  final double weightKg;
  final double lengthCm;
  final double breadthCm;
  final double heightCm;

  /// Local files, 1 to 8.
  final List<String> photoPaths;
}

/// An artwork of this artist's currently placed with an aggregator.
class GallerySpacePlacement {
  const GallerySpacePlacement({required this.holding, required this.artwork});

  final AggregatorHolding holding;
  final Artwork artwork;
}

/// A check of the GSTIN already saved on the signed-in profile. A successful
/// registry match is evidence sent for review; it is not an admin approval.
class GstinCheckResult {
  const GstinCheckResult({
    required this.valid,
    required this.legalName,
    required this.tradeName,
    required this.registrationStatus,
    required this.status,
    required this.message,
  });

  final bool valid;
  final String? legalName;
  final String? tradeName;
  final String? registrationStatus;
  final String status;
  final String? message;
}

/// Short-lived Cashfree/DigiLocker consent handoff. The verification result
/// arrives later through the signed backend webhook, never through this call.
class DigiLockerStart {
  const DigiLockerStart({
    required this.consentUrl,
    required this.verificationId,
    required this.expiresInSeconds,
  });

  final String consentUrl;
  final String verificationId;
  final int expiresInSeconds;
}

/// The artist portal (SAD §3.3 Artwork Service + §3.5 Order & Wallet, artist
/// side). Mirrors `artistDashboardService.ts` plus the artist slices of
/// `messagesService`/`supportService`.
abstract class ArtistRepository {
  Future<List<ArtistKpi>> getKpis();
  Future<List<ActivityEntry>> listActivity();

  /// Returns [ArtistArtwork] — artwork plus the artist's private price. No
  /// other repository method may construct that type.
  Future<List<ArtistArtwork>> listArtworks();

  /// One of the artist's own pieces with the private figures, or null when it
  /// isn't theirs. For the edit form, which needs image ids and the window.
  Future<ArtistArtwork?> getArtwork(String artworkId);

  /// New pictures are local file paths in [SubmitArtworkInput.images]; ones
  /// that already exist carry their server id and are kept. The list order is
  /// the display order, cover first.
  Future<Artwork> submitArtwork(SubmitArtworkInput input);

  /// Edits are refused here, not just hidden in the UI: 7 days from listing,
  /// or until the piece is bought or claimed, whichever comes first
  /// ([artworkEditState]). `patch.asDraft` is ignored — an edit never moves a
  /// piece between the draft and review queues.
  Future<Artwork> updateArtwork({
    required String artworkId,
    required SubmitArtworkInput patch,
  });

  /// "Sold on another platform": the piece leaves every GalleryZone channel
  /// at once and can't be relisted, and a fee of [externalSalePenaltyRate] of
  /// its listed price is queued against the artist's next listing.
  Future<Artwork> markSoldElsewhere(String artworkId);

  /// Sends a saved draft into the review queue. Nothing else moves a piece
  /// out of `draft`, so without this a draft is a dead end.
  Future<Artwork> submitForReview(String artworkId);

  Future<List<ExternalSalePenalty>> listPenalties();

  Future<WalletSummary> getWallet();
  Future<List<WalletTransaction>> listWalletTransactions();
  Future<WalletTransaction> requestWithdrawal(double amount);

  Future<ArtistProfileDetails> getProfile();
  Future<ArtistProfileDetails> updateProfile(ArtistProfileDetails profile);

  /// Picks an image file off disk, uploads it to the storage bucket via the
  /// API's presigned-PUT dance, and points the account at the new object.
  /// Returns the served URL for the new photo. Validates MIME + size on
  /// the client; the API checks the HEAD again before accepting.
  Future<String> uploadProfilePhoto({
    required String path,
    required int sizeBytes,
  });

  /// Removes the profile photo. The storage object is deleted too.
  Future<void> removeProfilePhoto();

  /// Checks the GSTIN stored on the server. No GSTIN is accepted in the body,
  /// so this cannot be used as an arbitrary registry lookup.
  Future<GstinCheckResult> verifySavedGstin();

  /// Opens a consent session; the backend webhook records the later result.
  Future<DigiLockerStart> startAadhaarDigiLocker();

  /// The account number is write-only (only its last four digits ever come
  /// back). Leave it empty to change just the IFSC.
  Future<ArtistProfileDetails> updateBankDetails({
    String accountNumber = '',
    required String ifsc,
  });

  Future<List<ArtistOrder>> listOrders();

  /// Accepts a paid order.
  Future<void> confirmOrder(String orderId);

  /// Uploads the parcel photos and marks a confirmed order ready to ship, which
  /// books the courier. False while no courier is assigned yet.
  Future<bool> readyToShip(String orderId, ParcelInput parcel);
  Future<List<Settlement>> listSettlements();
  Future<List<GallerySpacePlacement>> listGallerySpaces();

  /// Paper-certificate requests from collectors, newest first, and the
  /// artist marking one dispatched.
  Future<List<PhysicalCoaRequest>> listPhysicalCoaRequests();
  Future<PhysicalCoaRequest> dispatchPhysicalCoa(
    String requestId,
    String courierRef,
  );

  /// The artist's acceptance of the MOU version in force, or null if they have
  /// not signed it (an older version counts as unsigned).
  Future<MouAcceptance?> getMouAcceptance();

  /// The agreement's signed state: the signature on the version in force (if
  /// any) and the draft with its blanks filled from the profile.
  Future<MouState> getMouState();

  /// Signs the agreement. [signatureName] must match the account's name; the
  /// signing time is the server's. [signatureDataUrl] is the drawn signature
  /// as a PNG data URL (the offline mock accepts it empty).
  Future<MouAcceptance> acceptMou({
    required String signatureName,
    required String version,
    String signatureDataUrl = '',
  });

  /// The published commercial terms the upload ladder quotes from; null if
  /// none are in force.
  Future<PricingRules?> getPricingRules();

  Future<ArtistSettings> getSettings();
  Future<ArtistSettings> updateSettings(ArtistSettings settings);

  Future<List<MessageThread>> listMessages();
  Future<MessageThread> markMessageRead(String id);

  Future<List<SupportTicket>> listSupportTickets();
  Future<SupportTicket> submitSupportTicket({
    required String subject,
    required String message,
  });
}
