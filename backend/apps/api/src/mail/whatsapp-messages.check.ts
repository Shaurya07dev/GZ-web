// Run: node --experimental-strip-types apps/api/src/mail/whatsapp-messages.check.ts
//      ... --write   also rewrites the tables in docs/NOTIFICATIONS.md
//
// Every WhatsApp template passes the rules Meta rejects templates for, every
// email that names one fills it completely, no one-time link can reach WhatsApp,
// and docs/NOTIFICATIONS.md lists exactly what is sent.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { validMetaSignature, whatsAppEvents } from "../sms/whatsapp-webhook.ts";
import { catalogue, type Content } from "./templates.ts";
import { FOOTER, buildTemplateMessage, carriesSecret, cleanVar, linkSuffix, optOutOrIn, preview, submission, varCount, whatsappTemplates, type WhatsAppTemplateName } from "./whatsapp-messages.ts";

const SITE = "https://www.galleryzone.in";
const OEUVRE = "https://galleryzone.art";
const ctx = { site: SITE, oeuvreSite: OEUVRE };
const names = Object.keys(whatsappTemplates) as WhatsAppTemplateName[];

// ── Meta's rules ────────────────────────────────────────────────────────
for (const name of names) {
  const { body, button } = whatsappTemplates[name] as { body: string; button?: string };
  const numbers = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  assert.deepEqual([...new Set(numbers)].sort((a, b) => a - b), Array.from({ length: varCount(body) }, (_, i) => i + 1), `${name}: variables must be numbered from {{1}} with none skipped`);
  assert.ok(!/^\s*\{\{/.test(body) && !/\}\}[\s.!?]*$/.test(body), `${name}: a body can't start or end with a variable`);
  assert.ok(!/\}\}\s*\{\{/.test(body), `${name}: two variables can't sit side by side`);
  assert.ok(body.length <= 1024 && !/\n{3,}| {4,}/.test(body), `${name}: too long or too much blank space`);
  assert.ok(varCount(body) * 3 <= body.split(/\s+/).length, `${name}: too many variables for so few words`);
  assert.ok(!button || button.length <= 25, `${name}: button label over 25 characters`);
  assert.match(submission(name, [], { site: SITE, oeuvreSite: OEUVRE }).name, /^[a-z0-9_]{1,512}$/);
}
assert.ok(FOOTER.length <= 60 && !FOOTER.includes("{{"));

// ── Every email with a WhatsApp message fills it ────────────────────────
const used = new Set<string>();
const contents: Array<{ id: string; who: string; when: string; content: Content }> = catalogue.map((e) => ({ id: e.id, who: e.who, when: e.when, content: e.make(ctx)! }));
for (const { id, content } of contents) {
  const message = content.whatsapp;
  if (!message) continue;
  used.add(message.template);
  assert.equal(message.vars.length, varCount(whatsappTemplates[message.template].body), `${id}: ${message.template} needs a value for every variable`);
  assert.ok(!/undefined|NaN|\{\{|\?\?/.test(preview(message)), `${id}: ${preview(message)}`);
  const sent = buildTemplateMessage("919876543210", message, linkSuffix(content.layout.cta?.url, SITE));
  assert.ok(!carriesSecret(JSON.stringify(sent)), `${id}: carries a one-time link`);
}
// The Oeuvre emails have no catalogue row, so they are read from the source.
const source = readFileSync(new URL("./templates.ts", import.meta.url), "utf8");
for (const name of names) assert.ok(used.has(name) || source.includes(`"${name}"`), `${name} is written but nothing sends it`);

// ── Links, values and replies ───────────────────────────────────────────
assert.equal(linkSuffix(`${SITE}/account/orders/o1`, SITE), "account/orders/o1");
assert.equal(linkSuffix(`${SITE}/verify-email?token=abc`, SITE), null, "a confirmation link proves the EMAIL address, so it never leaves email");
assert.equal(linkSuffix("https://www.galleryzone.in.evil.test/x", SITE), null);
assert.equal(cleanVar("Dusk\n\n&   Dawn"), "Dusk & Dawn");
assert.equal(cleanVar("  "), "not given");
assert.equal(cleanVar("Too dark. Re-shoot it."), "Too dark. Re-shoot it");
assert.equal(cleanVar("x".repeat(500)).length, 160);
for (const word of ["STOP", " stop. ", "Unsubscribe"]) assert.equal(optOutOrIn(word), "out");
assert.equal(optOutOrIn("start"), "in");
assert.equal(optOutOrIn("please don't stop the delivery"), null);

const payload = { entry: [{ changes: [{ value: { messages: [{ from: "919876543210", text: { body: "Stop" } }, { from: "919876543210", text: { body: "hello" } }], statuses: [{ id: "wamid.1", status: "failed", errors: [{ code: 131026, title: "Undeliverable" }] }, { id: "wamid.2", status: "read" }] } }] }] };
assert.deepEqual(whatsAppEvents(payload), [{ kind: "out", phone: "919876543210" }, { kind: "failed", messageId: "wamid.1", error: "131026 Undeliverable" }]);
assert.deepEqual(whatsAppEvents({}), []);
const raw = JSON.stringify(payload);
const good = `sha256=${createHmac("sha256", "s3cret").update(raw).digest("hex")}`;
assert.ok(validMetaSignature(raw, good, "s3cret"));
for (const bad of [undefined, "", "sha256=", "sha256=00", good.replace("sha256=", "")]) assert.ok(!validMetaSignature(raw, bad, "s3cret"));
assert.ok(!validMetaSignature(raw + " ", good, "s3cret"));

// ── The readable plan ───────────────────────────────────────────────────
const EMAIL_ONLY = new Set(["password-reset", "verify-email", "signup-email-otp", "password-reset-otp", "enquiry-received"]);
const cell = (s: string) => s.replace(/\|/g, "\\|");
const table = ["Everyone", "Collector", "Artist", "Aggregator", "Admin"]
  .map((who) => {
    const rows = contents.filter((c) => c.who === who).map(({ id, when, content }) => {
      const inApp = EMAIL_ONLY.has(id) ? "no" : "yes";
      return `| ${cell(when)} | ${cell(content.subject)} | ${inApp} | ${inApp} | ${content.whatsapp ? cell(preview(content.whatsapp)) : "no"} |`;
    });
    return `### ${who} (${rows.length})\n\n| When | Email subject | In-app | Push | WhatsApp |\n| --- | --- | --- | --- | --- |\n${rows.join("\n")}`;
  })
  .join("\n\n");
const oeuvre = names.filter((n) => (whatsappTemplates[n] as { oeuvre?: boolean }).oeuvre).map((n) => `| \`${n}\` | ${cell(whatsappTemplates[n].body)} |`).join("\n");
const generated = `${table}\n\n### Oeuvre\n\nEach also has its email, in-app copy and push.\n\n| WhatsApp template | Words |\n| --- | --- |\n${oeuvre}\n`;

const docUrl = new URL("../../../../../docs/NOTIFICATIONS.md", import.meta.url);
if (existsSync(docUrl)) {
  const [START, END] = ["<!-- generated: npm run docs:notifications -->\n", "<!-- /generated -->"];
  const doc = readFileSync(docUrl, "utf8").replace(/\r\n/g, "\n");
  const [from, to] = [doc.indexOf(START) + START.length, doc.indexOf(END)];
  assert.ok(from >= START.length && to >= from, "docs/NOTIFICATIONS.md lost its generated markers");
  if (process.argv.includes("--write")) writeFileSync(docUrl, `${doc.slice(0, from)}\n${generated}\n${doc.slice(to)}`);
  else assert.equal(doc.slice(from, to).trim(), generated.trim(), "docs/NOTIFICATIONS.md is out of date: npm run docs:notifications");
}
console.log(`whatsapp-messages.check: ${names.length} templates pass Meta's rules, ${contents.filter((c) => c.content.whatsapp).length} of ${contents.length} catalogue events also go on WhatsApp`);
