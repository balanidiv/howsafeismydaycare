import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { alertsConfigured } from "./config.js";

export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export function stableHash(value: unknown): string {
  return createHash("sha256").update(canonicalize(value)).digest("hex");
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function newToken(): string {
  return randomBytes(32).toString("hex");
}

export function tokenSecret(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TOKEN_SECRET) return env.TOKEN_SECRET;
  if (alertsConfigured(env)) {
    throw new Error("TOKEN_SECRET is required when alerts are configured");
  }
  throw new Error("TOKEN_SECRET is required");
}

export function unsubscribeToken(subscriberId: number | string, secret: string, version = 0): string {
  const scope = version === 0 ? `unsub:${subscriberId}` : `unsub:${subscriberId}:${version}`;
  return createHmac("sha256", secret).update(scope).digest("hex");
}

export function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function facilityBusinessFields(row: Record<string, unknown>): Record<string, string> {
  const pick = [
    "operation_id",
    "operation_number",
    "operation_name",
    "operation_type",
    "operation_status",
    "temporarily_closed",
    "address_line",
    "location_address",
    "city",
    "zipcode",
    "county",
    "total_capacity",
    "licensed_to_serve_ages",
    "hours_of_operation",
    "days_of_operation",
    "type_of_issuance",
    "issuance_date",
    "adverse_action",
    "corrective_action",
    "phone_number",
  ];
  const out: Record<string, string> = {};
  for (const k of pick) out[k] = String(row[k] ?? "");
  return out;
}

export function inspectionBusinessFields(row: Record<string, unknown>): Record<string, string> {
  return {
    activity_id: String(row.activity_id ?? ""),
    operation_id: String(row.operation_id ?? ""),
    activity_date: String(row.activity_date ?? ""),
    activity_type: String(row.activity_type ?? ""),
    violation_found: String(row.violation_found ?? ""),
  };
}

export function violationBusinessFields(row: Record<string, unknown>): Record<string, string> {
  return {
    non_compliance_id: String(row.non_compliance_id ?? ""),
    activity_id: String(row.activity_id ?? ""),
    operation_id: String(row.operation_id ?? ""),
    standard_risk_level: String(row.standard_risk_level ?? ""),
    standard_number_description: String(row.standard_number_description ?? ""),
    narrative: String(row.narrative ?? ""),
    corrected_at_inspection: String(row.corrected_at_inspection ?? ""),
    corrected_date: String(row.corrected_date ?? ""),
    date_correction_verified: String(row.date_correction_verified ?? ""),
  };
}

export function licenseStatusKey(row: Record<string, unknown>): string {
  return `${String(row.operation_status ?? "")}|${String(row.temporarily_closed ?? "")}`;
}

export function isUncorrectedRow(row: Record<string, unknown>): boolean {
  return !(row.corrected_date || row.date_correction_verified);
}
