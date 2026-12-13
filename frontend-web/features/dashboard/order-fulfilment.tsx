"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useArtistDashboardArtworks } from "@/hooks/useArtistArtworks";
import { notify } from "@/lib/notify";
import { artistDashboardService, type ParcelInput } from "@/services/artistDashboardService";
import type { Order } from "@/types/order";

// The artist's two steps on a sale (BH-12): Confirm a paid order, then Ready to
// ship a confirmed one, which is what books the courier. The API decides what is
// allowed; its refusals are shown as they come.

const PARCEL_FIELDS: { key: keyof ParcelInput; label: string; max: number }[] = [
  { key: "weightKg", label: "Weight (kg)", max: 100 },
  { key: "lengthCm", label: "Length (cm)", max: 300 },
  { key: "breadthCm", label: "Breadth (cm)", max: 300 },
  { key: "heightCm", label: "Height (cm)", max: 300 },
];
const MAX_PHOTOS = 8;

export function OrderActions({ order }: { order: Order }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const confirm = useMutation({
    mutationFn: () => artistDashboardService.confirmOrder(order.id),
    onSuccess: () => notify.success("Order confirmed"),
    onError: notify.error("Couldn't confirm the order"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["artist-orders"] }),
  });

  if (order.status === "paid") {
    return (
      <Button size="sm" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
        {confirm.isPending ? "Confirming…" : "Confirm"}
      </Button>
    );
  }
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>Ready to ship</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ready to ship</DialogTitle>
          </DialogHeader>
          <ReadyToShipForm order={order} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReadyToShipForm({ order, onDone }: { order: Order; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);

  const ship = useMutation({
    mutationFn: async (parcel: ParcelInput) => {
      const photoUrls: string[] = [];
      // One at a time: phone connections are slow, and the error names the photo.
      for (const file of files) photoUrls.push(await artistDashboardService.uploadPackingPhoto(order.id, file));
      return artistDashboardService.readyToShip(order.id, { ...parcel, photoUrls });
    },
    onSuccess: ({ booked }) => {
      notify.success("Marked ready to ship", booked ? "The courier is booked. Print the label and stick it on the parcel." : "Courier not assigned yet.");
      onDone();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["artist-orders"] }),
  });

  const tooMany = files.length > MAX_PHOTOS;

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        ship.mutate(Object.fromEntries(PARCEL_FIELDS.map((f) => [f.key, Number(data.get(f.key))])) as unknown as ParcelInput);
      }}
    >
      <NfcLockState artworkId={order.artworkId} />
      <div className="grid grid-cols-2 gap-3">
        {PARCEL_FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`parcel-${f.key}`}>{f.label}</Label>
            <Input id={`parcel-${f.key}`} name={f.key} type="number" inputMode="decimal" step="any" min="0.01" max={f.max} required />
          </div>
        ))}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="parcel-photos">Photos of the packed parcel (1 to {MAX_PHOTOS})</Label>
        <Input
          id="parcel-photos"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          required
          onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
        />
      </div>
      {(tooMany || ship.error) && (
        <p role="alert" className="text-xs text-destructive">
          {tooMany ? `Choose up to ${MAX_PHOTOS} photos.` : ship.error?.message}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={ship.isPending || tooMany}>
        {ship.isPending ? "Booking the courier…" : "Book the courier"}
      </Button>
    </form>
  );
}

function NfcLockState({ artworkId }: { artworkId: string }) {
  const { data: artworks } = useArtistDashboardArtworks();
  const artwork = artworks?.find((a) => a.id === artworkId);
  if (!artwork) return null;
  if (artwork.nfcLockedAt) return <p className="text-xs text-muted-foreground">NFC tag: locked.</p>;
  return (
    <p className="text-xs text-amber-700 dark:text-amber-300">
      NFC tag: not locked yet.{" "}
      <Link href="/dashboard/coa-nfc" className="font-medium underline underline-offset-2">Lock the tag</Link>
    </p>
  );
}
