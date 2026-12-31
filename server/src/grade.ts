import api from "./legacyGrade.js";
import type { GoogleListing } from "./googleReviewScore.js";
import type { Evidence } from "./community.js";
import { calculate } from "./rubric.js";

export const isScarDriver = api.isScarDriver;
export const parentRiskWord = api.parentRiskWord;
export const isUncorrected = api.isUncorrected;
export const findingSnippet = api.findingSnippet;

type Row = Record<string, unknown>;
function unpack(r: Row): Row {
  return r.raw && typeof r.raw === "object" ? { ...r, ...r.raw } : r;
}

export function gradeFacility(
  facility: Row,
  inspections: Row[],
  violations: Row[],
  now = Date.now(),
  googleListing?: GoogleListing,
) {
  const result = calculate(
    inspections.map(unpack),
    violations.map(unpack),
    (facility.community ?? []) as Evidence[],
    now,
    facility,
    googleListing,
  );
  if (facility.removed_from_source) {
    result.driver = "Archived record. " + result.driver;
    result.grade.label = "Historical grade";
  }
  return result;
}
