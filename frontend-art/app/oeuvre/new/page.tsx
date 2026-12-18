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

const ART_FORM_LABELS: Record<OeuvreArtForm, string> = {
  painting: "Painting",
  sculpture: "Sculpture",
  photography: "Photography",
  print: "Print",
  mixed_media: "Mixed media",
  digital: "Digital",
  other: "Other",
};

const CURRENT_YEAR = new Date().getFullYear();

export default function NewArtworkPage() {
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [title, setTitle] = useState("");
  const [artistName, setArtistName] = useState("");
  const [artForm, setArtForm] = useState<OeuvreArtForm>("painting");
  const [medium, setMedium] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [yearText, setYearText] = useState("");
  const [acquiredNote, setAcquiredNote] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: (input: CreateOeuvreArtworkInput) => oeuvreService.createArtwork(input),
    onSuccess: ({ artworkId }) => {
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      router.push(`/oeuvre/${encodeURIComponent(artworkId)}`);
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
    return {
      title: title.trim(),
      description: description.trim(),
      artForm,
      medium: medium.trim(),
      dimensions: dimensions.trim(),
      artistName: artistName.trim(),
      yearCreated: year && !Number.isNaN(year) ? year : null,
      acquiredNote: acquiredNote.trim() || null,
    };
  }

  if (!ready) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 2) {
      setError("Give the piece a title.");
      return;
    }
    if (yearText.trim()) {
      const y = parseInt(yearText.trim(), 10);
      if (Number.isNaN(y) || y < 0 || y > CURRENT_YEAR + 1) {
        setError(`Year should be a number up to ${CURRENT_YEAR + 1}.`);
        return;
      }
    }
    createMutation.mutate(payload());
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">← Back to collection</Link>
        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Register a new piece</p>
          <h1 className="wordmark">Add to your collection</h1>
          <p className="muted" style={{ marginTop: 6 }}>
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
            <label className="label" htmlFor="artistName">Artist name</label>
            <input
              id="artistName"
              type="text"
              maxLength={160}
              className="input"
              value={artistName}
              onChange={(e) => setArtistName(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="Who made this piece?"
            />
            <p className="hint">Required before you can submit for review.</p>
          </div>

          <div className="field">
            <label className="label" htmlFor="artForm">Art form</label>
            <select
              id="artForm"
              className="select"
              value={artForm}
              onChange={(e) => setArtForm(e.target.value as OeuvreArtForm)}
              disabled={createMutation.isPending}
            >
              {oeuvreArtForms.map((f) => (
                <option key={f} value={f}>
                  {ART_FORM_LABELS[f]}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="label" htmlFor="medium">Medium</label>
            <input
              id="medium"
              type="text"
              maxLength={160}
              className="input"
              value={medium}
              onChange={(e) => setMedium(e.target.value)}
              disabled={createMutation.isPending}
              placeholder="e.g. Oil on canvas"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="dimensions">Dimensions</label>
            <input
              id="dimensions"
              type="text"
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
            <label className="label" htmlFor="year">Year created</label>
            <input
              id="year"
              type="number"
              inputMode="numeric"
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
            <label className="label" htmlFor="description">Notes</label>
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
            className="btn btn-primary btn-block btn-lg"
            disabled={createMutation.isPending}
            style={{ marginTop: "var(--sp-5)" }}
          >
            {createMutation.isPending ? "Saving…" : "Save as draft"}
          </button>
          <p className="hint" style={{ textAlign: "center", marginTop: 12 }}>
            Saved as a draft. You&rsquo;ll add photos + submit for review on the next screen.
          </p>
        </form>
      </main>
    </>
  );
}
