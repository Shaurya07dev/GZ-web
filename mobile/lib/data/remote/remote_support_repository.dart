import '../../core/api/api_client.dart';
import '../repositories/support_repository.dart';

class RemoteSupportRepository implements SupportRepository {
  RemoteSupportRepository(this.api);

  final ApiClient api;

  @override
  Future<void> resendVerification() async {
    await api.post('/v1/auth/resend-verification');
  }

  @override
  Future<void> submitEnquiry({
    required String type,
    required String name,
    required String email,
    required String senderRole,
    required String message,
  }) async {
    await api.post(
      '/v1/contact',
      auth: false,
      body: {
        'type': type,
        'name': name.trim(),
        'email': email.trim(),
        'senderRole': senderRole,
        'message': message.trim(),
      },
    );
  }

  @override
  Future<void> submitBugReport({
    required String category,
    required String description,
    required String userAgent,
  }) async {
    await api.post(
      '/v1/support/bug-reports',
      body: {
        'category': category,
        'description': description.trim(),
        'userAgent': userAgent,
      },
    );
  }
}
