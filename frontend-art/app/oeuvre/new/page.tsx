"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import {
  oeuvreArtForms,
  oeuvreService,
  type OeuvreArtForm,
  type CreateOeuvreArtworkInput,
} from "@/lib/oeuvre-service";

// Label map: internal values (lowercase_snake) stay compatible with the
// backend's oeuvreArtFormValues; user-facing labels match .in's Category
// column (sentence case, "Mixed media" not "Mixed_media").
const CATEGORY_LABELS: Record<OeuvreArtForm, string> = {
  painting: "Painting",
  sculpture: "Sculpture",
  photography: "Photography",
  print: "Print",
  mixed_media: "Mixed media",
  digital: "Digital",
  other: "Other",
};

// Verbatim from frontend-web/features/dashboard/artwork-submit-data.ts
// (ARTWORK_MEDIUMS). The two sites must offer the SAME medium list so
// an artist moving a piece from .in to .art (or vice versa) sees a
// familiar dropdown.
const MEDIUM_OPTIONS = [
  "Oil on Canvas",
  "Acrylic on Canvas",
  "Watercolor",
  "Gouache",
  "Tempera",
  "Pastel",
  "Charcoal",
  "Ink",
  "Other",
] as const;

// A curated subset of .in's ARTWORK_TYPES — the 30 most commonly-used
// Indian regional traditions + 10 world forms. Shown as a datalist so
// the artist can either pick a suggestion or type their own (the field
// is free text on the server). The .in dashboard uses a full combobox
// with 125 options; Oeuvre is for private collectors so the shortened
// list is more usable.
const ARTWORK_TYPE_SUGGESTIONS = [
  // Indian regional (alphabetical by state)
  "Andhra Pradesh: Kalamkari",
  "Assam: Sattriya",
  "Bihar: Madhubani",
  "Gujarat: Pithora",
  "Himachal Pradesh: Pahari",
  "Jharkhand: Sohrai",
  "Karnataka: Mysore Painting",
  "Kerala: Mural Painting",
  "Madhya Pradesh: Gond",
  "Maharashtra: Warli",
  "Odisha: Pattachitra",
  "Punjab: Phulkari",
  "Rajasthan: Phad Painting",
  "Rajasthan: Miniature",
  "Tamil Nadu: Tanjore",
  "Telangana: Nirmal",
  "Uttar Pradesh: Mughal Miniature",
  "West Bengal: Kalighat",
  "West Bengal: Patua",
  "Tribal: Bhil",
  "Tribal: Saura",
  // World forms
  "Impressionism",
  "Expressionism",
  "Cubism",
  "Surrealism",
  "Abstract",
  "Realism",
  "Pop Art",
  "Minimalism",
  "Contemporary",
  "Ukiyo-e",
  "Other",
] as const;

const CURRENT_YEAR = new Date().getFullYear();

export default function NewArtworkPage() {
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [title, setTitle] = useState("");
  const [artistName, setArtistName] = useState("");
  const [artForm, setArtForm] = useState<OeuvreArtForm>("painting");
  const [medium, setMedium] = useState("");
  const [artworkType, setArtworkType] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [yearText, setYearText] = useState("");
  const [acquiredNote, setAcquiredNote] = useState("");
  const [description, setDescription] = useState("");
  // Price in rupees (what the user sees). Converted to paise at submit.
  // Optional: empty means "no price set yet", displays as "Price on
  // request" on the passport. Added 1 Jan 2027 per owner directive.
  const [priceText, setPriceText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (input: CreateOeuvreArtworkInput) => oeuvreService.createArtwork(input),
    onSuccess: ({ artworkId }) => {
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      // 1 Jan 2027: every new piece now carries a registration fee
      // (owner decision went live). Route to the pay-fee screen
      // first — the piece can't be submitted for review until the
      // fee clears (server gate at submitOeuvreArtworkForReview).
      // After payment, that screen offers "View piece" + invoice
      // download.
      router.push(`/oeuvre/${encodeURIComponent(artworkId)}/pay-fee`);
    },
    onError: async (err: Error) => {
      if (err.message.toLowerCase().includes("enable oeuvre")) {
        try {
          await oeuvreService.enable();
          createMutation.mutate(payload());
          return;
        } catch (enableErr) {
          setError(
            enableErr instanceof Error
              ? `Couldn't enable Oeuvre on your account: ${enableErr.message}`
              : "Couldn't enable Oeuvre on your account",
          );
          return;
        }
      }
      setError(err.message);
    },
  });

  function payload(): CreateOeuvreArtworkInput {
    const year = yearText.trim() ? parseInt(yearText.trim(), 10) : null;
    const priceRupees = priceText.trim()
      ? parseFloat(priceText.replace(/,/g, "").trim())
      : null;
    const pricePaise =
      priceRupees != null && !Number.isNaN(priceRupees) && priceRupees >= 0
        ? Math.round(priceRupees * 100)
        : null;
    return {
      title: title.trim(),
      description: description.trim(),
      artForm,
      medium: medium.trim(),
      artworkType: artworkType.trim() || null,
      dimensions: dimensions.trim(),
      artistName: artistName.trim(),
      yearCreated: year && !Number.isNaN(year) ? year : null,
      acquiredNote: acquiredNote.trim() || null,
      pricePaise,
    };
  }

  if (!ready) return null;

  // Required-field validation. The old version only checked title ≥ 2
  // chars + year numeric; blank artist name / medium / dimensions /
  // year all saved silently, which the client flagged 26 Dec 2026 as
  // "if even I am keeping the information empty it is getting saved
  // directly without objection (big error)". A draft that's missing
  // these can't ever get to admin review anyway (the artwork detail
  // page gates submission on them), so blocking at save time is the
  // right behaviour — no silently-unsubmittable drafts.
  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const missing: string[] = [];
    if (title.trim().length < 2) missing.push("title (at least 2 characters)");
    if (!artistName.trim()) missing.push("artist name");
    if (!medium.trim()) missing.push("medium");
    if (!dimensions.trim()) missing.push("dimensions");
    if (!yearText.trim()) missing.push("year created");
    if (missing.length > 0) {
      setError(`Please fill in: ${missing.join(", ")}.`);
      return;
    }
    const y = parseInt(yearText.trim(), 10);
    if (Number.isNaN(y) || y < 0 || y > CURRENT_YEAR + 1) {
      setError(`Year should be a number up to ${CURRENT_YEAR + 1}.`);
      return;
    }
    createMutation.mutate(payload());
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">← Back to collection</Link>
        <div className="page-intro">
          <p className="eyebrow">Register a new piece</p>
          <h1 className="wordmark">Add to your collection</h1>
          <p className="page-intro-sub">
            Save creates a draft. You&rsquo;ll add photos next, then submit for
            review — once approved you can link an NTAG 213 chip and the
            public passport goes live.
          </p>
        </div>

        <form onSubmit={submit} className="card">
          <div className="field">
            <label className="label" htmlFor="title">Title *</label>
            <input
              id="title"
              type="text"
              required
              maxLength={160}
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="e.g. Lotus at dawn"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="artistName">Artist name *</label>
            <input
              id="artistName"
              type="text"
              required
              maxLength={160}
              className="input"
              value={artistName}
              onChange={(e) => setArtistName(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="Who made this piece?"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="price">Price (₹)</label>
            <input
              id="price"
              type="number"
              inputMode="decimal"
              min={0}
              step={100}
              className="input"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="e.g. 25000"
            />
            <p className="hint">
              Shown on the public passport below the title. Leave blank for
              &ldquo;Price on request&rdquo;.
            </p>
          </div>

          <div className="field">
            <label className="label" htmlFor="artForm">Category *</label>
            <select
              id="artForm"
              className="select"
              value={artForm}
              onChange={(e) => setArtForm(e.target.value as OeuvreArtForm)}
              disabled={createMutation.isPending}
            >
              {oeuvreArtForms.map((f) => (
                <option key={f} value={f}>
                  {CATEGORY_LABELS[f]}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="label" htmlFor="medium">Medium *</label>
            <select
              id="medium"
              className="select"
              value={medium}
              onChange={(e) => setMedium(e.target.value)}
              disabled={createMutation.isPending}
              required
            >
              <option value="">Select medium</option>
              {MEDIUM_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="label" htmlFor="artworkType">Type of artwork</label>
            <input
              id="artworkType"
              type="text"
              list="artwork-type-suggestions"
              maxLength={240}
              className="input"
              value={artworkType}
              onChange={(e) => setArtworkType(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="e.g. Rajasthan: Phad Painting, Ukiyo-e, or type your own"
            />
            <datalist id="artwork-type-suggestions">
              {ARTWORK_TYPE_SUGGESTIONS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <p className="hint">
              Pick a suggestion or type your own — the specific tradition
              or style the piece belongs to.
            </p>
          </div>

          <div className="field">
            <label className="label" htmlFor="dimensions">Dimensions *</label>
            <input
              id="dimensions"
              type="text"
              required
              maxLength={120}
              className="input"
              value={dimensions}
              onChange={(e) => setDimensions(e.target.value)}
              disabled={createMutation.isPending}
              placeholder='e.g. 24" × 36"'
            />
            <p className="hint">Written exactly as you want it shown on the passport.</p>
          </div>

          <div className="field">
            <label className="label" htmlFor="year">Year created *</label>
            <input
              id="year"
              type="number"
              inputMode="numeric"
              required
              min={0}
              max={CURRENT_YEAR + 1}
              className="input"
              value={yearText}
              onChange={(e) => setYearText(e.target.value)}
              disabled={createMutation.isPending}
              placeholder={`e.g. ${CURRENT_YEAR - 5}`}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="acquired">How you acquired it</label>
            <input
              id="acquired"
              type="text"
              maxLength={240}
              className="input"
              value={acquiredNote}
              onChange={(e) => setAcquiredNote(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="e.g. Commissioned in 2019 · Inherited from grandfather"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="description">Description</label>
            <textarea
              id="description"
              maxLength={2000}
              className="textarea"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="Context, backstory, exhibition history — everything shows on the passport."
            />
          </div>

          {error && <p className="error">{error}</p>}

          <button
            type="submit"
            className="btn btn-primary btn-block btn-lg mt-5"
            disabled={createMutation.isPending}
          >
            {createMutation.isPending ? "Saving…" : "Save as draft"}
          </button>
          <p className="hint hint-centered">
            Saved as a draft. You&rsquo;ll add photos + submit for review on the next screen.
          </p>
        </form>
      </main>
    </>
  );
}
