"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService } from "@/lib/oeuvre-service";

type NdefReaderWindow = Window & {
  NDEFReader?: new () => {
    scan: () => Promise<void>;
    write: (payload: unknown) => Promise<void>;
    onreading: ((event: { serialNumber?: string }) => void) | null;
  };
};

export default function LinkNfcPage(props: { params: Promise<{ artworkId: string }> }) {
  const { artworkId } = use(props.params);
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [supported, setSupported] = useState<boolean | null>(null);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setSupported("NDEFReader" in window);
  }, []);

  const artwork = useQuery({
    queryKey: ["oeuvre-artwork", artworkId],
    queryFn: () => oeuvreService.getArtwork(artworkId),
    enabled: ready,
  });

  const link = useMutation({
    mutationFn: (tagUid: string) => oeuvreService.linkNfc(artworkId, tagUid),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["oeuvre-artwork", artworkId] });
      router.push(`/oeuvre/${encodeURIComponent(artworkId)}`);
    },
    onError: (err: Error) => setError(err.message),
  });

  async function scanAndLink() {
    setError(null);
    setStatus("Hold the NFC tag against the back of your phone…");
    try {
      const reader = new (window as NdefReaderWindow).NDEFReader!();
      await reader.scan();
      reader.onreading = (event) => {
        const uid = event.serialNumber?.replace(/:/g, "").toUpperCase();
        if (!uid) {
          setError("Tag detected but no serial number returned. Try again.");
          setStatus("");
          return;
        }
        setStatus(`Tag UID ${uid} read — pairing…`);
        link.mutate(uid);
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open NFC");
      setStatus("");
    }
  }

  if (!ready) return null;

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`} className="back-link">
          ← Back to piece
        </Link>
        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Link an NFC tag</p>
          <h1 className="wordmark">Pair the chip</h1>
          {artwork.data && (
            <p className="muted" style={{ marginTop: 6 }}>
              Pairing with <strong style={{ color: "var(--fg)" }}>{artwork.data.title}</strong>
            </p>
          )}
        </div>

        <div className="card">
          {supported === null ? (
            <p className="muted">Checking NFC support…</p>
          ) : supported === false ? (
            <>
              <h3 style={{ marginTop: 0 }}>This browser can&rsquo;t read NFC tags</h3>
              <p className="muted">
                NFC pairing needs Android Chrome or Edge. On iPhone or
                desktop, open this page in the GalleryZone mobile app — the
                flow is the same, just in native code.
              </p>
              <div className="sp-16" />
              <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`} className="btn btn-block">
                Back to piece
              </Link>
            </>
          ) : (
            <>
              <ol
                style={{
                  margin: 0,
                  paddingLeft: "var(--sp-5)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--sp-2)",
                  color: "var(--fg-dim)",
                  fontSize: "0.92rem",
                }}
              >
                <li>Hold your NTAG 213 chip against the back of this phone.</li>
                <li>The browser will ask for NFC permission the first time.</li>
                <li>Once the tag writes, the piece becomes locked to that specific chip.</li>
              </ol>
              <div className="sp-24" />
              <button
                className="btn btn-primary btn-block btn-lg"
                onClick={scanAndLink}
                disabled={link.isPending}
              >
                {link.isPending ? "Linking…" : "Start NFC scan"}
              </button>
              {status && <p className="muted" style={{ fontSize: "0.88rem", marginTop: "var(--sp-3)" }}>{status}</p>}
              {error && <p className="error">{error}</p>}
            </>
          )}
        </div>
      </main>
    </>
  );
}
