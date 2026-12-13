/// Ways to reach GalleryZone that every role shares. Mirrors the website's
/// `enquiryService.submit`, `bugReportService.submit` and
/// `authService.resendVerification`.
abstract class SupportRepository {
  /// Emails a new verification link to the signed-in account.
  Future<void> resendVerification();

  /// The "Get in touch" form. [type] and [senderRole] take the API's values.
  Future<void> submitEnquiry({
    required String type,
    required String name,
    required String email,
    required String senderRole,
    required String message,
  });

  /// Files a bug report for the signed-in user.
  Future<void> submitBugReport({
    required String category,
    required String description,
    required String userAgent,
  });
}
