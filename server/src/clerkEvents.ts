import type { UserJSON } from "@clerk/backend";
import { verifyWebhook, type WebhookEvent } from "@clerk/backend/webhooks";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Request as ExpressRequest } from "express";
import type pg from "pg";
import { clerkFrontend, publicBaseUrl } from "./config.js";
import { hasVerifiedGoogle, type AuthProvider } from "./clerk.js";
import { transaction } from "./follows.js";

export async function signedClerkEvent(req: ExpressRequest, env: NodeJS.ProcessEnv) {
  if (!Buffer.isBuffer(req.body)) throw new Error("Expected raw webhook body");
  const event = await verifyWebhook(
    new Request(publicBaseUrl(env) + "/hooks/clerk", {
      method: "POST",
      headers: {
        "svix-id": req.get("svix-id") || "",
        "svix-timestamp": req.get("svix-timestamp") || "",
        "svix-signature": req.get("svix-signature") || "",
      },
      body: req.body.toString("utf8"),
    }),
    { signingSecret: env.CLERK_WEBHOOK_SIGNING_SECRET },
  );
  if (!event.instance_id || event.instance_id !== env.CLERK_INSTANCE_ID) {
    throw new Error("Wrong Clerk instance");
  }
  return event;
}

function verifiedEmail(user: UserJSON) {
  if (user.banned || user.locked || user.deprovisioned) return null;
  const primary = user.email_addresses.find((item) => item.id === user.primary_email_address_id);
  if (primary?.verification?.status !== "verified") return null;
  const email = primary.email_address.trim().toLowerCase();
  const google = hasVerifiedGoogle(
    user.external_accounts.map(({ provider, verification, email_address }) => ({
      provider, verification, emailAddress: email_address || "",
    })),
    email,
  );
  return google && email ? email : null;
}

// Replayed deliveries cannot revive a deleted user or a revoked session.
// A user may return from OAuth before the first signed webhook has arrived.
export async function applyClerkEvent(db: pg.Pool, event: WebhookEvent) {
  const instance = event.instance_id;
  await transaction(db, async (c) => {
    async function record(id: string, user?: UserJSON) {
      await c.query(
        `INSERT INTO clerk_identities (instance_id,user_id,verified_email,changed_at,deleted)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (instance_id,user_id) DO UPDATE SET
           verified_email=EXCLUDED.verified_email, changed_at=EXCLUDED.changed_at, deleted=EXCLUDED.deleted
         WHERE NOT clerk_identities.deleted AND (
           EXCLUDED.deleted OR EXCLUDED.changed_at>clerk_identities.changed_at
           OR (EXCLUDED.changed_at=clerk_identities.changed_at AND EXCLUDED.verified_email IS NULL)
         )`,
        [instance, id, user ? verifiedEmail(user) : null, user?.updated_at ?? event.timestamp, !user],
      );
    }
    switch (event.type) {
      case "user.created":
      case "user.updated":
        return record(event.data.id, event.data);
      case "user.deleted":
        if (!event.data.id) throw new Error("Missing deleted user ID");
        return record(event.data.id);
      case "user.merged":
        await record(event.data.deleted_user.id);
        return record(event.data.user.id, event.data.user);
      case "session.created":
      case "session.revoked":
      case "session.ended":
      case "session.removed": {
        const s = event.data;
        const active = event.type === "session.created" && s.status === "active" && !s.actor;
        if (active && s.user?.id === s.user_id) await record(s.user_id, s.user);
        await c.query(
          `INSERT INTO clerk_sessions (instance_id,session_id,user_id,active,expires_at)
           VALUES ($1,$2,$3,$4,to_timestamp($5))
           ON CONFLICT (instance_id,session_id) DO UPDATE
           SET active=clerk_sessions.active AND EXCLUDED.active
           WHERE clerk_sessions.user_id=EXCLUDED.user_id`,
          [instance, s.id, s.user_id, active, s.expire_at / 1000],
        );
        await c.query("DELETE FROM clerk_sessions WHERE expires_at < now() - interval '7 days'");
      }
    }
  });
}

// Clerk's short-lived cookie proves the browser owns the session. Signed events
// separately establish its active status and the verified Google address.
export function hostedClerkProvider(
  env: NodeJS.ProcessEnv,
  db: () => pg.Pool,
  getKey?: JWTVerifyGetKey,
): AuthProvider {
  const issuer = clerkFrontend(env)!;
  const keys = getKey ?? createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"), {
    timeoutDuration: 4500,
  });
  const parties = new Set([new URL(publicBaseUrl(env)).origin, new URL(env.CLERK_SIGN_IN_URL!).origin]);
  async function claims(req: ExpressRequest) {
    const jwt = req.get("cookie")?.match(/(?:^|;\s*)__session=([^;]+)/)?.[1];
    if (!jwt || jwt.length > 8192) return null;
    try {
      const { payload } = await jwtVerify(jwt, keys, {
        issuer,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "nbf", "sub", "sid", "azp"],
        clockTolerance: 5,
      });
      if (
        typeof payload.azp !== "string" || !parties.has(payload.azp) ||
        typeof payload.sid !== "string" || !payload.sid || !payload.sub ||
        (payload.sts && payload.sts !== "active") || payload.act
      ) return null;
      return { userId: payload.sub, sessionId: payload.sid };
    } catch {
      return null;
    }
  }
  return {
    middleware: (_req, _res, next) => next(),
    async identity(req) {
      const session = await claims(req);
      if (!session) return null;
      const { rows } = await db().query(
        `SELECT i.verified_email AS email FROM clerk_sessions s
         JOIN clerk_identities i USING (instance_id,user_id)
         WHERE s.instance_id=$1 AND s.user_id=$2 AND s.session_id=$3 AND s.active
           AND s.expires_at>now() AND NOT i.deleted AND i.verified_email IS NOT NULL`,
        [env.CLERK_INSTANCE_ID, session.userId, session.sessionId],
      );
      return rows[0] ? { userId: session.userId, email: rows[0].email } : null;
    },
    async logout(req) {
      const session = await claims(req);
      if (!session) return;
      await db().query(
        "UPDATE clerk_sessions SET active=false WHERE instance_id=$1 AND user_id=$2 AND session_id=$3",
        [env.CLERK_INSTANCE_ID, session.userId, session.sessionId],
      );
    },
  };
}
