import { z } from "zod";
import { readFile } from "node:fs/promises";
import type pg from "pg";
import { closePool, getPool } from "./db.js";
import { transaction } from "./follows.js";
import { matchesLocation } from "./googleReviewScore.js";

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
const rating = base.extend({ stars: z.number().int().min(1).max(5) }).strict();
// A licensed review export is a single location-bound batch. Do not import
// general Places responses, star averages, reviewer names or review text.
const googleBatch = z
  .object({
    kind: z.literal("google-reviews"),
    profile: z
      .object({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/),
        name: z.string().trim().min(1).max(400),
        address: z.string().trim().min(1).max(500),
      })
      .strict(),
    scoreUseApproved: z.literal(true),
    ratings: z.array(rating).min(1).max(5000),
  })
  .strict();
const item = z.discriminatedUnion("kind", [
  // Old exports can still be stored or withdrawn. They have no Google provenance.
  rating.extend({ kind: z.literal("review") }).strict(),
  googleBatch,
  base.extend({ kind: z.literal("reddit"), sentiment: z.enum(["positive", "mixed", "negative"]) }).strict(),
]);
export type Evidence = z.infer<typeof item>;
export type GoogleReviewBatch = z.infer<typeof googleBatch>;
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
    const google = items.filter((e) => e.kind === "google-reviews");
    if (google.length > 1) return false;
    if (google.length && items.some((e) => e.kind === "review")) return false;
    for (const e of items) {
      if (e.kind === "google-reviews") {
        for (const review of e.ratings) {
          if (!URL.canParse(review.url)) return false;
          const url = new URL(review.url);
          if (url.username || url.password) return false;
          url.hash = "";
          url.searchParams.sort();
          url.pathname = url.pathname.replace(/\/$/, "");
          for (const key of [
            "rating:" + review.sourceId,
            "author:" + review.contributorKey,
            "review:" + url.href,
          ]) {
            if (seen.has(key)) return false;
            seen.add(key);
          }
        }
        continue;
      }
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
  const google = data.items.find((e) => e.kind === "google-reviews");
  await transaction(db, async (client) => {
    if (google) {
      const { rows } = await client.query(
        `SELECT operation_name, location_address, address_line, city, zipcode
         FROM facilities WHERE state='TX' AND operation_id=$1 AND operation_number=$2
         AND NOT removed_from_source FOR UPDATE`,
        [data.operationId, data.operationNumber],
      );
      if (!rows[0] || !matchesLocation(rows[0], google.profile))
        throw Error("Google review location mismatch");
    }
    // Withdrawals must still work after a provider disappears from the state feed.
    const result = await client.query(
      `UPDATE facilities SET community=$1::jsonb
      WHERE state='TX' AND operation_id=$2 AND operation_number=$3
        AND (NOT removed_from_source OR $1::jsonb = '[]'::jsonb)`,
      [JSON.stringify(data.items), data.operationId, data.operationNumber],
    );
    if (result.rowCount !== 1) throw Error("Texas operation mismatch");
  });
}
if (/\/community\.js$/.test(process.argv[1] || "")) {
  try {
    await replaceEvidence(getPool(), JSON.parse(await readFile(process.argv[2], "utf8")));
  } finally {
    await closePool();
  }
}
