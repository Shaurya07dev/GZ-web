import type { Metadata } from "next";
import { ProfileForm } from "@/features/aggregator/profile-form";
import { AggregatorMouAgreement } from "@/features/aggregator/aggregator-mou";
import { AggregatorProfileSummary } from "@/features/aggregator/aggregator-profile-summary";
import { VerifyPhoneSection } from "@/features/auth/components/verify-phone-section";

export const metadata: Metadata = {
  title: "My Profile | GalleryZone Aggregator Portal",
};

export default function AggregatorProfilePage() {
  return (
    <div className="flex flex-col gap-6">
      {/* The business at a glance before the form that edits it. */}
      <AggregatorProfileSummary />
      {/* Retry phone-OTP here when signup deferred it (WhatsApp outage) —
       *  one-shot verification so OTPs + order updates reach the aggregator
       *  on WhatsApp going forward. */}
      <VerifyPhoneSection />
      <AggregatorMouAgreement />
      <ProfileForm />
    </div>
  );
}
