import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/motion.dart';
import '../../../core/theme/app_theme.dart';
import '../../../data/models/auth.dart';
import '../../shell/brand_mark.dart';
import '../providers/auth_providers.dart';
import '../role_options.dart';
import '../screens/role_picker_screen.dart';
import '../validators.dart';

/// Shared pieces of the five Auth screens, ported from
/// `features/auth/components/*`. Kept in one file because each is a handful
/// of lines and they are only ever used together, by those five screens.

/// The `app/(auth)/layout.tsx` shell: one centered, scrollable column with
/// the same max width the web caps the form card at.
class AuthScaffold extends StatelessWidget {
  const AuthScaffold({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 448),
              child: child,
            ),
          ),
        ),
      ),
    );
  }
}

/// Centered wordmark atop every Auth screen.
class AuthCrest extends StatelessWidget {
  const AuthCrest({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      children: [
        const BrandMark(size: 92),
        const SizedBox(height: 8),
        // The brand line, directly under the wordmark rather than tucked at
        // the bottom of a panel a phone never scrolls to.
        RichText(
          textAlign: TextAlign.center,
          text: TextSpan(
            // Regular weight: the italic is bundled at 400 only, and a heavier
            // request would be faked by smearing it.
            style: theme.textTheme.titleMedium?.copyWith(
              fontStyle: FontStyle.italic,
              fontWeight: FontWeight.w400,
              color: theme.colorScheme.onSurface.withValues(alpha: 0.9),
            ),
            children: [
              const TextSpan(text: 'Art that connects, '),
              TextSpan(
                text: 'Culture that inspires.',
                style: TextStyle(
                  color: theme.colorScheme.tertiary,
                  fontStyle: FontStyle.normal,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: 40),
          duration: motionOf(context)
              ? const Duration(milliseconds: 900)
              : Duration.zero,
          curve: AppMotion.enter,
          builder: (context, width, _) => Container(
            height: 1,
            width: width,
            color: theme.colorScheme.primary.withValues(alpha: 0.6),
          ),
        ),
      ],
    );
  }
}

/// Shared heading — optional haloed icon + display-font title + description.
class AuthFormHeader extends StatelessWidget {
  const AuthFormHeader({
    super.key,
    required this.title,
    this.description,
    this.icon,
    this.centered = false,
  });

  final String title;
  final String? description;
  final IconData? icon;
  final bool centered;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final titleText = Text(
      title,
      textAlign: centered ? TextAlign.center : TextAlign.start,
      style: theme.textTheme.headlineSmall?.copyWith(
        fontWeight: FontWeight.w600,
      ),
    );

    return Column(
      crossAxisAlignment: centered
          ? CrossAxisAlignment.center
          : CrossAxisAlignment.start,
      children: [
        if (icon != null && !centered)
          Row(
            children: [
              _IconHalo(icon: icon!),
              const SizedBox(width: 14),
              Expanded(child: titleText),
            ],
          )
        else
          titleText,
        if (description != null) ...[
          const SizedBox(height: 10),
          Text(
            description!,
            textAlign: centered ? TextAlign.center : TextAlign.start,
            style: theme.textTheme.bodySmall?.copyWith(height: 1.5),
          ),
        ],
      ],
    );
  }
}

class _IconHalo extends StatelessWidget {
  const _IconHalo({required this.icon, this.color});

  final IconData icon;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final tint = color ?? Theme.of(context).colorScheme.primary;
    return Container(
      width: 44,
      height: 44,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: tint.withValues(alpha: 0.12),
        border: Border.all(color: tint.withValues(alpha: 0.3)),
      ),
      child: Icon(
        icon,
        size: 20,
        color: Theme.of(context).colorScheme.tertiary,
      ),
    );
  }
}

/// The terminal state shared by Register ("Check your email"), Forgot
/// ("Check your email"), Reset ("Password reset") and Verify ("Email
/// verified" / the error variant) — same circle-icon + title + body layout
/// in all five places on the web.
class AuthResultPanel extends StatelessWidget {
  const AuthResultPanel({
    super.key,
    required this.icon,
    required this.title,
    required this.description,
    this.isError = false,
    this.children = const [],
  });

  final IconData icon;
  final String title;
  final Widget description;
  final bool isError;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        _IconHalo(icon: icon, color: isError ? theme.colorScheme.error : null),
        const SizedBox(height: 20),
        Text(
          title,
          textAlign: TextAlign.center,
          style: theme.textTheme.headlineSmall?.copyWith(
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 8),
        DefaultTextStyle.merge(
          textAlign: TextAlign.center,
          style: theme.textTheme.bodySmall!.copyWith(height: 1.5),
          child: description,
        ),
        for (final child in children) ...[const SizedBox(height: 20), child],
      ],
    );
  }
}

/// Labelled text field with a leading glyph and, for passwords, a
/// reveal toggle. Validation runs on interaction (not only on submit), same
/// as react-hook-form's default `onTouched`-ish feel.
class AuthTextField extends StatefulWidget {
  const AuthTextField({
    super.key,
    required this.label,
    required this.controller,
    this.validator,
    this.hint,
    this.icon,
    this.keyboardType,
    this.obscure = false,
    this.autofillHints,
    this.onChanged,
  });

  final String label;
  final TextEditingController controller;
  final FormFieldValidator<String>? validator;
  final String? hint;
  final IconData? icon;
  final TextInputType? keyboardType;
  final bool obscure;
  final List<String>? autofillHints;
  final ValueChanged<String>? onChanged;

  @override
  State<AuthTextField> createState() => _AuthTextFieldState();
}

class _AuthTextFieldState extends State<AuthTextField> {
  late bool _hidden = widget.obscure;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          widget.label,
          style: theme.textTheme.labelMedium?.copyWith(
            fontWeight: FontWeight.w500,
          ),
        ),
        const SizedBox(height: 6),
        TextFormField(
          controller: widget.controller,
          validator: widget.validator,
          obscureText: _hidden,
          keyboardType: widget.keyboardType,
          autofillHints: widget.autofillHints,
          onChanged: widget.onChanged,
          autovalidateMode: AutovalidateMode.onUserInteraction,
          decoration: InputDecoration(
            hintText: widget.hint,
            prefixIcon: widget.icon == null
                ? null
                : Icon(widget.icon, size: 18),
            suffixIcon: widget.obscure
                ? IconButton(
                    icon: Icon(
                      _hidden ? LucideIcons.eye : LucideIcons.eyeOff,
                      size: 18,
                    ),
                    onPressed: () => setState(() => _hidden = !_hidden),
                    tooltip: _hidden ? 'Show password' : 'Hide password',
                  )
                : null,
          ),
        ),
      ],
    );
  }
}

/// Three discrete role buttons, not a connected segmented control — each
/// role is its own choice, not a step along a track. On Login this toggle
/// IS "sign in as": with no backend there's nothing else that could know an
/// account's role.
class RoleToggle<T> extends StatelessWidget {
  const RoleToggle({
    super.key,
    required this.options,
    required this.value,
    required this.onChanged,
  });

  final List<({String label, IconData icon, T value})> options;
  final T value;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (final option in options) ...[
          Expanded(
            child: _RoleToggleButton(
              label: option.label,
              icon: option.icon,
              selected: option.value == value,
              onTap: () => onChanged(option.value),
            ),
          ),
          if (option != options.last) const SizedBox(width: 8),
        ],
      ],
    );
  }
}

class _RoleToggleButton extends StatelessWidget {
  const _RoleToggleButton({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final background = selected
        ? theme.colorScheme.tertiary
        : Colors.transparent;
    final foreground = selected
        ? theme.colorScheme.onTertiary
        : theme.textTheme.bodySmall?.color;
    return Semantics(
      selected: selected,
      button: true,
      child: InkWell(
        onTap: () {
          if (!selected) HapticFeedback.selectionClick();
          onTap();
        },
        borderRadius: BorderRadius.circular(AppRadius.xl4),
        child: AnimatedContainer(
          duration: motionOf(context) ? AppMotion.medium : Duration.zero,
          curve: AppMotion.standard,
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
          decoration: BoxDecoration(
            color: background,
            borderRadius: BorderRadius.circular(AppRadius.xl4),
            border: Border.all(
              color: selected
                  ? theme.colorScheme.tertiary
                  : theme.colorScheme.outline,
            ),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 16, color: foreground),
              const SizedBox(width: 6),
              // Shrink-to-fit rather than ellipsis: "Aggregator" is the
              // longest of the three and truncates at phone widths, which
              // reads as a broken label rather than a tight one.
              Flexible(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    label,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: foreground,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Dashed gold frame + "DEV" chip around every control that only exists
/// because there is no real backend. Same treatment on every screen so
/// these stay instantly recognizable as non-production.
class DevPanel extends StatelessWidget {
  const DevPanel({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: theme.colorScheme.primary.withValues(alpha: 0.04),
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(
          color: theme.colorScheme.primary.withValues(alpha: 0.35),
        ),
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(4),
              border: Border.all(
                color: theme.colorScheme.primary.withValues(alpha: 0.4),
              ),
            ),
            child: Text(
              'DEV',
              style: theme.textTheme.labelSmall?.copyWith(
                fontSize: 10,
                letterSpacing: 1.2,
                fontWeight: FontWeight.w600,
                color: theme.colorScheme.tertiary,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(child: child),
        ],
      ),
    );
  }
}

/// Gold-scale strength bar (`--chart-1..5`), not a red/yellow/green traffic
/// light — brand consistency, same call the web makes.
class PasswordStrengthMeter extends StatelessWidget {
  const PasswordStrengthMeter({super.key, required this.password});

  final String password;

  static const _labels = ['', 'Weak', 'Fair', 'Good', 'Strong'];

  @override
  Widget build(BuildContext context) {
    if (password.isEmpty) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final score = scorePassword(password);
    // chart-5 (dimmest) → chart-1 (brightest) as the score climbs.
    const colors = [
      AppColors.darkMutedForeground,
      AppColors.darkMutedForeground,
      AppColors.darkGoldDeep,
      AppColors.darkGold,
      AppColors.darkGoldBright,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: LinearProgressIndicator(
            value: score / 4,
            minHeight: 6,
            backgroundColor: theme.colorScheme.outline,
            valueColor: AlwaysStoppedAnimation(colors[score]),
            semanticsLabel: 'Password strength',
          ),
        ),
        const SizedBox(height: 6),
        Text.rich(
          TextSpan(
            text: 'Password strength: ',
            children: [
              TextSpan(
                text: _labels[score],
                style: TextStyle(
                  fontWeight: FontWeight.w500,
                  color: theme.colorScheme.onSurface,
                ),
              ),
            ],
          ),
          style: theme.textTheme.bodySmall,
        ),
      ],
    );
  }
}

/// Google sign-in button. Not drawn in offline mock mode — the mock has no
/// real Firebase or Google credentials and the button would be a lie there.
/// On the real backend it calls
/// [AuthRepository.loginWithGoogle], then writes the session role and
/// sends the user to their portal (or to `next` if the login screen carried
/// one through), matching what the email + password form does on success.
///
/// Apple was dropped at the same time the website removed its stub.
class SocialAuthRow extends ConsumerStatefulWidget {
  const SocialAuthRow({super.key, this.defaultRole, this.name, this.next});

  /// The role to bootstrap with if this is a first-time Google signer.
  /// The register screen passes the role selected on the form; the login
  /// screen passes null (the API falls back to `customer`).
  final Role? defaultRole;

  /// Pre-filled name for the bootstrap call — only the register screen
  /// has one typed in.
  final String? name;

  /// Deep-link target the login screen was bounced from, so a successful
  /// sign-in resumes that destination instead of the role's home.
  final String? next;

  @override
  ConsumerState<SocialAuthRow> createState() => _SocialAuthRowState();
}

class _SocialAuthRowState extends ConsumerState<SocialAuthRow> {
  bool _busy = false;

  Future<void> _signIn() async {
    if (_busy) return;
    setState(() => _busy = true);
    HapticFeedback.selectionClick();
    final messenger = ScaffoldMessenger.of(context);
    try {
      final ack = await ref
          .read(authRepositoryProvider)
          .loginWithGoogle(defaultRole: widget.defaultRole, name: widget.name);
      final role = ack.role;
      if (role == null) {
        // Shouldn't happen — the remote repo errors out before returning
        // a role-less ack — but catching it here keeps the type non-null
        // for the navigation.
        throw Exception(
          'Signed in to Google, but your GalleryZone account is missing a '
          'role. Email support@galleryzone.in.',
        );
      }
      await ref.read(sessionProvider.notifier).signIn(role);
      ref.invalidate(accountProvider);
      if (!mounted) return;
      // Same multi-role check as the email sign-in flow — see
      // login_screen.dart. A Google signer who carries both an .in
      // marketplace role AND oeuvre gets to pick per session.
      if (ack.availableRoles.length > 1) {
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => RolePickerScreen(
              roles: ack.availableRoles,
              primary: role,
              next: widget.next,
              name: ack.name,
            ),
          ),
        );
        return;
      }
      context.go(landingAfterLogin(role, next: widget.next));
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(authErrorMessage(error))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    // Only draw against the real backend — the offline mock explicitly
    // throws from loginWithGoogle, and showing a button that always fails
    // is exactly the fake-UI pattern the client flagged.
    final remote = ref.watch(remoteBackendProvider);
    if (!remote) return const SizedBox.shrink();

    // Apple App Review Guideline 4.8: an app that offers Google sign-in on
    // iOS MUST also offer Sign in with Apple (or equivalent that keeps the
    // email private). Email+password alone doesn't qualify when another
    // third-party provider is on offer. Until Apple Sign-In is wired
    // (needs the capability on the Apple Developer account + Firebase
    // Apple provider + backend accepting the Apple identity), hiding
    // Google on iOS is the only way to pass the Apple review. Android +
    // web are unaffected. Handoff doc 2026-12-05 §2 App Store, 2.
    // The theme's platform, not dart:io's, so a test can render the iPhone side.
    final isIOS = !kIsWeb && Theme.of(context).platform == TargetPlatform.iOS;
    if (isIOS) return const SizedBox.shrink();

    final theme = Theme.of(context);
    return Column(
      children: [
        Row(
          children: [
            Expanded(child: Divider(color: theme.colorScheme.outlineVariant)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Text(
                'or',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ),
            Expanded(child: Divider(color: theme.colorScheme.outlineVariant)),
          ],
        ),
        const SizedBox(height: 12),
        // Google's own light button: solid white, dark label, grey hairline,
        // the four-colour G. It has to read clearly over the backgrounds.
        OutlinedButton.icon(
          key: const Key('google-sign-in'),
          onPressed: _busy ? null : _signIn,
          icon: _busy
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Color(0xFF1F1F1F),
                  ),
                )
              : SvgPicture.string(_googleG, width: 18, height: 18),
          label: Text(_busy ? 'Signing in…' : 'Continue with Google'),
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(48),
            backgroundColor: Colors.white,
            disabledBackgroundColor: Colors.white,
            foregroundColor: const Color(0xFF1F1F1F),
            disabledForegroundColor: const Color(0xFF1F1F1F),
            side: const BorderSide(color: Color(0xFF747775)),
            elevation: 1,
            shadowColor: Colors.black26,
            textStyle: theme.textTheme.labelLarge?.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }
}

/// Primary submit button with the inline spinner every Auth form shows
/// while its mutation is pending.
class AuthSubmitButton extends StatelessWidget {
  const AuthSubmitButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.isLoading = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool isLoading;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      height: 52,
      child: FilledButton(
        onPressed: isLoading ? null : onPressed,
        child: AnimatedSwitcher(
          duration: AppMotion.fast,
          child: isLoading
              ? const SizedBox(
                  key: ValueKey('busy'),
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : Text(label, key: const ValueKey('label')),
        ),
      ),
    );
  }
}

/// Inline destructive banner — the `Alert variant="destructive"` the forms
/// render above the fields when a mutation fails.
class AuthErrorBanner extends StatelessWidget {
  const AuthErrorBanner({super.key, required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: theme.colorScheme.error.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(
          color: theme.colorScheme.error.withValues(alpha: 0.4),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            LucideIcons.alertCircle,
            size: 18,
            color: theme.colorScheme.error,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              message,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Google's "G" mark, in its four brand colours.
const _googleG =
    '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>''';
