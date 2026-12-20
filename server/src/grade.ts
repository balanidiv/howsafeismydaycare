import { createRequire } from "node:module";
import { gradeJsPath } from "./paths.js";

export type Grade = {
  letter: string;
  score: number | null;
  cls: string;
  label: string;
  safety: number;
  inspect: number;
  capped: boolean;
  patternCapped: boolean;
  uncorrectedHigh: boolean;
};

type GradeApi = {
  gradeOf: (op: unknown, defs?: unknown[], acts?: unknown[]) => Grade;
  gradeDriver: (g: Grade, defs?: unknown[], acts?: unknown[]) => string;
  isScarDriver: (text: string) => boolean;
  parentRiskWord: (level: unknown) => string;
  isUncorrected: (d: unknown) => boolean;
  findingSnippet: (d: unknown) => string;
};

const require = createRequire(import.meta.url);
const api = require(gradeJsPath()) as GradeApi;

export const gradeOf = api.gradeOf;
export const gradeDriver = api.gradeDriver;
export const isScarDriver = api.isScarDriver;
export const parentRiskWord = api.parentRiskWord;
export const isUncorrected = api.isUncorrected;
export const findingSnippet = api.findingSnippet;

export function rawList(rows: Array<{ raw?: unknown } | Record<string, unknown>>): unknown[] {
  return rows.map((r) => {
    if (r && typeof r === "object" && "raw" in r && (r as { raw?: unknown }).raw) {
      return (r as { raw: unknown }).raw;
    }
    return r;
  });
}

export function gradeFacility(
  facility: { raw?: unknown } | Record<string, unknown>,
  inspections: Array<{ raw?: unknown } | Record<string, unknown>>,
  violations: Array<{ raw?: unknown } | Record<string, unknown>>
): { grade: Grade; driver: string } {
  const op = facility && typeof facility === "object" && "raw" in facility && facility.raw
    ? facility.raw
    : facility;
  const defs = rawList(violations);
  const acts = rawList(inspections);
  const grade = gradeOf(op, defs, acts);
  const driver = gradeDriver(grade, defs, acts);
  return { grade, driver };
}
