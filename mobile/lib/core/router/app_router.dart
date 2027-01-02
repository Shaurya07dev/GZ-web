import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../data/models/artwork.dart';
import '../../data/models/auth.dart';
import '../../features/auth/providers/auth_providers.dart';
import '../../features/auth/role_options.dart';
import '../../features/auth/screens/forgot_password_screen.dart';
import '../../features/auth/screens/login_screen.dart';
import '../../features/auth/screens/onboarding_verify_screen.dart';
import '../../features/auth/screens/register_screen.dart';
import '../../features/auth/screens/reset_password_screen.dart';
import '../../features/auth/screens/verify_email_screen.dart';
import '../../features/account/screens/account_dashboard_screen.dart';
import '../../features/account/screens/account_more_screen.dart';
import '../../features/account/screens/account_settings_screen.dart';
import '../../features/account/screens/addresses_screen.dart';
import '../../features/account/screens/collection_screen.dart';
import '../../features/account/screens/coa_nfc_screen.dart';
import '../../features/account/screens/orders_screen.dart';
import '../../features/account/screens/resale_screen.dart';
import '../../features/account/screens/support_screen.dart';
import '../../features/account/screens/cart_screen.dart';
import '../../features/account/screens/notification_settings_screen.dart';
import '../../features/account/screens/notifications_inbox_screen.dart';
import '../../features/account/screens/wishlist_screen.dart';
import '../../features/account/widgets/customer_shell.dart';
import '../../features/aggregator/screens/aggregator_account_screens.dart';
import '../../features/aggregator/screens/aggregator_analytics_screen.dart';
import '../../features/aggregator/screens/aggregator_collection_screen.dart';
import '../../features/aggregator/screens/aggregator_dashboard_screen.dart';
import '../../features/aggregator/screens/aggregator_finance_screens.dart';
import '../../features/aggregator/screens/aggregator_holding_screen.dart';
import '../../features/aggregator/screens/aggregator_inventory_screen.dart';
import '../../features/aggregator/screens/aggregator_mou_screen.dart';
import '../../features/aggregator/screens/aggregator_operations_screens.dart';
import '../../features/aggregator/screens/aggregator_profile_screen.dart';
import '../../features/aggregator/screens/aggregator_reserve_screen.dart';
import '../../features/aggregator/screens/aggregator_wallet_screen.dart';
import '../../features/aggregator/widgets/aggregator_shell.dart';
import '../../features/artist/screens/artist_account_screens.dart';
import '../../features/artist/screens/artist_analytics_screen.dart';
import '../../features/artist/screens/artist_blog_form_screen.dart';
import '../../features/artist/screens/artist_blogs_screen.dart';
import '../../features/artist/screens/artist_kyc_screen.dart';
import '../../features/artist/screens/artist_settlements_screen.dart';
import '../../features/artist/screens/artist_artworks_screen.dart';
import '../../features/artist/screens/artist_catalog_screens.dart';
import '../../features/artist/screens/artist_dashboard_screen.dart';
import '../../features/artist/screens/coa_nfc_screen.dart';
import '../../features/artist/screens/artist_more_screen.dart';
import '../../features/artist/screens/artist_sales_screen.dart';
import '../../features/artist/screens/artwork_upload_screen.dart';
import '../../features/artist/screens/artist_network_screen.dart';
import '../../features/artist/screens/mou_screen.dart';
import '../../features/artist/widgets/artist_shell.dart';
import '../../features/checkout/screens/checkout_screen.dart';
import '../../features/content/screens/art_supplies_screen.dart';
import '../../features/content/screens/blog_detail_screen.dart';
import '../../features/content/screens/blogs_screen.dart';
import '../../features/legal/screens/faq_screen.dart';
import '../../features/legal/screens/legal_document_screen.dart';
import '../../features/marketing/screens/about_screen.dart';
import '../../features/marketplace/screens/artist_profile_screen.dart';
import '../../features/marketplace/screens/artists_directory_screen.dart';
import '../../features/marketplace/screens/artwork_detail_screen.dart';
import '../../features/marketplace/screens/marketplace_screen.dart';
import '../../features/marketplace/screens/passport_screen.dart';
import '../../features/marketplace/screens/passport_topic_screen.dart';
import '../../features/marketplace/data/passport_topics.dart';
import '../../features/oeuvre/screens/oeuvre_add_artwork_screen.dart';
import '../../features/oeuvre/screens/oeuvre_artwork_detail_screen.dart';
import '../../features/oeuvre/screens/oeuvre_dashboard_screen.dart';
import '../../features/oeuvre/screens/oeuvre_earnings_screen.dart';
import '../../features/oeuvre/screens/oeuvre_fee_pay_screen.dart';
import '../../features/oeuvre/screens/oeuvre_nfc_link_screen.dart';
import '../../features/oeuvre/screens/oeuvre_profile_screen.dart';
import '../../features/oeuvre/screens/oeuvre_transfer_decide_screen.dart';
import '../../features/oeuvre/screens/oeuvre_transfer_fee_pay_screen.dart';
import '../../features/oeuvre/screens/oeuvre_transfer_initiate_screen.dart';
import '../../features/ownership/screens/transfer_accept_screen.dart';
import '../../features/ownership/screens/transfer_pay_fee_screen.dart';
import '../../features/splash/splash_screen.dart';
import '../theme/app_theme.dart';
import '../theme/backdrop/app_backdrop.dart';
import 'web_paths.dart';

/// Sections a signed-in role owns. Port of `proxy.ts`'s `GUARDED_PREFIXES`
/// minus `/admin`, which never mounts on mobile. `/oeuvre` is the Oeuvre
/// collector portal — added 18 Dec 2026 for galleryzone.art parity.
const _guardedPrefixes = ['/dashboard', '/aggregator', '/account', '/oeuvre'];

/// Open to anyone to *look at* the app, but these two need an account to do
/// anything: paying, and accepting a hand-over (the API refuses both without
/// one). A signed-out visitor is asked to sign in and brought straight back —
/// rather than left staring at a skeleton while every request fails (website,
/// 27 Sep 2026).
const _signInFirstPrefixes = ['/checkout', '/transfer'];

String? _prefixOf(String path, List<String> prefixes) {
  for (final prefix in prefixes) {
    if (path == prefix || path.startsWith('$prefix/')) return prefix;
  }
  return null;
}

/// Same outcomes as `proxy.ts` plus the sign-in-first routes: an unguarded
/// route passes; no session bounces to `/login?next=…` (with the query kept,
/// so `/checkout?artworkId=…` comes back as it was); a session for the wrong
/// section bounces to that role's own home rather than a blank guard.
@visibleForTesting
String? redirectFor(Role? role, String location) {
  // A website address the server wrote into a notification or a link goes to
  // the same screen in the app, then the guards below judge that address.
  final inApp = appPathFor(location);
  if (inApp != location) return inApp;
  final path = Uri.tryParse(location)?.path ?? location;
  final signInFirst = _prefixOf(path, _signInFirstPrefixes) != null;
  final prefix = _prefixOf(path, _guardedPrefixes);
  if (prefix == null && !signInFirst) return null;

  if (role == null) {
    return Uri(path: '/login', queryParameters: {'next': location}).toString();
  }
  // /oeuvre is shared surface — an artist-primary user who has also
  // opted into Oeuvre can visit it, and any signed-in user can view
  // (they'd need the oeuvre role for write actions, which the
  // backend gates separately). Keeping the strict role.home match
  // for the other sections (/dashboard, /aggregator, /account) so
  // artists can't wander into the aggregator console. Client video
  // 2 Jan 2027: primary-artist users tapping "Open Oeuvre" were
  // bounced straight back to /dashboard.
  if (prefix != null && prefix != '/oeuvre' && !role.home.startsWith(prefix)) {
    return role.home;
  }
  return null;
}

/// Arriving somewhere new rather than going deeper — the launch landing on
/// sign-in, sign-in landing on a portal, signing out. These cross-fade with a
/// slight settle; pushes within a section keep the platform's sideways slide.
Page<void> _arrivalPage(GoRouterState state, Widget child, {bool shell = false}) =>
    CustomTransitionPage<void>(
      key: state.pageKey,
      // Portal shells get a plain ground; every page inside them brings its own background.
      child: shell ? ShellGround(child: child) : BackdropPage(location: state.uri.path, child: child),
      transitionDuration: const Duration(milliseconds: 500),
      reverseTransitionDuration: AppMotion.medium,
      transitionsBuilder: (context, animation, secondaryAnimation, child) {
        final settle = CurvedAnimation(
          parent: animation,
          curve: AppMotion.enter,
        );
        return FadeTransition(
          opacity: CurvedAnimation(
            parent: animation,
            curve: const Interval(0, 0.7, curve: Curves.easeOut),
          ),
          child: ScaleTransition(
            scale: Tween(begin: 0.97, end: 1.0).animate(settle),
            child: child,
          ),
        );
      },
    );

final routerProvider = Provider<GoRouter>((ref) {
  // GoRouter is built once and kept — it can't be rebuilt on sign-in/out
  // without losing the navigation stack. `refreshListenable` is the
  // supported way to re-run `redirect` when the session changes, so the
  // role is bridged into a ValueNotifier rather than watched directly.
  final session = ValueNotifier<Role?>(ref.read(sessionProvider));
  ref.listen<Role?>(sessionProvider, (_, next) => session.value = next);
  ref.onDispose(session.dispose);

  return GoRouter(
    // Every cold start opens on the splash, which holds the mark and then
    // sends the launch on to `splashDestination` — the same
    // `role.home ?? /login` this used to pick synchronously.
    initialLocation: SplashScreen.path,
    refreshListenable: session,
    redirect: (context, state) =>
        redirectFor(session.value, state.uri.toString()),
    // A bad deep link (or a stale link to a screen a later phase hasn't
    // built yet) lands here instead of go_router's raw error page.
    errorBuilder: (context, state) => Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                'That page does not exist',
                style: Theme.of(context).textTheme.headlineSmall,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
              Text(
                state.uri.toString(),
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 20),
              FilledButton(
                onPressed: () =>
                    context.go(session.value?.home ?? LoginScreen.path),
                child: const Text('Go back'),
              ),
            ],
          ),
        ),
      ),
    ),
    routes: [
      GoRoute(
        path: SplashScreen.path,
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: LoginScreen.path,
        pageBuilder: (context, state) => _arrivalPage(
          state,
          LoginScreen(next: state.uri.queryParameters['next']),
        ),
      ),
      GoRoute(
        path: RegisterScreen.path,
        pageBuilder: (context, state) => _arrivalPage(
          state,
          RegisterScreen(
            initialRole: RoleX.fromId(state.uri.queryParameters['role']),
          ),
        ),
      ),
      GoRoute(
        path: ForgotPasswordScreen.path,
        builder: (context, state) => const ForgotPasswordScreen(),
      ),
      GoRoute(
        path: ResetPasswordScreen.path,
        builder: (context, state) =>
            ResetPasswordScreen(token: state.uri.queryParameters['token']),
      ),
      GoRoute(
        path: VerifyEmailScreen.path,
        builder: (context, state) =>
            VerifyEmailScreen(token: state.uri.queryParameters['token']),
      ),
      GoRoute(
        path: OnboardingVerifyScreen.path,
        builder: (context, state) {
          final params = state.uri.queryParameters;
          final role = RoleX.fromId(params['role']);
          final email = params['email'];
          if (role == null || email == null || email.isEmpty) {
            // Reached without the context the register / Google flows pass
            // — go back to sign in rather than show a half-set-up screen.
            return const LoginScreen();
          }
          return OnboardingVerifyScreen(
            email: email,
            role: role,
            emailAlreadyVerified: params['emailVerified'] == '1',
          );
        },
      ),
      // Public, unguarded — same as the web, where none of these sit under
      // a GUARDED_PREFIX. A physical NFC tag resolving to /verify/<id> has
      // to work for someone who has never signed in.
      GoRoute(
        path: MarketplaceScreen.path,
        builder: (context, state) => MarketplaceScreen(
          initialCategory: state.uri.queryParameters['category'],
          initialQuery: state.uri.queryParameters['q'],
        ),
      ),
      GoRoute(
        path: ArtworkDetailScreen.path,
        builder: (context, state) => ArtworkDetailScreen(
          artworkId: state.pathParameters['artworkId']!,
          // A card hands over the piece it already has; a deep link has none.
          preview: switch (state.extra) {
            final Artwork artwork => artwork,
            _ => null,
          },
        ),
      ),
      GoRoute(
        path: ArtistsDirectoryScreen.path,
        builder: (context, state) => const ArtistsDirectoryScreen(),
      ),
      GoRoute(
        path: ArtistProfileScreen.path,
        builder: (context, state) =>
            ArtistProfileScreen(artistId: state.pathParameters['artistId']!),
      ),
      GoRoute(
        path: CheckoutScreen.path,
        builder: (context, state) =>
            CheckoutScreen(artworkId: state.uri.queryParameters['artworkId']),
      ),
      // Marketing and legal live behind one native screen that links out —
      // unguarded, because someone who has never signed in still needs to
      // read the terms.
      GoRoute(
        path: AboutScreen.path,
        builder: (context, state) => const AboutScreen(),
      ),
      GoRoute(
        path: FaqScreen.path,
        builder: (context, state) => const FaqScreen(),
      ),
      GoRoute(
        path: BlogsScreen.path,
        builder: (context, state) => const BlogsScreen(),
      ),
      GoRoute(
        path: '/blogs/:slug',
        builder: (context, state) =>
            BlogDetailScreen(slug: state.pathParameters['slug']!),
      ),
      GoRoute(
        path: ArtSuppliesScreen.path,
        builder: (context, state) => const ArtSuppliesScreen(),
      ),
      // One route per document rather than `/legal/:docId`, so an unknown
      // legal path hits the real error page instead of an empty document.
      for (final spec in legalDocs.values)
        GoRoute(
          path: '/legal/${spec.id}',
          builder: (context, state) => LegalDocumentScreen(spec: spec),
        ),
      GoRoute(
        path: PassportTopicsScreen.path,
        builder: (context, state) => const PassportTopicsScreen(),
      ),
      // One route per topic, as for the legal documents above.
      for (final topic in passportTopics)
        GoRoute(
          path: PassportTopicScreen.routeFor(topic),
          builder: (context, state) => PassportTopicScreen(topic: topic),
        ),
      // An ownership transfer link has to open for whoever is handed the
      // piece, account or not — same reasoning as the passport above.
      GoRoute(
        path: TransferAcceptScreen.path,
        builder: (context, state) => TransferAcceptScreen(
          transferId: state.pathParameters['transferId']!,
        ),
      ),
      GoRoute(
        path: TransferPayFeeScreen.path,
        builder: (context, state) => TransferPayFeeScreen(
          transferId: state.pathParameters['transferId']!,
        ),
      ),
      GoRoute(
        path: PassportScreen.path,
        builder: (context, state) =>
            PassportScreen(artworkId: state.pathParameters['artworkId']!),
      ),
      // In-app notifications inbox — top-level so every role can push to
      // it. 9 Nov 2026: this used to live under the customer shell only,
      // so an artist or aggregator tapping the AppBar bell got silently
      // bounced back to their own dashboard because the path didn't
      // resolve inside their shell.
      GoRoute(
        path: NotificationsInboxScreen.path,
        builder: (context, state) => const NotificationsInboxScreen(),
      ),
      // Oeuvre portal — galleryzone.art parity. One screen in wave 1; the
      // artwork detail, add, transfer and fee routes nest under it in later
      // waves. Not a StatefulShellRoute because Oeuvre is narrower than the
      // three .in portals: there's no shop tab, no sales tab, no messages —
      // just a list of artworks and the actions that hang off each.
      GoRoute(
        path: OeuvreDashboardScreen.path,
        pageBuilder: (context, state) =>
            _arrivalPage(state, const OeuvreDashboardScreen(), shell: true),
        routes: [
          // The 'new' route must be registered BEFORE ':artworkId' so
          // /oeuvre/new doesn't match the wildcard and land in the
          // detail screen looking for an artwork called "new". Same
          // ordering reason for 'profile', 'earnings', 'transfers'.
          GoRoute(
            path: 'new',
            builder: (context, state) => const OeuvreAddArtworkScreen(),
          ),
          GoRoute(
            path: 'profile',
            builder: (context, state) => const OeuvreProfileScreen(),
          ),
          GoRoute(
            path: 'earnings',
            builder: (context, state) => const OeuvreEarningsScreen(),
          ),
          GoRoute(
            path: 'transfers/:transferId',
            builder: (context, state) => OeuvreTransferDecideScreen(
              transferId: state.pathParameters['transferId']!,
            ),
            routes: [
              GoRoute(
                path: 'pay-fee',
                builder: (context, state) => OeuvreTransferFeePayScreen(
                  transferId: state.pathParameters['transferId']!,
                ),
              ),
            ],
          ),
          GoRoute(
            path: ':artworkId',
            builder: (context, state) => OeuvreArtworkDetailScreen(
              artworkId: state.pathParameters['artworkId']!,
            ),
            routes: [
              GoRoute(
                path: 'edit',
                builder: (context, state) => OeuvreAddArtworkScreen(
                  artworkId: state.pathParameters['artworkId']!,
                ),
              ),
              GoRoute(
                path: 'fee',
                builder: (context, state) => OeuvreFeePayScreen(
                  artworkId: state.pathParameters['artworkId']!,
                ),
              ),
              GoRoute(
                path: 'nfc',
                builder: (context, state) => OeuvreNfcLinkScreen(
                  artworkId: state.pathParameters['artworkId']!,
                ),
              ),
              GoRoute(
                path: 'transfer',
                builder: (context, state) => OeuvreTransferInitiateScreen(
                  artworkId: state.pathParameters['artworkId']!,
                ),
              ),
            ],
          ),
        ],
      ),
      // The customer's real shell: five branches, each with its own
      // navigator, so switching tabs (or resizing between the bottom bar and
      // the rail) keeps each branch's scroll position and stack. Shop is the
      // marketplace itself — browsing is what a collector opens the app for,
      // so it is a tab, not a banner on the account page.
      StatefulShellRoute.indexedStack(
        pageBuilder: (context, state, navigationShell) => _arrivalPage(
          state,
          CustomerShell(navigationShell: navigationShell),
          shell: true,
        ),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AccountDashboardScreen.path,
                builder: (context, state) => const AccountDashboardScreen(),
                routes: [
                  // Nested under /account so these push onto the Account
                  // branch's own navigator, keeping the shell visible.
                  GoRoute(
                    path: 'resale',
                    builder: (context, state) => const ResaleScreen(),
                  ),
                  GoRoute(
                    path: 'coa-nfc',
                    builder: (context, state) => const CustomerCoaNfcScreen(),
                  ),
                  GoRoute(
                    path: 'addresses',
                    builder: (context, state) => const AddressesScreen(),
                  ),
                  GoRoute(
                    path: 'settings',
                    builder: (context, state) => const AccountSettingsScreen(),
                  ),
                  GoRoute(
                    path: 'support',
                    builder: (context, state) => const SupportScreen(),
                  ),
                  // The works a collector owns: reached from the account's
                  // own figures and from More, not a tab of its own.
                  GoRoute(
                    path: 'collection',
                    builder: (context, state) => const CollectionScreen(),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: customerShopPath,
                builder: (context, state) => MarketplaceScreen(
                  inShell: true,
                  initialCategory: state.uri.queryParameters['category'],
                  initialQuery: state.uri.queryParameters['q'],
                ),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: OrdersScreen.path,
                builder: (context, state) => const OrdersScreen(),
                routes: [
                  GoRoute(
                    path: ':orderId',
                    builder: (context, state) => OrderDetailScreen(
                      orderId: state.pathParameters['orderId']!,
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: WishlistScreen.path,
                builder: (context, state) => const WishlistScreen(),
              ),
              GoRoute(
                path: CartScreen.path,
                builder: (context, state) => const CartScreen(),
              ),
              GoRoute(
                path: NotificationSettingsScreen.path,
                builder: (context, state) =>
                    const NotificationSettingsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: CustomerMoreScreen.path,
                builder: (context, state) => const CustomerMoreScreen(),
              ),
            ],
          ),
        ],
      ),
      // The artist portal: four branches, everything else pushed onto the
      // Dashboard branch so the shell stays visible.
      StatefulShellRoute.indexedStack(
        pageBuilder: (context, state, navigationShell) =>
            _arrivalPage(state, ArtistShell(navigationShell: navigationShell), shell: true),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ArtistDashboardScreen.path,
                builder: (context, state) => const ArtistDashboardScreen(),
                routes: [
                  GoRoute(
                    path: 'coa-nfc',
                    builder: (context, state) => const CoaNfcScreen(),
                  ),
                  GoRoute(
                    path: 'gallery-spaces',
                    builder: (context, state) => const GallerySpacesScreen(),
                  ),
                  GoRoute(
                    path: 'portfolio',
                    builder: (context, state) => const PortfolioScreen(),
                  ),
                  GoRoute(
                    path: 'mou',
                    builder: (context, state) => const MouScreen(),
                  ),
                  GoRoute(
                    path: 'network',
                    builder: (context, state) => const ArtistNetworkScreen(),
                  ),
                  GoRoute(
                    path: 'settlements',
                    builder: (context, state) =>
                        const ArtistSettlementsScreen(),
                  ),
                  GoRoute(
                    path: 'analytics',
                    builder: (context, state) => const ArtistAnalyticsScreen(),
                  ),
                  GoRoute(
                    path: 'blogs',
                    builder: (context, state) => const ArtistBlogsScreen(),
                  ),
                  GoRoute(
                    path: 'blogs/new',
                    builder: (context, state) => const ArtistBlogFormScreen(),
                  ),
                  GoRoute(
                    path: 'verification',
                    builder: (context, state) =>
                        const ArtistVerificationScreen(),
                  ),
                  GoRoute(
                    path: 'messages',
                    builder: (context, state) => const ArtistMessagesScreen(),
                  ),
                  GoRoute(
                    path: 'profile',
                    builder: (context, state) => const ArtistKycScreen(),
                  ),
                  GoRoute(
                    path: 'settings',
                    builder: (context, state) => const ArtistSettingsScreen(),
                  ),
                  GoRoute(
                    path: 'support',
                    builder: (context, state) => const ArtistSupportScreen(),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ArtistArtworksScreen.path,
                builder: (context, state) => const ArtistArtworksScreen(),
                routes: [
                  GoRoute(
                    path: 'upload',
                    builder: (context, state) => const ArtworkUploadScreen(),
                  ),
                  // Same screen in edit mode — one form, one set of rules.
                  GoRoute(
                    path: ':artworkId/edit',
                    builder: (context, state) => ArtworkUploadScreen(
                      artworkId: state.pathParameters['artworkId']!,
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ArtistSalesScreen.path,
                builder: (context, state) =>
                    ArtistSalesScreen(tab: state.uri.queryParameters['tab']),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ArtistMoreScreen.path,
                builder: (context, state) => const ArtistMoreScreen(),
              ),
            ],
          ),
        ],
      ),
      // The aggregator portal: four branches, everything else pushed onto
      // the Dashboard branch so the shell stays visible.
      StatefulShellRoute.indexedStack(
        pageBuilder: (context, state, navigationShell) => _arrivalPage(
          state,
          AggregatorShell(navigationShell: navigationShell),
          shell: true,
        ),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AggregatorDashboardScreen.path,
                builder: (context, state) => const AggregatorDashboardScreen(),
                routes: [
                  GoRoute(
                    path: 'orders',
                    builder: (context, state) => const AggregatorOrdersScreen(),
                  ),
                  GoRoute(
                    path: 'analytics',
                    builder: (context, state) =>
                        const AggregatorAnalyticsScreen(),
                  ),
                  GoRoute(
                    path: 'customers',
                    builder: (context, state) =>
                        const AggregatorCustomersScreen(),
                  ),
                  GoRoute(
                    path: 'shipping',
                    builder: (context, state) =>
                        const AggregatorShippingScreen(),
                  ),
                  GoRoute(
                    path: 'gallery-spaces',
                    builder: (context, state) =>
                        const AggregatorGallerySpacesScreen(),
                  ),
                  GoRoute(
                    path: 'settlements',
                    builder: (context, state) =>
                        const AggregatorSettlementsScreen(),
                  ),
                  GoRoute(
                    path: 'messages',
                    builder: (context, state) =>
                        const AggregatorMessagesScreen(),
                  ),
                  GoRoute(
                    path: 'profile',
                    builder: (context, state) =>
                        const AggregatorProfileScreen(),
                  ),
                  GoRoute(
                    path: 'mou',
                    builder: (context, state) => const AggregatorMouScreen(),
                  ),
                  GoRoute(
                    path: 'settings',
                    builder: (context, state) =>
                        const AggregatorSettingsScreen(),
                  ),
                  GoRoute(
                    path: 'support',
                    builder: (context, state) =>
                        const AggregatorSupportScreen(),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AggregatorBrowseScreen.path,
                builder: (context, state) => const AggregatorBrowseScreen(),
                routes: [
                  GoRoute(
                    path: AggregatorReserveScreen.subPath,
                    builder: (context, state) => AggregatorReserveScreen(
                      artworkId: state.pathParameters['artworkId']!,
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AggregatorCollectionScreen.path,
                builder: (context, state) => const AggregatorCollectionScreen(),
                routes: [
                  GoRoute(
                    path: AggregatorHoldingScreen.subPath,
                    builder: (context, state) => AggregatorHoldingScreen(
                      holdingId: state.pathParameters['holdingId']!,
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AggregatorWalletScreen.path,
                builder: (context, state) => const AggregatorWalletScreen(),
              ),
            ],
          ),
        ],
      ),
    ],
  );
});
