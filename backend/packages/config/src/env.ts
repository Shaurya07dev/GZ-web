// Typed env loader. Every required variable is listed here once; a missing
// one fails fast at boot instead of surfacing as an undefined-is-not-a-
// function error three layers down in a webhook handler.

export interface AppEnv {
  nodeEnv: "development" | "staging" | "production" | "test";
  port: number;
  // Optional — nothing in this codebase actually uses Redis yet (it's
  // reserved for rate limiting/caching per the plan); required only once
  // something really connects to it.
  redisUrl: string | null;
  firebaseProjectId: string;
  /**
   * Razorpay — the payment gateway. Optional so the app boots without them
   * (the gateway answers 503 rather than the process refusing to start).
   *
   * The webhook secret is a THIRD credential, separate from the API secret:
   * you choose it in the Razorpay dashboard when registering the webhook, and
   * it is the only thing that signs `x-razorpay-signature`. Signing webhooks
   * with the API secret is a Cashfree habit that does not carry over.
   */
  razorpayKeyId: string | null;
  razorpayKeySecret: string | null;
  razorpayWebhookSecret: string | null;
  /**
   * RazorpayX — Razorpay's business banking product, SEPARATE from the
   * regular Razorpay payments API. It's what sends money OUT: artist
   * payouts, Oeuvre royalty payouts. The regular Razorpay key pair above
   * is for collecting money (the sender's 5% resale fee); these are the
   * complementary send-money credentials.
   *
   * `razorpayxAccountNumber` is the virtual account the money leaves
   * from — Razorpay assigns this when you enable RazorpayX on the
   * dashboard. It's a 13-14 digit "2323…" or similar number, NOT your
   * real bank account.
   *
   * All three optional: a missing credential turns automated payouts
   * off, and the admin flow falls back to the old manual "I'll do the
   * NEFT and reconcile" path. 18 Dec 2026.
   */
  razorpayxKeyId: string | null;
  razorpayxKeySecret: string | null;
  razorpayxAccountNumber: string | null;
  razorpayxWebhookSecret: string | null;
  /**
   * Cashfree Secure ID — Aadhaar/GSTIN verification, and nothing else. The
   * payment gateway is Razorpay (client decision, 5 Oct 2026), so the Cashfree
   * gateway credentials are gone; these are Secure ID's own key pair, issued
   * from its own dashboard section.
   *
   * Optional, so the verification routes answer 503 instead of blocking the
   * boot. `sandbox` is the default on purpose — going live is an explicit act,
   * never something a missing variable does for you.
   *
   * The public key is Secure ID's second 2FA method. Secure ID enforces 2FA on
   * every outbound call, and the alternative — an IP allow-list — cannot work
   * from a host with no static outbound IP. When this is set, each request
   * carries an X-Cf-Signature derived from it; when it is unset, the header is
   * omitted entirely and the account is expected to be on IP allow-listing
   * (Cashfree rejects requests that send both). Use the OLDEST client id on
   * the account for this flow — a newer key pair fails signature validation
   * specifically.
   */
  cashfreeEnv: "sandbox" | "production";
  cashfreeVerificationAppId: string | null;
  cashfreeVerificationSecretKey: string | null;
  cashfreeVerificationPublicKey: string | null;
  sentryDsn: string | null;
  gcpProjectId: string;
  /** Browser origins allowed by CORS. Comma-separated in env; defaults to the local Next dev server. */
  corsOrigins: string[];
  /**
   * "simulated" lets the order's own customer call
   * POST /v1/orders/:id/simulate-payment — i.e. mark their own order paid
   * without paying. "razorpay" closes that door.
   *
   * Because the permissive value is the one that costs money, this is parsed
   * strictly: an unrecognised value FAILS THE BOOT rather than falling back.
   * A silent fallback is exactly how a stale gateway name left over from a
   * provider switch would have turned into free checkout.
   */
  paymentsMode: "simulated" | "razorpay";
  /** S3-compatible object storage for artwork images (Railway bucket). Null until configured — image routes then 503. */
  /** Where this API is reachable by browsers — baked into image URLs. */
  publicApiUrl: string;
  /** The website's own origin. The gateway sends the buyer back here, and mail links point here. */
  publicSiteUrl: string;
  s3: { bucket: string; accessKeyId: string; secretAccessKey: string; endpoint: string; region: string } | null;
  /** Who signs the MOUs for Galleryzone. Unset leaves the company's name/designation blanks empty on every MOU. */
  mouSignatory: { name: string | null; designation: string | null };
  /**
   * Legal identity printed on tax invoices. All fields fall back to safe
   * placeholders so a dev PDF still renders without env plumbing; production
   * MUST set these (an invoice without a GSTIN is not a valid tax invoice).
   */
  invoiceSeller: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    gstin: string | null;
    /** 2-letter state code (e.g. "KA"). Used to decide CGST+SGST vs IGST. */
    stateCode: string;
    cin: string | null;
    supportEmail: string;
  };
  /**
   * WhatsApp Cloud API — the ONLY phone-OTP channel as of 21 Nov 2026
   * (MSG91 was removed; client now treats phone verification as
   * soft-optional on signup with a "verify later from profile" flow
   * when WhatsApp can't deliver). All four must be present to activate
   * WhatsApp; any one missing → `/v1/auth/phone-otp/send` answers 503.
   */
  whatsapp: {
    accessToken: string;
    phoneNumberId: string;
    businessAccountId: string;
    otpTemplateName: string;
    /** WHATSAPP_UPDATES=true: send account and order updates too. Off until Meta has approved those templates (docs/NOTIFICATIONS.md). */
    updatesEnabled: boolean;
    /** Both are needed for replies ("STOP") and delivery reports to reach us. */
    webhookVerifyToken: string | null;
    appSecret: string | null;
  } | null;
  /**
   * Masters India / WhiteBooks e-way bill GSP. Null until every variable
   * below is set, so the EwayBillService answers 503 and the Shiprocket
   * booking paths fall back to shipping WITHOUT an e-way bill (which is
   * the pre-launch state). Sandbox credentials are shared across all 36
   * state GSTIN sub-users documented in the WhiteBooks Credentials PDF;
   * production needs a GSP sub-user created on ewaybillgst.gov.in.
   *
   * `mode` is strict so a copy-paste typo can't silently send sandbox
   * traffic in production or vice versa.
   */
  ewayBill: {
    provider: "masters_india";
    mode: "sandbox" | "production";
    baseUrl: string;
    clientId: string;
    clientSecret: string;
    /** The registered GSTIN this account authenticates against. Must
     *  match INVOICE_SELLER_GSTIN in production; sandbox uses one of
     *  the 36 pre-created sub-user GSTINs instead. */
    gstin: string;
    /** Sub-user username on the government EWB portal, registered
     *  under this GSTIN specifically for GSP (Masters India) API
     *  access. Software only — never used by humans. */
    gstinUsername: string;
    gstinPassword: string;
    /** Email the WhiteBooks account was registered with. Appears on
     *  every request as the `email` query parameter per NIC spec. */
    accountEmail: string;
  } | null;
  /**
   * The one admin account GalleryZone operates with. The seed script runs on
   * every API boot: creates the Firebase Auth user if missing, writes the
   * users/{uid} profile with role:admin, resets the password if it drifted.
   * Idempotent — a second boot is a no-op if the account is already in order.
   *
   * Unset leaves the seed off (so dev builds don't try to touch Firebase);
   * production must set both.
   */
  adminSeed: { email: string; password: string } | null;
}

function required(name: string, value: string | undefined): string {
  if (!value || value.length === 0) {
    throw new Error(
      `Missing required environment variable ${name}. Set it in .env (see .env.example) — ` +
        `this backend never falls back to a hardcoded default for infra config.`,
    );
  }
  return value;
}

function optional(value: string | undefined): string | null {
  return value && value.length > 0 ? value : null;
}

/**
 * Cashfree hands you the Secure ID 2FA public key as a .pem file. How it
 * survives a trip through an environment variable varies, so all three shapes
 * that actually turn up are accepted and normalised to a real PEM:
 *
 *   - pasted verbatim, with real newlines (what Railway stores);
 *   - pasted into a UI that flattened the newlines into the two characters
 *     backslash-n;
 *   - base64 of the whole file, for env stores that dislike multi-line values.
 *
 * Anything that is not recognisably a PEM after that throws, because the
 * alternative is a signature that fails at runtime with an error that looks
 * exactly like a wrong key.
 */
function publicKeyOf(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  const pem = raw.includes("BEGIN")
    ? raw.replace(/\\n/g, "\n")
    : Buffer.from(raw, "base64").toString("utf8").trim();
  if (!pem.includes("BEGIN") || !pem.includes("KEY")) {
    throw new Error(
      "CASHFREE_VERIFICATION_PUBLIC_KEY is set but is not a PEM public key. Paste the .pem downloaded " +
        "from Cashfree (Developers > Two-Factor Authentication, under Secure ID), or its base64. Leave it " +
        "unset to fall back to IP allow-listing.",
    );
  }
  // A private key would actually WORK here — node derives the public half from
  // it — so nothing downstream would ever reveal the mistake. Refused at boot
  // instead, because Cashfree only ever issues a public key for this.
  if (pem.includes("PRIVATE KEY")) {
    throw new Error("CASHFREE_VERIFICATION_PUBLIC_KEY contains a PRIVATE key. Cashfree issues a PUBLIC key for Secure ID 2FA; do not store a private key here.");
  }
  return pem;
}

// Numeric state code → 2-letter postal abbreviation. The first two digits
// of a GSTIN ARE the state's numeric code (SGST/CGST assessment lives at
// the state level), so pairing a Telangana GSTIN with a Karnataka state
// code on the invoice is a GST-law violation — the buyer's accountant
// will reject it and their ITC claim silently fails. checkProdReadiness
// enforces GSTIN-vs-state-code consistency against this map.
const GSTIN_STATE_CODE_TO_LETTER: Record<string, string> = {
  "01": "JK", "02": "HP", "03": "PB", "04": "CH", "05": "UK", "06": "HR",
  "07": "DL", "08": "RJ", "09": "UP", "10": "BR", "11": "SK", "12": "AR",
  "13": "NL", "14": "MN", "15": "MZ", "16": "TR", "17": "ML", "18": "AS",
  "19": "WB", "20": "JH", "21": "OR", "22": "CT", "23": "MP", "24": "GJ",
  "25": "DD", "26": "DN", "27": "MH", "29": "KA", "30": "GA", "31": "LD",
  "32": "KL", "33": "TN", "34": "PY", "35": "AN", "36": "TS", "37": "AD",
  "38": "LA", "97": "OT",
};

const NODE_ENVS: readonly AppEnv["nodeEnv"][] = ["development", "staging", "production", "test"];

function nodeEnvOf(value: string | undefined): AppEnv["nodeEnv"] {
  if (value && (NODE_ENVS as readonly string[]).includes(value)) {
    return value as AppEnv["nodeEnv"];
  }
  return "development";
}

/**
 * Strict on purpose. "simulated" means a customer can mark their own order
 * paid, so every path that is not deliberate ends in an exception rather than
 * in that mode:
 *
 *   - an unrecognised value (a stale gateway name, a typo, "true") throws;
 *   - unset throws in production, where leaving it out is never intentional,
 *     while still defaulting to "simulated" for local development.
 */
function paymentsModeOf(value: string | undefined, nodeEnv: AppEnv["nodeEnv"]): AppEnv["paymentsMode"] {
  if (value === "simulated" || value === "razorpay") return value;
  if (value === undefined || value.length === 0) {
    if (nodeEnv === "production") {
      throw new Error(
        "PAYMENTS_MODE is not set. Set it to \"razorpay\" to take real payments, or \"simulated\" to " +
          "deliberately allow customers to mark their own orders paid. There is no default in production.",
      );
    }
    return "simulated";
  }
  throw new Error(
    `PAYMENTS_MODE=${JSON.stringify(value)} is not a valid mode. Use "razorpay" or "simulated". ` +
      `(If this says "cashfree", payments moved back to Razorpay — set it to "razorpay". Cashfree is now ` +
      `used only for Aadhaar/GSTIN verification. It is refused rather than ignored because falling back to ` +
      `"simulated" would let customers mark their own orders paid.)`,
  );
}

/**
 * Launch-day safety assertions that look at the already-loaded env and
 * throw if something would cause a visibly broken production — pre-launch
 * audit 14 Nov 2026 caught a few env traps a Railway misconfig would have
 * silently accepted. Called from loadEnv() right before the return, so a
 * misconfigured prod boot refuses rather than ending up with:
 *
 *   * tax invoices rendered without a GSTIN (not a valid tax invoice under
 *     GST law — HSN+GSTIN are both mandatory per section 31 of the CGST
 *     Act); earlier code fell back to a placeholder address + null GSTIN
 *     so a dev PDF would still render, which is desirable for dev and
 *     dangerous for prod.
 *   * the FINANCIAL_ENC_KEY missing, which would throw deep inside a
 *     profile-save handler the first time an artist saved their bank
 *     account; a buyer-facing timeout is worse than a boot-time refusal.
 *
 * Only runs when NODE_ENV=production so local dev keeps working without
 * every Railway secret being present on your laptop.
 */
function assertProductionReady(env: AppEnv, source: NodeJS.ProcessEnv): void {
  // Second guard: if the Firebase project id looks like a prod project
  // (we use `galleryzone-prod` for the real one), refuse simulated
  // payments REGARDLESS of NODE_ENV. Scenario: someone deploys with
  // NODE_ENV=staging but points at the prod Firestore; the simulated
  // mode slips through and real customers can mark their own orders
  // paid. Audit 1.9, 28 Nov 2026.
  const projectId = source.FIREBASE_PROJECT_ID?.trim() ?? "";
  const looksLikeProd = /(^|[-_])prod(-|_|$)/i.test(projectId);
  if (looksLikeProd && env.paymentsMode === "simulated") {
    throw new Error(
      `Boot refused: FIREBASE_PROJECT_ID "${projectId}" looks like a production project but PAYMENTS_MODE=simulated. Simulated mode lets customers mark their own orders paid — never acceptable against prod data. Set PAYMENTS_MODE=razorpay.`,
    );
  }
  if (env.nodeEnv !== "production") return;
  const missing: string[] = [];

  if (!env.invoiceSeller.gstin) missing.push("INVOICE_SELLER_GSTIN (every tax invoice must carry it)");
  if (!env.invoiceSeller.cin) missing.push("INVOICE_SELLER_CIN (Companies Act requires it on every invoice)");

  // GSTIN's first two digits ARE the state code (e.g. 36 → Telangana).
  // If the Railway env has INVOICE_SELLER_STATE_CODE drifting from that,
  // every invoice we stamp mixes a Karnataka state code with a Telangana
  // GSTIN — the buyer's accountant will reject it and their ITC claim
  // silently fails. Refuse to boot instead.
  if (env.invoiceSeller.gstin) {
    const gstinNumericCode = env.invoiceSeller.gstin.slice(0, 2);
    const expectedStateCode = GSTIN_STATE_CODE_TO_LETTER[gstinNumericCode];
    if (!expectedStateCode) {
      missing.push(
        `INVOICE_SELLER_GSTIN starts with "${gstinNumericCode}" which is not a known state numeric code — check the GSTIN`,
      );
    } else if (env.invoiceSeller.stateCode !== expectedStateCode) {
      missing.push(
        `INVOICE_SELLER_STATE_CODE="${env.invoiceSeller.stateCode}" but GSTIN=${env.invoiceSeller.gstin} belongs to state ${expectedStateCode}. Fix the Railway env so the invoice state code matches the GSTIN — a Karnataka state code on a Telangana GSTIN invalidates the invoice.`,
      );
    }
  }

  const encKey = source.FINANCIAL_ENC_KEY?.trim();
  if (!encKey) missing.push("FINANCIAL_ENC_KEY (bank account numbers are encrypted at rest; required for writes)");
  else if (Buffer.from(encKey, "hex").length !== 32) {
    missing.push("FINANCIAL_ENC_KEY must be 32 bytes hex-encoded (64 hex chars); generate with `openssl rand -hex 32`");
  }

  // Simulated-payment mode lets the ORDER's own customer mark it paid for
  // free. In prod this is never deliberate; refuse the boot rather than
  // let one Railway typo = free-orders day.
  if (env.paymentsMode === "simulated") {
    missing.push("PAYMENTS_MODE must be \"razorpay\" in production (simulated lets customers mark their own orders paid)");
  }

  if (missing.length) {
    throw new Error(
      `Production boot refused — the following env vars are missing or malformed:\n  * ${missing.join("\n  * ")}\n` +
        `This is a safety gate added 14 Nov 2026 pre-launch — a missing GSTIN would silently issue invalid tax invoices, ` +
        `and a missing FINANCIAL_ENC_KEY would blow up the first bank-account save with a stack trace. ` +
        `Fix the Railway variables and redeploy.`,
    );
  }
}

/** Reads process.env once at boot. Call this exactly once per process. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const env: AppEnv = {
    nodeEnv: nodeEnvOf(source.NODE_ENV),
    port: Number(source.PORT ?? 8080),
    redisUrl: optional(source.REDIS_URL),
    firebaseProjectId: required("FIREBASE_PROJECT_ID", source.FIREBASE_PROJECT_ID),
    razorpayKeyId: optional(source.RAZORPAY_KEY_ID),
    razorpayKeySecret: optional(source.RAZORPAY_KEY_SECRET),
    razorpayWebhookSecret: optional(source.RAZORPAY_WEBHOOK_SECRET),
    razorpayxKeyId: optional(source.RAZORPAYX_KEY_ID),
    razorpayxKeySecret: optional(source.RAZORPAYX_KEY_SECRET),
    razorpayxAccountNumber: optional(source.RAZORPAYX_ACCOUNT_NUMBER),
    razorpayxWebhookSecret: optional(source.RAZORPAYX_WEBHOOK_SECRET),
    cashfreeEnv: source.CASHFREE_ENV?.toLowerCase() === "production" ? "production" : "sandbox",
    cashfreeVerificationAppId: optional(source.CASHFREE_VERIFICATION_APP_ID),
    cashfreeVerificationSecretKey: optional(source.CASHFREE_VERIFICATION_SECRET_KEY),
    cashfreeVerificationPublicKey: publicKeyOf(source.CASHFREE_VERIFICATION_PUBLIC_KEY),
    sentryDsn: optional(source.SENTRY_DSN),
    gcpProjectId: required("GCP_PROJECT_ID", source.GCP_PROJECT_ID),
    corsOrigins: (source.CORS_ORIGINS ?? "http://localhost:3000").split(",").map((o) => o.trim()).filter(Boolean),
    paymentsMode: paymentsModeOf(source.PAYMENTS_MODE, nodeEnvOf(source.NODE_ENV)),
    publicApiUrl:
      optional(source.PUBLIC_API_URL) ??
      (source.RAILWAY_PUBLIC_DOMAIN ? `https://${source.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${Number(source.PORT ?? 8080)}`),
    publicSiteUrl: (optional(source.PUBLIC_SITE_URL) ?? (source.CORS_ORIGINS ?? "http://localhost:3000").split(",")[0]!.trim()).replace(/\/$/, ""),
    s3:
      source.S3_BUCKET && source.S3_ACCESS_KEY_ID && source.S3_SECRET_ACCESS_KEY && source.S3_ENDPOINT
        ? {
            bucket: source.S3_BUCKET,
            accessKeyId: source.S3_ACCESS_KEY_ID,
            secretAccessKey: source.S3_SECRET_ACCESS_KEY,
            endpoint: source.S3_ENDPOINT,
            region: source.S3_REGION || "auto",
          }
        : null,
    // The MOU's company signatory block (name, designation, signature, date)
    // used to stay blank when these envs weren't set, which left the artist
    // staring at four empty lines above "FOR GALLERYZONE PRIVATE LIMITED".
    // Owner directive (31 Oct 2026): fall back to a generic authorised
    // signatory so the block always renders; prod sets the envs with the
    // actual registered signatory.
    mouSignatory: {
      name: optional(source.MOU_SIGNATORY_NAME?.trim()) ?? "GalleryZone Private Limited",
      designation: optional(source.MOU_SIGNATORY_DESIGNATION?.trim()) ?? "Director & COO",
    },
    // INVOICE_SELLER_* fallbacks mirror the ACTUAL registered address on the
    // GSTIN that prod uses (36AANCG3346D1ZN = Telangana). A placeholder
    // Bengaluru/Karnataka default used to live here, and if a Railway env
    // was missed the invoice would ship with a Karnataka state code +
    // Telangana GSTIN — a GST-illegal combination that makes the invoice
    // unusable for the buyer's ITC claim. Dev fallback matches prod so a
    // misconfig blows up on `check:types` (via the GSTIN-state-code assert
    // in checkProdReadiness, below) instead of silently stamping bad PDFs.
    invoiceSeller: {
      legalName: source.INVOICE_SELLER_LEGAL_NAME?.trim() || "GalleryZone Private Limited",
      addressLine1: source.INVOICE_SELLER_ADDRESS_LINE1?.trim() || "H.No 5-117, Ashu Nivas",
      addressLine2: optional(source.INVOICE_SELLER_ADDRESS_LINE2?.trim()) ?? "Annaram, Gummadidala, Sangareddy",
      city: source.INVOICE_SELLER_CITY?.trim() || "Hyderabad",
      state: source.INVOICE_SELLER_STATE?.trim() || "Telangana",
      pincode: source.INVOICE_SELLER_PINCODE?.trim() || "502313",
      gstin: optional(source.INVOICE_SELLER_GSTIN?.trim()),
      stateCode: source.INVOICE_SELLER_STATE_CODE?.trim().toUpperCase() || "TS",
      cin: optional(source.INVOICE_SELLER_CIN?.trim()),
      supportEmail: source.INVOICE_SELLER_SUPPORT_EMAIL?.trim() || "support@galleryzone.in",
    },
    whatsapp:
      source.WHATSAPP_ACCESS_TOKEN &&
      source.WHATSAPP_PHONE_NUMBER_ID &&
      source.WHATSAPP_BUSINESS_ACCOUNT_ID &&
      source.WHATSAPP_OTP_TEMPLATE_NAME
        ? {
            accessToken: source.WHATSAPP_ACCESS_TOKEN.trim(),
            phoneNumberId: source.WHATSAPP_PHONE_NUMBER_ID.trim(),
            businessAccountId: source.WHATSAPP_BUSINESS_ACCOUNT_ID.trim(),
            otpTemplateName: source.WHATSAPP_OTP_TEMPLATE_NAME.trim(),
            updatesEnabled: source.WHATSAPP_UPDATES?.trim() === "true",
            webhookVerifyToken: optional(source.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()),
            appSecret: optional(source.WHATSAPP_APP_SECRET?.trim()),
          }
        : null,
    // See the ewayBill block in AppEnv for why every field is required
    // — null disables the whole service and shipments go without an
    // e-way bill, matching pre-launch behaviour.
    ewayBill: (() => {
      if (source.EWAYBILL_PROVIDER?.trim() !== "masters_india") return null;
      const required6 = [
        source.EWAYBILL_API_BASE_URL,
        source.EWAYBILL_CLIENT_ID,
        source.EWAYBILL_CLIENT_SECRET,
        source.EWAYBILL_GSTIN,
        source.EWAYBILL_GSTIN_USERNAME,
        source.EWAYBILL_GSTIN_PASSWORD,
      ];
      if (required6.some((v) => !v?.trim())) return null;
      const mode = source.EWAYBILL_MODE?.trim();
      if (mode !== "sandbox" && mode !== "production") {
        throw new Error(
          `EWAYBILL_MODE=${JSON.stringify(source.EWAYBILL_MODE)} is not a valid mode. Set to "sandbox" or "production". Refused rather than defaulted — a copy-paste typo cannot be allowed to silently send sandbox traffic in prod or vice versa.`,
        );
      }
      return {
        provider: "masters_india" as const,
        mode,
        baseUrl: source.EWAYBILL_API_BASE_URL!.trim().replace(/\/$/, ""),
        clientId: source.EWAYBILL_CLIENT_ID!.trim(),
        clientSecret: source.EWAYBILL_CLIENT_SECRET!.trim(),
        gstin: source.EWAYBILL_GSTIN!.trim().toUpperCase(),
        gstinUsername: source.EWAYBILL_GSTIN_USERNAME!.trim(),
        gstinPassword: source.EWAYBILL_GSTIN_PASSWORD!,
        accountEmail:
          source.EWAYBILL_ACCOUNT_EMAIL?.trim() ||
          source.INVOICE_SELLER_SUPPORT_EMAIL?.trim() ||
          "support@galleryzone.in",
      };
    })(),
    adminSeed:
      source.ADMIN_SEED_EMAIL && source.ADMIN_SEED_PASSWORD
        ? {
            email: source.ADMIN_SEED_EMAIL.trim().toLowerCase(),
            password: source.ADMIN_SEED_PASSWORD, // never trim; a leading/trailing space is still part of the password
          }
        : null,
  };
  assertProductionReady(env, source);
  return env;
}
