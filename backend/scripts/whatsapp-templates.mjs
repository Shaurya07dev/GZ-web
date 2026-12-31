// The WhatsApp templates Meta has to approve before WHATSAPP_UPDATES=true.
//
//   npm run whatsapp:templates              print them (sends nothing)
//   npm run whatsapp:templates -- --submit  send the ones Meta doesn't have yet for approval
//   npm run whatsapp:templates -- --status  what Meta has decided so far
//
// --submit and --status read WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID from the environment or ../.env.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { catalogue } from "../apps/api/src/mail/templates.ts";
import { metaName, submission, varCount, whatsappTemplates } from "../apps/api/src/mail/whatsapp-messages.ts";

const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const sites = {
  site: (process.env.PUBLIC_SITE_URL || "https://www.galleryzone.in").replace(/\/$/, ""),
  oeuvreSite: (process.env.PUBLIC_OEUVRE_SITE_URL || "https://galleryzone.art").replace(/\/$/, ""),
};
// Example values: the catalogue's sample data where there is some, else plain stand-ins.
const samples = new Map(catalogue.map((e) => e.make(sites)?.whatsapp).filter(Boolean).map((m) => [m.template, m.vars]));
const all = Object.keys(whatsappTemplates).map((name) => submission(name, samples.get(name) ?? Array.from({ length: varCount(whatsappTemplates[name].body) }, (_, i) => ["Monsoon Study", "₹18,500", "12 January 2027"][i] ?? "example"), sites));

const mode = process.argv[2];
if (mode !== "--submit" && mode !== "--status") {
  console.log(JSON.stringify(all, null, 2));
  console.error(`\n${all.length} templates. Nothing was sent. Add --submit to send them to Meta.`);
  process.exit(0);
}

const { WHATSAPP_ACCESS_TOKEN: token, WHATSAPP_BUSINESS_ACCOUNT_ID: waba } = process.env;
if (!token || !waba) {
  console.error("WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID must be set");
  process.exit(1);
}
const graph = async (path, init) => {
  const res = await fetch(path.startsWith("https:") ? path : `https://graph.facebook.com/v22.0/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(20_000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.error_user_msg ?? body.error?.message ?? `HTTP ${res.status}`);
  return body;
};
const known = new Map();
for (let next = `${waba}/message_templates?fields=name,status,rejected_reason&limit=100`; next; ) {
  const page = await graph(next);
  for (const t of page.data) known.set(t.name, t);
  next = page.paging?.next;
}

if (mode === "--status") {
  for (const t of all) console.log(`${(known.get(t.name)?.status ?? "NOT SENT").padEnd(10)} ${t.name} ${known.get(t.name)?.rejected_reason ?? ""}`);
  const waiting = all.filter((t) => known.get(t.name)?.status !== "APPROVED").length;
  console.log(waiting ? `\n${waiting} still to be approved.` : "\nAll approved: WHATSAPP_UPDATES=true can go on.");
  process.exit(0);
}
let failed = 0;
for (const t of all.filter((x) => !known.has(x.name))) {
  try {
    const { status } = await graph(`${waba}/message_templates`, { method: "POST", body: JSON.stringify(t) });
    console.log(`${status.padEnd(10)} ${t.name}`);
  } catch (error) {
    failed++;
    console.log(`FAILED     ${t.name}: ${error.message}`);
  }
}
process.exit(failed ? 1 : 0);
