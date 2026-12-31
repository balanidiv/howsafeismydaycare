import { z } from "zod";
import { readFile } from "node:fs/promises";
import type pg from "pg";
import { closePool, getPool } from "./db.js";

// An offline, approved export per location. No raw comment text or usernames.
const base = z.object({
  sourceId: z.string().trim().min(1).max(200),
  contributorKey: z.string().trim().min(1).max(128),
  published: z
    .string()
    .datetime()
    .refine((d) => Date.parse(d) <= Date.now()),
  url: z.string().url().startsWith("https://"),
});
const item = z.discriminatedUnion("kind", [
  base.extend({ kind: z.literal("review"), stars: z.number().int().min(1).max(5) }).strict(),
  base.extend({ kind: z.literal("reddit"), sentiment: z.enum(["positive", "mixed", "negative"]) }).strict(),
]);
export type Evidence = z.infer<typeof item>;
export const submission = z
  .object({
    operationId: z.string().min(1),
    operationNumber: z.string().min(1),
    locationChecked: z.literal(true),
    reuseApproved: z.literal(true),
    items: z.array(item).max(5000),
  })
  .strict()
  .refine(({ items }) => {
    const seen = new Set<string>();
    for (const e of items) {
      if (!URL.canParse(e.url)) return false;
      const url = new URL(e.url);
      if (url.username || url.password) return false;
      if (
        e.kind === "reddit" &&
        (!/^(www\.)?reddit\.com$/.test(url.hostname) ||
          !/^\/r\/[^/]+\/comments\/\w+\/[^/]+\/\w+\/?$/.test(url.pathname))
      )
        return false;
      for (const key of [
        "id:" + e.kind + e.sourceId,
        "user:" + e.kind + e.contributorKey,
        "url:" + url.hostname + url.pathname.replace(/\/$/, ""),
      ]) {
        if (seen.has(key)) return false;
        seen.add(key);
      }
    }
    return true;
  }, "Use distinct, location-matched sources and one item per contributor per channel");
export async function replaceEvidence(db: pg.Pool, input: unknown) {
  const data = submission.parse(input);
  // Allow archived records to have their community evidence withdrawn.
  const result = await db.query(
    `UPDATE facilities SET community=$1::jsonb
    WHERE state='TX' AND operation_id=$2 AND operation_number=$3 AND (NOT removed_from_source OR $1::jsonb = '[]'::jsonb)`,
    [JSON.stringify(data.items), data.operationId, data.operationNumber],
  );
  if (result.rowCount !== 1) throw Error("Texas operation mismatch");
}
if (/\/community\.js$/.test(process.argv[1] || "")) {
  try {
    await replaceEvidence(getPool(), JSON.parse(await readFile(process.argv[2], "utf8")));
  } finally {
    await closePool();
  }
}
