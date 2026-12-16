"use client";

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
      // Auto-heal: if the create failed because oeuvre isn't enabled on
      // this account, try to enable + retry once silently so the user
      // doesn't have to guess what the error means. Matches the
      // dashboard's auto-enable pattern.
      if (err.message.toLowerCase().includes("enable oeuvre")) {
        try {
          await oeuvreService.enable();
          // Re-run the mutation with the same inputs by reading from
          // state. This fires the mutation function again fresh.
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
      <main className="container-narrow" style={{ paddingTop: 36 }}>
        <p className="muted" style={{ marginTop: 0, marginBottom: 8, fontSize: 13 }}>
          <a href="/oeuvre">← Back to collection</a>
        </p>
        <h1 className="oeuvre-wordmark">Add a piece</h1>
        <p className="muted" style={{ margin: "0 0 32px" }}>
          The passport is stamped the moment you save. Photos and the NFC tag
          can come after.
        </p>

        <form onSubmit={submit} className="card">
          <label className="label" htmlFor="title">
            Title
          </label>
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

          <div className="spacer-16" />
          <label className="label" htmlFor="artForm">
            Art form
          </label>
          <select
            id="artForm"
            className="input"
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

          <div className="spacer-16" />
          <label className="label" htmlFor="medium">
            Medium (optional)
          </label>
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

          <div className="spacer-16" />
          <label className="label" htmlFor="dimensions">
            Dimensions (optional)
          </label>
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

          <div className="spacer-16" />
          <label className="label" htmlFor="description">
            Description (optional)
          </label>
          <textarea
            id="description"
            maxLength={2000}
            className="input"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={createMutation.isPending}
            placeholder="Anything you want on the public passport — year painted, where you bought it, what it means to you."
          />

          {error && <p className="error">{error}</p>}

          <div className="spacer-24" />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={createMutation.isPending}
            style={{ width: "100%" }}
          >
            {createMutation.isPending ? "Saving…" : "Save & continue"}
          </button>
          <p className="muted" style={{ fontSize: 12, textAlign: "center", margin: "12px 0 0" }}>
            Free during the soft launch. Paid registration (₹100 + GST, $5 abroad) comes
            in a later update.
          </p>
        </form>
      </main>
    </>
  );
}
