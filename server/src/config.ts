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
export const MCP_RATE_MAX = 60;
export const MCP_RATE_WINDOW_MS = 5 * 60 * 1000;
export const SODA_PAGE_SIZE = 5_000;
export const SODA_DELAY_MS = 1_000;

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
  return Boolean(env.RESEND_API_KEY && env.ALERTS_FROM);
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
