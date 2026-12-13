import '../repositories/support_repository.dart';
import 'mock_utils.dart';

class MockSupportRepository implements SupportRepository {
  @override
  Future<void> resendVerification() => mockDelay(() {});

  @override
  Future<void> submitEnquiry({
    required String type,
    required String name,
    required String email,
    required String senderRole,
    required String message,
  }) => mockDelay(() {});

  @override
  Future<void> submitBugReport({
    required String category,
    required String description,
    required String userAgent,
  }) => mockDelay(() {});
}
