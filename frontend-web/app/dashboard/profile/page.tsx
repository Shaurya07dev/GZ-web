import type { Metadata } from "next";
import { ProfileKycForm } from "@/features/dashboard/profile-kyc-form";
import { VerifyPhoneSection } from "@/features/auth/components/verify-phone-section";

export const metadata: Metadata = {
  title: "Profile & KYC | GalleryZone",
};

export default function DashboardProfilePage() {
  return (
    <div className="flex flex-col gap-6">
      {/* Retry phone-OTP here when signup deferred it (e.g. WhatsApp was
       *  down or the account was bootstrapped through Google OAuth). */}
      <VerifyPhoneSection />
      <ProfileKycForm />
    </div>
  );
}
