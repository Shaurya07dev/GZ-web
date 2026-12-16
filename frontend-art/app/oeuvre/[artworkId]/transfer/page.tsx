"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService } from "@/lib/oeuvre-service";

export default function InitiateTransferPage(props: { params: Promise<{ artworkId: string }> }) {
  const { artworkId } = use(props.params);
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [channel, setChannel] = useState<"email" | "phone">("email");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const artwork = useQuery({
    queryKey: ["oeuvre-artwork", artworkId],
    queryFn: () => oeuvreService.getArtwork(artworkId),
    enabled: ready,
  });

  const mutation = useMutation({
    mutationFn: () =>
      oeuvreService.initiateTransfer({
        artworkId,
        toEmail: channel === "email" ? value.trim() : null,
        toPhone: channel === "phone" ? value.trim() : null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      router.push("/oeuvre");
    },
    onError: (err: Error) => setError(err.message),
  });

  if (!ready) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (channel === "phone" && !/^\+?[0-9]{10,15}$/.test(value.trim())) {
      setError("Enter a valid phone number — digits only, optional + prefix.");
      return;
    }
    mutation.mutate();
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow" style={{ paddingTop: 36 }}>
        <p className="muted" style={{ marginTop: 0, marginBottom: 8, fontSize: 13 }}>
          <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`}>← Back to piece</Link>
        </p>
        <h1 className="oeuvre-wordmark">Transfer ownership</h1>
        {artwork.data && (
          <p className="muted" style={{ margin: "0 0 28px" }}>
            Transferring <strong style={{ color: "var(--fg)" }}>{artwork.data.title}</strong>
          </p>
        )}

        <div className="card">
          <p className="muted" style={{ fontSize: 14, marginTop: 0 }}>
            The recipient will get an email or SMS with instructions to accept.
            If they don&rsquo;t have an Oeuvre account yet, they&rsquo;ll be
            invited to create one. Transfers expire after 30 days.
          </p>

          <form onSubmit={submit}>
            <div
              style={{
                display: "flex",
                gap: 8,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: 4,
                marginBottom: 12,
              }}
            >
              <ChannelOption
                active={channel === "email"}
                onClick={() => setChannel("email")}
                label="Email"
              />
              <ChannelOption
                active={channel === "phone"}
                onClick={() => setChannel("phone")}
                label="Phone"
              />
            </div>

            <label className="label" htmlFor="recipient">
              {channel === "email" ? "Recipient email" : "Recipient phone (with country code)"}
            </label>
            <input
              id="recipient"
              type={channel === "email" ? "email" : "tel"}
              required
              className="input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={mutation.isPending}
              placeholder={channel === "email" ? "collector@example.com" : "+919876543210"}
            />
            {error && <p className="error">{error}</p>}
            <div className="spacer-24" />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={mutation.isPending}
              style={{ width: "100%" }}
            >
              {mutation.isPending ? "Sending…" : "Initiate transfer"}
            </button>
          </form>
        </div>
      </main>
    </>
  );
}

function ChannelOption({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        background: active ? "var(--gold)" : "transparent",
        color: active ? "#1a1512" : "var(--fg)",
        border: "none",
        padding: "8px 12px",
        borderRadius: 6,
        fontSize: 13,
        fontWeight: 500,
      }}
    >
      {label}
    </button>
  );
}
