"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService } from "@/lib/oeuvre-service";

// WebNFC is Android Chrome / Edge only. iOS Safari and desktop browsers
// don't expose NDEFReader. On those devices, the aggregator / collector
// has to use the mobile app's NFC flow (Phase 4). Here we gate on the
// capability and surface a clear message otherwise.
//
// Reference: https://developer.mozilla.org/en-US/docs/Web/API/Web_NFC_API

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
      <main className="container-narrow" style={{ paddingTop: 36 }}>
        <p className="muted" style={{ marginTop: 0, marginBottom: 8, fontSize: 13 }}>
          <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`}>← Back to piece</Link>
        </p>
        <h1 className="oeuvre-wordmark">Link NFC tag</h1>
        {artwork.data && (
          <p className="muted" style={{ margin: "0 0 28px" }}>
            Pairing a tag with <strong style={{ color: "var(--fg)" }}>{artwork.data.title}</strong>
          </p>
        )}

        <div className="card">
          {supported === null ? (
            <p className="muted">Checking NFC support…</p>
          ) : supported === false ? (
            <>
              <p style={{ margin: 0 }}>
                This browser can&rsquo;t read NFC tags.
              </p>
              <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
                NFC pairing needs Android Chrome or Edge. On iPhone or desktop,
                use the GalleryZone mobile app instead — it has the same flow.
              </p>
              <div className="spacer-16" />
              <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`} className="btn">
                Back to piece
              </Link>
            </>
          ) : (
            <>
              <p className="muted" style={{ fontSize: 14, marginTop: 0 }}>
                1. Hold your NTAG 215 chip against the back of this phone.<br />
                2. The browser will ask for permission the first time.<br />
                3. The piece is locked to this tag the moment you tap Lock.
              </p>
              <div className="spacer-16" />
              <button
                className="btn btn-primary"
                onClick={scanAndLink}
                disabled={link.isPending}
                style={{ width: "100%" }}
              >
                {link.isPending ? "Linking…" : "Start NFC scan"}
              </button>
              {status && <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>{status}</p>}
              {error && <p className="error">{error}</p>}
            </>
          )}
        </div>
      </main>
    </>
  );
}
