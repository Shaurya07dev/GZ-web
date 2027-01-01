import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { HealthController } from "./health.controller.ts";
import { AppConfigController } from "./app-config.controller.ts";
import { NotificationsController } from "./notifications.controller.ts";
import { BroadcastsController } from "./broadcasts.controller.ts";
import { EnquiriesController } from "./enquiries.controller.ts";
import { BugReportsController } from "./bug-reports.controller.ts";
import { AccountDeletionController } from "./account-deletion.controller.ts";
import { OrphanPaymentsController } from "./orphan-payments.controller.ts";
import { AuthController } from "./auth/auth.controller.ts";
import { PublicPricingRulesController, RateConfigController } from "./rate-config.controller.ts";
import { ArtworksController } from "./artworks.controller.ts";
import { OrdersController } from "./orders.controller.ts";
import { InvoicesController } from "./invoices.controller.ts";
import { DeliveryChallansController } from "./delivery-challans.controller.ts";
import { AggregatorController } from "./aggregator.controller.ts";
import { ModerationController } from "./moderation.controller.ts";
import { ArtistArtworksController } from "./artist-artworks.controller.ts";
import { ArtistFulfilmentController } from "./artist-fulfilment.controller.ts";
import { CouponsController } from "./coupons.controller.ts";
import { WithdrawalsController, AdminWithdrawalsController, AdminPayableBalancesController, AdminPushPayoutController } from "./withdrawals.controller.ts";
import { ArtistWalletController, AggregatorWalletController } from "./wallets.controller.ts";
import { AdminController } from "./admin.controller.ts";
import { OeuvreController } from "./oeuvre.controller.ts";
import { AdminOeuvreController } from "./admin-oeuvre.controller.ts";
import { PublicArtistsController, PublicStatsController } from "./public-profiles.controller.ts";
import { AdminArtworksController } from "./admin-artworks.controller.ts";
import { AdminExportController } from "./admin-export.controller.ts";
import { AddressesController } from "./addresses.controller.ts";
import { AdminSettlementsController } from "./admin-settlements.controller.ts";
import { AggregatorSalesController } from "./aggregator-sales.controller.ts";
import { AggregatorCommissionInvoiceController } from "./aggregator-commission-invoice.controller.ts";
import { DeactivationController } from "./deactivation.controller.ts";
import { OrderListingsController } from "./order-listings.controller.ts";
import { AdminOrdersController } from "./admin-orders.controller.ts";
import { GallerySpacesController } from "./gallery-spaces.controller.ts";
import { MessagingController } from "./messaging.controller.ts";
import { ResaleController } from "./resale.controller.ts";
import { ReportsController } from "./reports.controller.ts";
import { CoaController } from "./coa.controller.ts";
import { VerifyController } from "./verify.controller.ts";
import { PassportController } from "./passport.controller.ts";
import { OwnershipController } from "./ownership.controller.ts";
import { MouController } from "./mou.controller.ts";
import { ImagesController } from "./images.controller.ts";
import { KycDocumentsController } from "./kyc-documents.controller.ts";
import { Storage } from "./storage.ts";
import { ListingBackfill } from "./listing-backfill.ts";
import { HoldingExpirySweep } from "./holding-expiry.ts";
import { NfcReminderSweep } from "./nfc-reminders.ts";
import { AbandonedCartSweep } from "./abandoned-cart.ts";
import { StaleOrderSweep } from "./stale-order-sweep.ts";
import { BroadcastFanout } from "./broadcast-fanout.ts";
import { ReminderSweep } from "./reminders.ts";
import { Mailer } from "./mail/mailer.ts";
import { MailOutbox } from "./mail/outbox.ts";
import { Emails } from "./mail/emails.ts";
import { PushSender } from "./mail/push.ts";
import { NotificationPreferencesController } from "./notification-preferences.controller.ts";
import { CartController } from "./cart.controller.ts";
import { PincodeController } from "./pincode.controller.ts";
import { FollowsController, WishlistController } from "./wishlist.controller.ts";
import { OtpController } from "./auth/otp.controller.ts";
import { AdminSeed } from "./admin-seed.ts";
import { WhatsAppSender } from "./sms/whatsapp.ts";
import { WhatsAppOutbox } from "./sms/whatsapp-outbox.ts";
import { WhatsAppWebhookController } from "./sms/whatsapp-webhook.controller.ts";
import { EwayBillService } from "./eway-bill/eway-bill.ts";
import { AdminEwayBillsController } from "./admin-eway-bills.controller.ts";
import { AdminReservationsController } from "./admin-reservations.controller.ts";
import { PaymentsController } from "./payments/payments.controller.ts";
import { RazorpayxWebhookController } from "./payments/razorpayx-webhook.controller.ts";
import { ProfileController } from "./profile.controller.ts";
import { CollectionController } from "./collection.controller.ts";
import { AffiliateProductsController, AdminAffiliateProductsController } from "./affiliate-products.controller.ts";
import { ShiprocketController } from "./shiprocket.controller.ts";
import { BlogsController } from "./blogs.controller.ts";
import { HoldingReportsController } from "./holding-reports.controller.ts";
import { AggregatorReservationIntentsController } from "./aggregator-reservation-intents.controller.ts";
import { Razorpay } from "./payments/razorpay.ts";
import { RazorpayX } from "./payments/razorpayx.ts";
import { CashfreeVerification } from "./verification/cashfree-verification.ts";
import { VerificationController } from "./verification/verification.controller.ts";
import { RolesGuard } from "./auth/roles.guard.ts";
import { accountTracker } from "./auth/throttle.ts";
import { requestIdMiddleware } from "./request-id.middleware.ts";
import { DbModule } from "./db.module.ts";

@Module({
  imports: [
    DbModule,
    // Token buckets per route, in memory (one instance today), counted per
    // account on signed-in routes and per address otherwise (auth/throttle.ts).
    // "burst" stops scripted hammering; "sustained" caps a single client at a
    // rate a human never reaches — a stolen token shouldn't scrape the API.
    ThrottlerModule.forRoot({
      throttlers: [
        { name: "burst", ttl: 1_000, limit: 20 },
        { name: "sustained", ttl: 60_000, limit: 300 },
      ],
      getTracker: accountTracker(),
    }),
  ],
  controllers: [
    HealthController,
    AppConfigController,
    NotificationsController,
    BroadcastsController,
    EnquiriesController,
    BugReportsController,
    AccountDeletionController,
    OrphanPaymentsController,
    AuthController,
    RateConfigController,
    PublicPricingRulesController,
    ArtworksController,
    OrdersController,
    InvoicesController,
    DeliveryChallansController,
    AggregatorController,
    ModerationController,
    ArtistArtworksController,
    ArtistFulfilmentController,
    CouponsController,
    WithdrawalsController,
    AdminWithdrawalsController,
    AdminPayableBalancesController,
    AdminPushPayoutController,
    ArtistWalletController,
    AggregatorWalletController,
    AdminController,
    OeuvreController,
    AdminOeuvreController,
    PublicArtistsController,
    PublicStatsController,
    AdminArtworksController,
    AdminExportController,
    AddressesController,
    AdminSettlementsController,
    AdminEwayBillsController,
    AdminReservationsController,
    AggregatorSalesController,
    AggregatorCommissionInvoiceController,
    DeactivationController,
    OrderListingsController,
    AdminOrdersController,
    GallerySpacesController,
    MessagingController,
    ResaleController,
    ReportsController,
    CoaController,
    VerifyController,
    PassportController,
    OwnershipController,
    MouController,
    ImagesController,
    KycDocumentsController,
    PaymentsController,
    RazorpayxWebhookController,
    VerificationController,
    ProfileController,
    CollectionController,
    AffiliateProductsController,
    AdminAffiliateProductsController,
    ShiprocketController,
    BlogsController,
    HoldingReportsController,
    AggregatorReservationIntentsController,
    NotificationPreferencesController,
    CartController,
    PincodeController,
    WishlistController,
    FollowsController,
    OtpController,
    WhatsAppWebhookController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    Storage,
    ListingBackfill,
    HoldingExpirySweep,
    NfcReminderSweep,
    AbandonedCartSweep,
    StaleOrderSweep,
    BroadcastFanout,
    ReminderSweep,
    Mailer,
    MailOutbox,
    Emails,
    PushSender,
    WhatsAppSender,
    WhatsAppOutbox,
    EwayBillService,
    Razorpay,
    RazorpayX,
    CashfreeVerification,
    AdminSeed,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(requestIdMiddleware).forRoutes("*");
  }
}
