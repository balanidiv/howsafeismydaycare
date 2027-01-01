export const SITE_NAME = "Safe Daycares";

export const DAYCARE_TYPES = [
  "Licensed Center",
  "Licensed Child-Care Home",
  "Registered Child-Care Home",
  "Listed Family Home",
] as const;

export const SODA_BASE = "https://data.texas.gov/resource";
export const DATASETS = {
  operations: "bc5r-88dy",
  activities: "m5q4-3y3d",
  nonCompliance: "tqgd-mf4x",
} as const;

export const HHSC_SEARCH = "https://childcare.hhs.texas.gov/Public/childcaresearch/";
export const HHSC_RECORD = "https://childcare.hhs.texas.gov/Public/InspectionAndComplianceHistory";

export const SITEMAP_CHUNK = 45_000;
export const EMAIL_DAILY_CAP = 100;
export const ALERT_TAG = { name: "application", value: "safe-daycares" };
export const SUPPORT_EMAIL = "support@safedaycares.com";
export const MCP_RATE_MAX = 60;
export const MCP_RATE_WINDOW_MS = 5 * 60 * 1000;
export const SODA_PAGE_SIZE = 5_000;
export const SODA_DELAY_MS = 1_000;
export const SODA_TIMEOUT_MS = 60_000;
export const SODA_RETRIES = 3;
export const UPSERT_CHUNK = 200;
export const LOOKUP_CHUNK = 1_000;
export const LAST_SEEN_CHUNK = 500;
export const CRON_SCHEDULE = "*/15 * * * *";
export const MARK_REMOVED_MIN_RATIO = 0.8;
export const REFRESH_LOCK = 592817404;

export function emailDailyCap(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.EMAIL_DAILY_CAP?.trim();
  if (!raw) return EMAIL_DAILY_CAP;
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error("EMAIL_DAILY_CAP must be a nonnegative integer");
  }
  return Number(raw);
}

export function publicBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function port(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.PORT || 3000);
}

export function sodaDelayMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SODA_DELAY_MS);
  return Number.isFinite(n) && n >= 0 ? n : SODA_DELAY_MS;
}

export function alertsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY && env.ALERTS_FROM && env.TOKEN_SECRET);
}

export function assertAlertSecrets(env: NodeJS.ProcessEnv = process.env): void {
  if (env.RESEND_API_KEY && env.ALERTS_FROM && !env.TOKEN_SECRET) {
    throw new Error("TOKEN_SECRET is required when RESEND_API_KEY and ALERTS_FROM are set");
  }
}

export function hhscRecordUrl(operationId: string): string {
  return `${HHSC_RECORD}?operationId=${encodeURIComponent(operationId)}`;
}

export function sodaDatasetUrl(dataset: string): string {
  return `${SODA_BASE}/${dataset}.json`;
}

export function daycareTypeWhere(): string {
  const list = DAYCARE_TYPES.map((t) => `'${t.replace(/'/g, "''")}'`).join(",");
  return `operation_type in (${list})`;
}

export function smsConfigured(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.ENABLE_SMS === "true" &&
      alertsConfigured(env) &&
      env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_AUTH_TOKEN &&
      env.TWILIO_VERIFY_SERVICE_SID &&
      env.TWILIO_MESSAGING_SERVICE_SID,
  );
}

export function hostedBilling(env: NodeJS.ProcessEnv): boolean {
  const link = env.STRIPE_PAYMENT_LINK_URL || "";
  const portal = env.STRIPE_PORTAL_URL || "";
  const test = link.startsWith("https://buy.stripe.com/test_");
  return (
    /^plink_[a-zA-Z0-9]+$/.test(env.STRIPE_PAYMENT_LINK_ID || "") &&
    /^https:\/\/buy\.stripe\.com\/(?:test_)?[a-zA-Z0-9]+$/.test(link) &&
    /^https:\/\/billing\.stripe\.com\/p\/login\/(?:test_)?[a-zA-Z0-9]+$/.test(portal) &&
    portal.startsWith("https://billing.stripe.com/p/login/test_") === test &&
    (!test || env.RAILWAY_ENVIRONMENT !== "production")
  );
}

export function billingConfigured(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    alertsConfigured(env) && (hostedBilling(env) || env.STRIPE_SECRET_KEY) &&
    env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_ID,
  );
}

// The same watchlist is available to every verified parent, regardless of billing history.
export const FOLLOW_LIMIT = 5;
export const CONSENT_VERSION = "v2";
export const SMS_CONSENT =
  `I agree to receive recurring automated updates from ${SITE_NAME} at this number when new violations appear. Frequency varies. Message and data rates may apply. Reply STOP to stop or HELP for help. Consent is optional and is not required to purchase.`;

// Derive the issuer only from the configured public key. Never fetch keys from a token URL.
export function clerkFrontend(env: NodeJS.ProcessEnv): string | undefined {
  const match = env.CLERK_PUBLISHABLE_KEY?.match(/^pk_(live|test)_([A-Za-z0-9_=-]+)$/);
  if (!match || !env.PUBLIC_BASE_URL) return;
  const value = Buffer.from(match[2], "base64url").toString("utf8");
  if (!value.endsWith("$")) return;
  const domain = value.slice(0, -1);
  if (!/^[a-z0-9.-]+$/.test(domain)) return;
  if (match[1] === "live") {
    if (!URL.canParse(env.PUBLIC_BASE_URL)) return;
    const base = new URL(env.PUBLIC_BASE_URL);
    if (!base || base.protocol !== "https:" || domain !== "clerk." + base.hostname) return;
  } else if (env.RAILWAY_ENVIRONMENT === "production" || !domain.endsWith(".clerk.accounts.dev")) {
    return;
  }
  return "https://" + domain;
}

export function hostedAccounts(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    !env.CLERK_SECRET_KEY && clerkFrontend(env) && env.CLERK_WEBHOOK_SIGNING_SECRET &&
    /^ins_[A-Za-z0-9]+$/.test(env.CLERK_INSTANCE_ID || ""),
  );
}

export function accountsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  if (
    !alertsConfigured(env) ||
    !env.CLERK_PUBLISHABLE_KEY ||
    !(env.CLERK_SECRET_KEY || hostedAccounts(env)) ||
    !env.CLERK_SIGN_IN_URL ||
    !env.PUBLIC_BASE_URL
  )
    return false;
  if (!URL.canParse(env.CLERK_SIGN_IN_URL) || !URL.canParse(env.PUBLIC_BASE_URL)) return false;
  const portal = new URL(env.CLERK_SIGN_IN_URL);
  const base = new URL(env.PUBLIC_BASE_URL);
  return (
    portal.protocol === "https:" && !portal.username && !portal.password &&
    (base.protocol === "https:" || ["localhost", "127.0.0.1"].includes(base.hostname))
  );
}
