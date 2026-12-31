/// Per-user notification preferences, same shape as the web.
/// Transactional emails (order confirmation, invoice, password reset) are
/// always sent — these controls only cover opt-in categories.
class NotificationPreferences {
  const NotificationPreferences({
    required this.abandonedCart,
    required this.marketing,
    required this.weeklyDigest,
    required this.pushEnabled,
    required this.whatsappEnabled,
  });

  final bool abandonedCart;
  final bool marketing;
  final bool weeklyDigest;
  final bool pushEnabled;

  /// Updates on WhatsApp. The server switches it on when a phone number is
  /// confirmed, never before.
  final bool whatsappEnabled;

  NotificationPreferences copyWith({
    bool? abandonedCart,
    bool? marketing,
    bool? weeklyDigest,
    bool? pushEnabled,
    bool? whatsappEnabled,
  }) => NotificationPreferences(
    abandonedCart: abandonedCart ?? this.abandonedCart,
    marketing: marketing ?? this.marketing,
    weeklyDigest: weeklyDigest ?? this.weeklyDigest,
    pushEnabled: pushEnabled ?? this.pushEnabled,
    whatsappEnabled: whatsappEnabled ?? this.whatsappEnabled,
  );

  factory NotificationPreferences.fromJson(Map<String, dynamic> json) =>
      NotificationPreferences(
        abandonedCart: json['abandonedCart'] == true,
        marketing: json['marketing'] == true,
        weeklyDigest: json['weeklyDigest'] == true,
        pushEnabled: json['pushEnabled'] != false,
        whatsappEnabled: json['whatsappEnabled'] == true,
      );

  Map<String, dynamic> toJson() => <String, dynamic>{
    'abandonedCart': abandonedCart,
    'marketing': marketing,
    'weeklyDigest': weeklyDigest,
    'pushEnabled': pushEnabled,
    'whatsappEnabled': whatsappEnabled,
  };
}
