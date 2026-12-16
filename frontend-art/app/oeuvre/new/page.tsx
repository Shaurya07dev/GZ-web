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

export default function NewArtworkPage() {
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [title, setTitle] = useState("");
  const [artForm, setArtForm] = useState<OeuvreArtForm>("painting");
  const [medium, setMedium] = useState("");
  const [dimensions, setDimensions] = useState("");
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
          createMutation.mutate({
            title: title.trim(),
            description: description.trim(),
            artForm,
            medium: medium.trim(),
            dimensions: dimensions.trim(),
          });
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

  if (!ready) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 2) {
      setError("Give the piece a title.");
      return;
    }
    createMutation.mutate({
      title: title.trim(),
      description: description.trim(),
      artForm,
      medium: medium.trim(),
      dimensions: dimensions.trim(),
    });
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
            The passport is stamped the moment you save. Photos and the NFC
            tag can come right after.
          </p>
        </div>

        <form onSubmit={submit} className="card">
          <div className="field">
            <label className="label" htmlFor="title">Title</label>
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
            <p className="hint">Optional. Appears on the public passport.</p>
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
            <p className="hint">Optional. Written exactly as you want it shown.</p>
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
              placeholder="Year painted, where you acquired it, what it means to you — everything shows on the passport."
            />
            <p className="hint">Optional. Add whatever context matters to you.</p>
          </div>

          {error && <p className="error">{error}</p>}

          <button
            type="submit"
            className="btn btn-primary btn-block btn-lg"
            disabled={createMutation.isPending}
            style={{ marginTop: "var(--sp-5)" }}
          >
            {createMutation.isPending ? "Saving…" : "Save & continue"}
          </button>
          <p className="hint" style={{ textAlign: "center", marginTop: 12 }}>
            Free during the soft launch. Paid registration (₹100 + GST, $5 abroad) comes in a later update.
          </p>
        </form>
      </main>
    </>
  );
}
