// What Meta's WhatsApp webhook tells us, without NestJS so the check script can
// run it: someone replied, or a message we sent never arrived.

import { createHmac, timingSafeEqual } from "node:crypto";
import { optOutOrIn } from "../mail/whatsapp-messages.ts";

export interface WhatsAppWebhookBody {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: Array<{ from?: string; text?: { body?: string }; button?: { text?: string } }>;
        statuses?: Array<{ id?: string; status?: string; errors?: Array<{ code?: number; title?: string }> }>;
      };
    }>;
  }>;
}

export type WhatsAppEvent = { kind: "out" | "in"; phone: string } | { kind: "failed"; messageId: string; error: string };

/** The parts of the payload we act on. Pure. */
export function whatsAppEvents(body: WhatsAppWebhookBody): WhatsAppEvent[] {
  const values = (body.entry ?? []).flatMap((e) => (e.changes ?? []).map((c) => c.value ?? {}));
  return values.flatMap((value): WhatsAppEvent[] => [
    ...(value.messages ?? []).flatMap((m): WhatsAppEvent[] => {
      const kind = optOutOrIn(m.text?.body ?? m.button?.text ?? "");
      return kind && m.from ? [{ kind, phone: m.from }] : [];
    }),
    ...(value.statuses ?? []).flatMap((s): WhatsAppEvent[] =>
      s.status === "failed" && s.id ? [{ kind: "failed", messageId: s.id, error: `${s.errors?.[0]?.code ?? "?"} ${s.errors?.[0]?.title ?? "not delivered"}` }] : [],
    ),
  ]);
}

/** Meta signs the raw body with the app secret: `X-Hub-Signature-256: sha256=<hex>`. */
export function validMetaSignature(raw: Buffer | string, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(raw).digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
