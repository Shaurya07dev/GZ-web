import '../models/oeuvre.dart';
import '../repositories/oeuvre_repository.dart';

/// Offline-mock stand-in. Mock mode only runs for UI-first iteration of the
/// .in surfaces; Oeuvre is server-only in practice (owner-reviewed artwork
/// submissions don't make sense against fixtures), so this throws
/// deliberately rather than invent a half-plausible fixture that would mask
/// bugs in the real wiring.
class MockOeuvreRepository implements OeuvreRepository {
  Never _mockOnly() => throw Exception(
    'Oeuvre needs the real backend. Set GZ_MOCK=false or sign in on a build pointed at Railway.',
  );

  @override
  Future<void> enable() async => _mockOnly();

  @override
  Future<List<OeuvreArtwork>> myArtworks() async => const [];

  @override
  Future<OeuvreArtwork?> getArtwork(String id) async => null;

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
  }) async => _mockOnly();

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
  }) async => _mockOnly();

  @override
  Future<void> deleteArtwork(String id) async => _mockOnly();

  @override
  Future<OeuvreArtwork> uploadPhoto({
    required String artworkId,
    required List<int> bytes,
    required String contentType,
  }) async => _mockOnly();

  @override
  Future<OeuvreArtwork> submitForReview(String id) async => _mockOnly();

  @override
  Future<OeuvreFeeIntent> createFeeIntent(String artworkId) async => _mockOnly();

  @override
  Future<OeuvreArtwork> verifyFee(
    String artworkId, {
    required String razorpayOrderId,
    required String razorpayPaymentId,
    required String razorpaySignature,
  }) async => _mockOnly();

  @override
  Future<List<OeuvreTransfer>> myTransfers() async => const [];

  @override
  Future<OeuvreTransfer> initiateTransfer({
    required String artworkId,
    required String toEmail,
    required int givingPricePaise,
    String? toPhone,
  }) async => _mockOnly();

  @override
  Future<OeuvreTransferFeeIntent> createTransferFeeIntent(String transferId) async => _mockOnly();

  @override
  Future<OeuvreTransfer> verifyTransferFee(
    String transferId, {
    required String razorpayOrderId,
    required String razorpayPaymentId,
    required String razorpaySignature,
  }) async => _mockOnly();

  @override
  Future<OeuvreTransfer> acceptTransfer(String transferId) async => _mockOnly();

  @override
  Future<OeuvreTransfer> rejectTransfer(
    String transferId, {
    required String reason,
  }) async => _mockOnly();

  @override
  Future<OeuvreTransfer> cancelTransfer(String transferId) async => _mockOnly();

  @override
  Future<OeuvrePassport?> getPassport(String passportId) async => null;

  @override
  Future<OeuvreArtwork> linkNfc({
    required String artworkId,
    required String tagUid,
  }) async => _mockOnly();

  @override
  Future<OeuvreArtwork> lockNfc(String artworkId) async => _mockOnly();

  @override
  Future<OeuvreProfile> getProfile() async => _mockOnly();

  @override
  Future<OeuvreProfile> updateProfile({
    String? fullName,
    String? phone,
    String? bankAccountNumber,
    String? ifsc,
    String? bankHolderName,
  }) async => _mockOnly();

  @override
  Future<OeuvreEarnings> getEarnings() async => _mockOnly();

  @override
  Future<void> requestPayout(int amountPaise) async => _mockOnly();
}
