"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { profileService, type OwnProfile, type ProfilePatch } from "@/lib/profile-service";

// Profile + bank account. Bank details here power the 2%-of-5% artist
// royalty on Oeuvre transfers (owner directive 17 Dec 2026 — same
// concept as .in's resale royalty on COA/NFC pieces). Shared with
// galleryzone.in's /v1/me/profile endpoint.
export default function ProfilePage() {
  const { ready } = useRequireAuth();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["oeuvre-profile"],
    queryFn: () => profileService.get(),
    enabled: ready,
  });

  const [form, setForm] = useState<ProfilePatch>({});
  const [bankNumber, setBankNumber] = useState("");
  const [savedKey, setSavedKey] = useState(0);

  // Reset form when a fresh profile arrives
  useEffect(() => {
    if (query.data) {
      setForm({});
      setBankNumber("");
    }
  }, [query.data, savedKey]);

  const patch = useMutation({
    mutationFn: (body: ProfilePatch) => profileService.patch(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-profile"] });
      setSavedKey((k) => k + 1);
    },
  });

  if (!ready) return null;

  if (query.isPending) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow">
          <p className="muted">Loading profile…</p>
        </main>
      </>
    );
  }

  if (query.isError || !query.data) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow">
          <p className="error">
            {query.error instanceof Error ? query.error.message : "Couldn't load profile"}
          </p>
          <Link href="/oeuvre" className="btn">Back to collection</Link>
        </main>
      </>
    );
  }

  const p = query.data;

  function save(e: React.FormEvent) {
    e.preventDefault();
    const body: ProfilePatch = { ...form };
    if (bankNumber.trim()) body.bankAccountNumber = bankNumber.trim();
    patch.mutate(body);
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">← Back to collection</Link>
        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Account</p>
          <h1 className="wordmark">Profile &amp; payouts</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Your display name shows on every piece&rsquo;s public passport.
            Bank details are needed if your pieces earn royalties on transfer.
          </p>
        </div>

        <form className="card" onSubmit={save}>
          <h3 style={{ marginTop: 0 }}>Public identity</h3>

          <div className="field">
            <label className="label" htmlFor="fullName">Display name</label>
            <input
              id="fullName"
              type="text"
              className="input"
              defaultValue={p.fullName ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
              disabled={patch.isPending}
              placeholder="How you appear on passports"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="location">Location</label>
            <input
              id="location"
              type="text"
              className="input"
              defaultValue={p.location ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
              disabled={patch.isPending}
              placeholder="City, Country"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="instagram">Instagram handle</label>
            <input
              id="instagram"
              type="text"
              className="input"
              defaultValue={p.instagram ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, instagram: e.target.value || null }))}
              disabled={patch.isPending}
              placeholder="@yourhandle"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="website">Website</label>
            <input
              id="website"
              type="url"
              className="input"
              defaultValue={p.website ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, website: e.target.value || null }))}
              disabled={patch.isPending}
              placeholder="https://"
            />
          </div>

          <div className="rule" />
          <h3>Payouts</h3>
          <p className="muted" style={{ fontSize: "0.9rem", margin: "0 0 var(--sp-3)" }}>
            When a piece you&rsquo;re the <strong style={{ color: "var(--fg)" }}>registered artist</strong> for
            is transferred on Oeuvre, 2% of the 5% transfer fee flows to this account —
            same concept as GalleryZone&rsquo;s resale royalty on NFC-linked artworks.
          </p>

          <div className="field">
            <label className="label" htmlFor="bankHolder">Account holder name</label>
            <input
              id="bankHolder"
              type="text"
              className="input"
              defaultValue={p.bankHolderName ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, bankHolderName: e.target.value }))}
              disabled={patch.isPending}
              placeholder="As on the bank account"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="bankNumber">Bank account number</label>
            <input
              id="bankNumber"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className="input"
              value={bankNumber}
              onChange={(e) => setBankNumber(e.target.value)}
              disabled={patch.isPending}
              placeholder={p.bankAccountMasked ?? "e.g. 1234567890"}
            />
            <p className="hint">
              {p.bankAccountMasked
                ? `Currently on file: ${p.bankAccountMasked}. Enter a new number to replace it.`
                : "We mask this everywhere except in the one-time admin payout screen."}
            </p>
          </div>

          <div className="field">
            <label className="label" htmlFor="ifsc">IFSC code</label>
            <input
              id="ifsc"
              type="text"
              className="input"
              defaultValue={p.ifsc ?? ""}
              onChange={(e) => setForm((f) => ({ ...f, ifsc: e.target.value.toUpperCase() }))}
              disabled={patch.isPending}
              placeholder="e.g. HDFC0001234"
              maxLength={11}
              style={{ textTransform: "uppercase" }}
            />
          </div>

          {patch.isError && (
            <p className="error">
              {patch.error instanceof Error ? patch.error.message : "Couldn't save"}
            </p>
          )}
          {patch.isSuccess && (
            <p className="muted" style={{ color: "var(--success)", fontSize: "0.9rem", margin: "var(--sp-3) 0 0" }}>
              Saved.
            </p>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-block btn-lg"
            disabled={patch.isPending}
            style={{ marginTop: "var(--sp-5)" }}
          >
            {patch.isPending ? "Saving…" : "Save changes"}
          </button>
        </form>
      </main>
    </>
  );
}
