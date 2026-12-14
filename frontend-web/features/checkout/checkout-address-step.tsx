"use client";

import { useEffect, useState } from "react";
import { useForm, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, MapPin, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldLabel,
  FieldError,
  FieldGroup,
} from "@/components/ui/field";
import { useAddresses, useAddAddressMutation } from "@/hooks/useAddresses";
import { customerService } from "@/services/customerService";
import type { Address } from "@/types/customer";

const addressSchema = z.object({
  line1: z.string().min(3, "Enter the address line"),
  line2: z.string().optional(),
  city: z.string().min(2, "Enter the city"),
  state: z.string().min(2, "Enter the state"),
  pincode: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit pincode"),
  isDefault: z.boolean(),
});
type AddressFormValues = z.infer<typeof addressSchema>;

const EMPTY_VALUES: AddressFormValues = {
  line1: "",
  line2: "",
  city: "",
  state: "",
  pincode: "",
  isDefault: false,
};

interface CheckoutAddressStepProps {
  selectedAddressId: string | null;
  onSelect: (address: Address) => void;
  onContinue: () => void;
}

// Step 1 of checkout: pick a saved address or add a new one inline. Mirrors
// the Addresses account page's field set (Task 5) but as a lighter inline
// variant rather than reusing that page's Dialog component here, per the
// plan's "don't force a wrapper if it's awkward" note.
//
// A freshly-added address is tracked in local `sessionAddresses` so that the
// buyer sees it instantly without waiting for the server refetch, and it is
// also pushed through useAddAddressMutation (which invalidates the addresses
// query, so the refetch brings the same row back from the server). Deduping
// by id below collapses the two sources: 14 Dec 2026 the buyer saw the same
// address twice right after saving, because the optimistic session row and
// the just-refetched server row were both being rendered. Keep the session
// cache so the UX stays instant, dedup so no duplicate flash.
export function CheckoutAddressStep({
  selectedAddressId,
  onSelect,
  onContinue,
}: CheckoutAddressStepProps) {
  const { data: fetchedAddresses, isPending } = useAddresses();
  const [sessionAddresses, setSessionAddresses] = useState<Address[]>([]);
  const [isAdding, setIsAdding] = useState(false);
  const addAddressMutation = useAddAddressMutation();

  // Server list wins on conflict: the server has the canonical isDefault
  // flag + any admin-side normalisation. Session rows only fill gaps while
  // the refetch is in flight.
  const seenIds = new Set<string>();
  const addresses: Address[] = [];
  for (const a of fetchedAddresses ?? []) {
    seenIds.add(a.id);
    addresses.push(a);
  }
  for (const a of sessionAddresses) {
    if (!seenIds.has(a.id)) addresses.push(a);
  }

  // Once the server echoes a session row back, drop it from sessionAddresses
  // so the local cache doesn't grow across a long checkout. One-shot cleanup
  // per fetched list change; the dedup above handles the brief overlap.
  useEffect(() => {
    if (!fetchedAddresses || sessionAddresses.length === 0) return;
    const serverIds = new Set(fetchedAddresses.map((a) => a.id));
    if (sessionAddresses.some((a) => serverIds.has(a.id))) {
      setSessionAddresses((prev) => prev.filter((a) => !serverIds.has(a.id)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchedAddresses]);

  const { control, handleSubmit, reset, setValue } = useForm<AddressFormValues>({
    resolver: zodResolver(addressSchema),
    defaultValues: EMPTY_VALUES,
  });

  // Same pincode → city/state autofill as address-form-dialog. useWatch (not
  // watch()) and primitive deps so React Compiler doesn't memoise the effect
  // on a cached query object across re-opens of the inline form.
  const pincodeValue = useWatch({ control, name: "pincode" }) ?? "";
  const isFullPincode = /^\d{6}$/.test(pincodeValue);
  const pincodeLookup = useQuery({
    queryKey: ["pincode-lookup", pincodeValue],
    queryFn: () => customerService.lookupPincode(pincodeValue),
    enabled: isFullPincode,
    staleTime: 86_400_000,
    retry: false,
  });
  const cityValue = useWatch({ control, name: "city" }) ?? "";
  const stateValue = useWatch({ control, name: "state" }) ?? "";
  useEffect(() => {
    if (!pincodeLookup.data) return;
    if (!cityValue.trim() && pincodeLookup.data.city) {
      setValue("city", pincodeLookup.data.city, { shouldValidate: true });
    }
    if (!stateValue.trim() && pincodeLookup.data.state) {
      setValue("state", pincodeLookup.data.state, { shouldValidate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pincodeLookup.data?.city, pincodeLookup.data?.state]);

  function onSubmit(values: AddressFormValues) {
    addAddressMutation.mutate(
      { ...values, line2: values.line2 || undefined },
      {
        onSuccess: (newAddress) => {
          setSessionAddresses((prev) => [...prev, newAddress]);
          onSelect(newAddress);
          setIsAdding(false);
          reset(EMPTY_VALUES);
        },
      },
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="font-display text-xl font-semibold text-foreground">
          Where should we deliver this?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose a saved address, or add a new one for this order.
        </p>
      </div>

      {isPending ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-lg border border-border bg-muted/40"
            />
          ))}
        </div>
      ) : (
        <div
          role="radiogroup"
          aria-label="Delivery address"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          {addresses.map((address) => {
            const selected = address.id === selectedAddressId;
            return (
              <button
                key={address.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onSelect(address)}
                className={cn(
                  "relative flex flex-col gap-1 rounded-lg border px-4 py-3.5 text-left text-sm transition-colors",
                  selected
                    ? "border-gold/60 bg-gold/10"
                    : "border-border hover:border-gold/30 hover:bg-card",
                )}
              >
                <span className="flex items-center gap-1.5 pr-6 font-medium text-foreground">
                  <MapPin
                    className="size-3.5 shrink-0 text-gold-bright"
                    strokeWidth={1.75}
                  />
                  {address.line1}
                </span>
                {address.line2 && (
                  <span className="text-muted-foreground">{address.line2}</span>
                )}
                <span className="text-muted-foreground">
                  {address.city}, {address.state} {address.pincode}
                </span>
                {address.isDefault && (
                  <span className="mt-1 w-fit rounded-full border border-gold/40 px-2 py-0.5 text-[0.65rem] font-medium tracking-wide text-gold-bright uppercase">
                    Default
                  </span>
                )}
                {selected && (
                  <CheckCircle2
                    className="absolute top-3.5 right-3.5 size-4 text-gold-bright"
                    strokeWidth={2}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}

      {!isAdding ? (
        <button
          type="button"
          onClick={() => setIsAdding(true)}
          className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-gold-bright hover:underline"
        >
          <Plus className="size-4" strokeWidth={1.75} />
          Add a new address
        </button>
      ) : (
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
        >
          <FieldGroup className="gap-4">
            <Controller
              control={control}
              name="line1"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="checkout-line1">
                    Address line 1
                  </FieldLabel>
                  <Input
                    id="checkout-line1"
                    className="h-10"
                    {...field}
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            <Controller
              control={control}
              name="line2"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="checkout-line2">
                    Address line 2 (optional)
                  </FieldLabel>
                  <Input
                    id="checkout-line2"
                    className="h-10"
                    {...field}
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            {/* Pincode first — the India Post lookup fills city + state when
                a 6-digit code is entered, so asking for pincode first saves
                the buyer from typing two fields the backend can derive. */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Controller
                control={control}
                name="pincode"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="checkout-pincode">
                      Pincode
                      {pincodeLookup.isFetching && isFullPincode ? (
                        <span className="ml-1.5 text-[11px] text-muted-foreground">
                          looking up…
                        </span>
                      ) : null}
                    </FieldLabel>
                    <Input
                      id="checkout-pincode"
                      inputMode="numeric"
                      maxLength={6}
                      className="h-10"
                      {...field}
                      aria-invalid={fieldState.invalid}
                    />
                    <FieldError errors={[fieldState.error]} />
                  </Field>
                )}
              />
              <Controller
                control={control}
                name="city"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="checkout-city">City</FieldLabel>
                    <Input
                      id="checkout-city"
                      className="h-10"
                      {...field}
                      aria-invalid={fieldState.invalid}
                    />
                    <FieldError errors={[fieldState.error]} />
                  </Field>
                )}
              />
              <Controller
                control={control}
                name="state"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="checkout-state">State</FieldLabel>
                    <Input
                      id="checkout-state"
                      className="h-10"
                      {...field}
                      aria-invalid={fieldState.invalid}
                    />
                    <FieldError errors={[fieldState.error]} />
                  </Field>
                )}
              />
            </div>
            <Controller
              control={control}
              name="isDefault"
              render={({ field }) => (
                <label className="flex items-center gap-2.5 text-sm text-foreground">
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(checked) =>
                      field.onChange(checked === true)
                    }
                  />
                  Set as default address
                </label>
              )}
            />
          </FieldGroup>

          <div className="flex items-center gap-3">
            <Button
              type="submit"
              size="sm"
              disabled={addAddressMutation.isPending}
            >
              {addAddressMutation.isPending ? "Saving…" : "Save address"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setIsAdding(false);
                reset(EMPTY_VALUES);
              }}
              disabled={addAddressMutation.isPending}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div className="flex justify-end border-t border-border pt-5">
        <Button onClick={onContinue} disabled={!selectedAddressId}>
          Continue to review
        </Button>
      </div>
    </div>
  );
}
