import type pg from "pg";
import { getFacilityByNumber } from "./queries.js";
import { FOLLOW_LIMIT } from "./config.js";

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

export type FollowResult = "added" | "already" | "full" | "unavailable";

export async function removeFollow(c: pg.PoolClient, id: string, number: string) {
  await c.query("SELECT id FROM subscribers WHERE id=$1 FOR UPDATE", [id]);
  const removed = await c.query("DELETE FROM subscriptions WHERE subscriber_id=$1 AND operation_number=$2", [id, number]);
  if (!removed.rowCount) return;
  // A new list starts with violations only, even after removing the last follow by hand.
  await c.query(
    `UPDATE subscribers SET status_alerts_since=NULL, pending_email_ids=NULL,
       pending_email_started_at=NULL, pending_email_attempts=0,
       unsubscribe_token_hash=NULL, unsubscribe_version=unsubscribe_version+1
     WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE subscriber_id=$1)`,
    [id],
  );
}

export async function setStatusAlerts(c: pg.PoolClient, id: string, enabled: boolean) {
  await c.query("SELECT id FROM subscribers WHERE id=$1 FOR UPDATE", [id]);
  const result = await c.query(
    `UPDATE subscribers SET status_alerts_since=CASE WHEN $2::boolean THEN
       COALESCE(status_alerts_since, (SELECT COALESCE(max(id),0) FROM diff_events)) END
     WHERE id=$1 AND (NOT $2 OR (unsubscribed_at IS NULL AND delivery IN ('email','both')
       AND NOT email_blocked(email) AND
       EXISTS (SELECT 1 FROM subscriptions WHERE subscriber_id=$1)))`,
    [id, enabled],
  );
  return result.rowCount === 1;
}

// All changes to a watchlist lock its owner first, including simultaneous follow requests.
export async function follow(c: pg.PoolClient, id: string, number: string): Promise<FollowResult> {
  const owner = await c.query("SELECT id FROM subscribers WHERE id=$1 FOR UPDATE", [
    id,
  ]);
  const facility = await getFacilityByNumber(c, number);
  if (!owner.rowCount || !facility || facility.removed_from_source) return "unavailable";
  const list = await c.query("SELECT operation_number FROM subscriptions WHERE subscriber_id=$1", [id]);
  if (list.rows.some((row) => row.operation_number === number)) return "already";
  if (list.rows.length >= FOLLOW_LIMIT) return "full";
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
