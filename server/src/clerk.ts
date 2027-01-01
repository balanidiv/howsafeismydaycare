import { createClerkClient } from "@clerk/backend";
import { clerkMiddleware, getAuth } from "@clerk/express";
import type { Request, RequestHandler } from "express";
import type pg from "pg";
import { publicBaseUrl } from "./config.js";
import type { Account } from "./alertPages.js";

export type Identity = { userId: string; email: string };
export type AuthProvider = {
  middleware: RequestHandler;
  identity(req: Request): Promise<Identity | null>;
  logout(req: Request): Promise<void>;
};

type GoogleProfile = {
  provider: string;
  emailAddress: string;
  verification: { status: string } | null;
};
export function hasVerifiedGoogle(profiles: GoogleProfile[], email: string) {
  return profiles.some(
    (p) =>
      (p.provider === "oauth_google" || p.provider === "google") &&
      p.verification?.status === "verified" &&
      p.emailAddress.trim().toLowerCase() === email.trim().toLowerCase(),
  );
}

// A signed-out parent still receives alerts. Deleted, disabled or changed
// identities must not deliver to stale email addresses or phone numbers.
export function verifyRecipient(env: NodeJS.ProcessEnv, db?: pg.Pool) {
  const client = env.CLERK_SECRET_KEY ? createClerkClient({ secretKey: env.CLERK_SECRET_KEY }) : null;
  return async (userId: string | null, email: string) => {
    if (!userId) return false;
    if (!client) {
      if (!env.CLERK_INSTANCE_ID || !db) return false;
      const match = await db.query(
        `SELECT 1 FROM clerk_identities WHERE instance_id=$1 AND user_id=$2
         AND verified_email=$3 AND NOT deleted`, [env.CLERK_INSTANCE_ID, userId, email],
      );
      return match.rowCount === 1;
    }
    const user = await client.users.getUser(userId);
    const primary = user.emailAddresses.find((a) => a.id === user.primaryEmailAddressId);
    return (
      !user.banned &&
      !user.locked &&
      primary?.verification?.status === "verified" &&
      primary.emailAddress.trim().toLowerCase() === email &&
      hasVerifiedGoogle(user.externalAccounts, email)
    );
  };
}

export function clerkProvider(env: NodeJS.ProcessEnv): AuthProvider {
  const origin = new URL(publicBaseUrl(env)).origin;
  const client = createClerkClient({
    secretKey: env.CLERK_SECRET_KEY!,
    publishableKey: env.CLERK_PUBLISHABLE_KEY!,
  });
  return {
    middleware: clerkMiddleware({
      clerkClient: client,
      authorizedParties: [origin, new URL(env.CLERK_SIGN_IN_URL!).origin],
    }),
    async identity(req) {
      const { userId, sessionId } = getAuth(req);
      if (!userId || !sessionId) return null;
      const [user, session] = await Promise.all([
        client.users.getUser(userId),
        client.sessions.getSession(sessionId),
      ]);
      if (session.status !== "active" || session.userId !== userId || user.banned || user.locked)
        return null;
      const primary = user.emailAddresses.find((a) => a.id === user.primaryEmailAddressId);
      if (
        !primary ||
        primary.verification?.status !== "verified" ||
        !hasVerifiedGoogle(user.externalAccounts, primary.emailAddress)
      )
        return null;
      return { userId, email: primary.emailAddress.trim().toLowerCase() };
    },
    async logout(req) {
      const { sessionId } = getAuth(req);
      if (sessionId) await client.sessions.revokeSession(sessionId);
    },
  };
}

export async function accountFor(db: pg.Pool, identity: Identity): Promise<Account | undefined> {
  const { userId, email } = identity;
  const fields = `id,email,delivery,phone,stripe_customer_id IS NOT NULL AS customer,
    paid_until>now() AS paid,verify_until>now() AS verifying, paid_until, billing_open, cancelling,
    email_blocked(email) AS "emailBlocked", status_alerts_since IS NOT NULL AS "statusAlerts"`;
  const existing = await db.query<Account>(`SELECT ${fields} FROM subscribers WHERE clerk_user_id=$1`, [
    userId,
  ]);
  if (existing.rowCount && existing.rows[0].email === email) return existing.rows[0];
  // Never grant an existing account to a different Clerk identity.
  try {
    const linked = await db.query<Account>(
      `INSERT INTO subscribers (clerk_user_id,email,confirmed_at)
      VALUES ($1,$2,now()) ON CONFLICT (clerk_user_id) DO UPDATE SET
        email=EXCLUDED.email,
        unsubscribe_version=subscribers.unsubscribe_version + (subscribers.email <> EXCLUDED.email)::int,
        unsubscribe_token_hash=CASE WHEN subscribers.email=EXCLUDED.email THEN subscribers.unsubscribe_token_hash END,
        pending_email_ids=CASE WHEN subscribers.email=EXCLUDED.email THEN subscribers.pending_email_ids END,
        pending_email_attempts=CASE WHEN subscribers.email=EXCLUDED.email THEN subscribers.pending_email_attempts ELSE 0 END,
        pending_email_started_at=CASE WHEN subscribers.email=EXCLUDED.email THEN subscribers.pending_email_started_at END
      RETURNING ${fields}`,
      [userId, email],
    );
    return linked.rows[0];
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return undefined;
    throw err;
  }
}
