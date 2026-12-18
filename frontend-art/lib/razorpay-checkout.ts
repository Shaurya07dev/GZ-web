"use client";

// Razorpay Checkout opener. Loads the script lazily (checkout is only
// needed when the user clicks "Pay fee"), opens the modal, and resolves
// the returned payload or rejects on dismiss.

const SCRIPT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

type RazorpayWindow = Window & {
  Razorpay?: new (opts: unknown) => { open(): void; close(): void };
};

let scriptPromise: Promise<void> | null = null;

async function loadRazorpayScript(): Promise<void> {
  if (typeof window === "undefined") throw new Error("Razorpay only works in a browser");
  if ((window as RazorpayWindow).Razorpay) return;
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
      if (existing) {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error("Razorpay script failed to load")), { once: true });
        return;
      }
      const s = document.createElement("script");
      s.src = SCRIPT_SRC;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Razorpay script failed to load"));
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

export interface OpenCheckoutInput {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: "INR"; // Razorpay bills in INR; USD display is cosmetic
  description: string;
  prefill?: { name?: string; email?: string; contact?: string };
}

export interface CheckoutResult {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export async function openRazorpayCheckout(input: OpenCheckoutInput): Promise<CheckoutResult> {
  await loadRazorpayScript();
  const w = window as RazorpayWindow;
  if (!w.Razorpay) throw new Error("Razorpay unavailable");

  return new Promise<CheckoutResult>((resolve, reject) => {
    const rz = new w.Razorpay!({
      key: input.keyId,
      order_id: input.orderId,
      amount: input.amountPaise,
      currency: input.currency,
      name: "GalleryZone Oeuvre",
      description: input.description,
      prefill: input.prefill,
      theme: { color: "#c9a46b" },
      handler: (response: CheckoutResult) => resolve(response),
      modal: {
        ondismiss: () => reject(new Error("Payment cancelled")),
      },
    });
    rz.open();
  });
}
