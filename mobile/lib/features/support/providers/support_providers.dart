import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/mock/mock_support_repository.dart';
import '../../../data/repositories/support_repository.dart';

/// Mock by default; `core/backend.dart` swaps in the remote one.
final supportRepositoryProvider = Provider<SupportRepository>(
  (ref) => MockSupportRepository(),
);
