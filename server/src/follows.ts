import type pg from "pg";
import { getFacilityByNumber } from "./queries.js";
import { FREE, PLUS } from "./config.js";

export async function transaction<T>(pool: pg.Pool, work: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}

export type FollowResult = "added" | "already" | "upgrade" | "full" | "unavailable";

// All changes to a watchlist lock its owner first, including simultaneous follow requests.
export async function follow(c: pg.PoolClient, id: string, number: string): Promise<FollowResult> {
  const owner = await c.query("SELECT paid_until > now() AS paid FROM subscribers WHERE id=$1 FOR UPDATE", [
    id,
  ]);
  const facility = await getFacilityByNumber(c, number);
  if (!owner.rowCount || !facility || facility.removed_from_source) return "unavailable";
  const list = await c.query("SELECT operation_number FROM subscriptions WHERE subscriber_id=$1", [id]);
  if (list.rows.some((row) => row.operation_number === number)) return "already";
  const paid = owner.rows[0].paid;
  if (list.rows.length >= (paid ? PLUS : FREE)) return paid ? "full" : "upgrade";
  await c.query(
    `INSERT INTO subscriptions (subscriber_id, operation_number, last_event_id, sms_last_event_id)
    SELECT $1, $2, COALESCE(max(id),0), COALESCE(max(id),0) FROM diff_events`,
    [id, number],
  );
  // Only a fresh opt-in invalidates old messages. Adding a second center should not.
  await c.query(
    `UPDATE subscribers SET unsubscribed_at=NULL, unsubscribe_token_hash=NULL,
      unsubscribe_version=unsubscribe_version+1 WHERE id=$1 AND unsubscribed_at IS NOT NULL`,
    [id],
  );
  return "added";
}
