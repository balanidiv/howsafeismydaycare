import express from "express";
import type pg from "pg";
import {
  FOLLOW_LIMIT,
  accountsConfigured,
  billingConfigured,
  clerkFrontend,
  hostedAccounts,
  hostedBilling,
  publicBaseUrl,
  smsConfigured,
} from "./config.js";
import { asyncHandler } from "./http.js";
import { digestEventLabel, statusEvent } from "./alerts.js";
import { billingLink, reconcile, stripeBilling, type Billing } from "./billing.js";
import {
  beginVerification,
  finishVerification,
  stopTexts,
  twilioDelivery,
  usNumber,
  validSmsHook,
  type Sms,
} from "./sms.js";
import { follow, removeFollow, setStatusAlerts, transaction } from "./follows.js";
import { accountFor, clerkProvider, type AuthProvider } from "./clerk.js";
import { getFacilityByNumber, searchFacilities } from "./queries.js";
import { signInPage, dashboard, signingOutPage } from "./alertPages.js";
import { applyClerkEvent, hostedClerkProvider, signedClerkEvent } from "./clerkEvents.js";
import { claimDirectPurchase, hostedBillingLink, storePlusEvent } from "./hostedBilling.js";
import { plusEvent, verifyStripe } from "./plusEvents.js";
import { fileURLToPath } from "node:url";
import { createRateLimiter } from "./rateLimit.js";
import { renderSimple } from "./pages.js";

export type AlertDeps = { auth?: AuthProvider; sms?: Sms; billing?: Billing };
type Settings = { env: NodeJS.ProcessEnv; db: () => pg.Pool; deps: AlertDeps };

export function registerHooks(app: express.Express, { env, db, deps }: Settings) {
  const raw = express.raw({ type: "application/json", limit: "512kb" });
  if (hostedAccounts(env)) {
    app.post("/hooks/clerk", raw, asyncHandler(async (req, res) => {
      let event;
      try {
        event = await signedClerkEvent(req, env);
      } catch {
        res.sendStatus(400);
        return;
      }
      await applyClerkEvent(db(), event);
      res.sendStatus(200);
    }));
  }
  if (billingConfigured(env) && hostedBilling(env)) {
    app.post("/hooks/stripe", raw, asyncHandler(async (req, res) => {
      let event;
      try {
        event = verifyStripe(req.body, req.get("stripe-signature") || "", env);
      } catch {
        res.sendStatus(400);
        return;
      }
      const fact = plusEvent(event, env);
      if (fact) await storePlusEvent(db(), fact, env);
      res.sendStatus(200);
    }));
  } else if (billingConfigured(env)) {
    const api = deps.billing ?? stripeBilling(env);
    app.post(
      "/hooks/stripe",
      express.raw({ type: "application/json" }),
      asyncHandler(async (req, res) => {
        let customer;
        try {
          customer = api.eventCustomer(req.body, req.get("stripe-signature") || "");
        } catch {
          res.sendStatus(400);
          return;
        }
        if (customer) {
          try {
            await reconcile(db(), api, customer);
          } catch {
            res.sendStatus(503);
            return;
          }
        }
        res.sendStatus(200);
      }),
    );
  }
  if (smsConfigured(env)) {
    app.post(
      "/hooks/twilio",
      express.urlencoded({ extended: false }),
      asyncHandler(async (req, res) => {
        if (!req.body || !validSmsHook(env, req.get("x-twilio-signature") || "", req.body)) {
          res.sendStatus(403);
          return;
        }
        if (req.body.OptOutType === "STOP" && req.body.From) await stopTexts(db(), req.body.From);
        res.type("text/xml").send("<Response/>");
      }),
    );
  }
}

export function registerAlerts(app: express.Express, { env, db, deps }: Settings) {
  const hosted = accountsConfigured(env) && hostedAccounts(env);
  const auth = accountsConfigured(env)
    ? (deps.auth ?? (hosted ? hostedClerkProvider(env, db) : clerkProvider(env))) : null;
  const useLink = billingConfigured(env) && hostedBilling(env);
  async function currentAccount(identity: { userId: string; email: string }) {
    const account = await accountFor(db(), identity);
    if (useLink && account && await claimDirectPurchase(db(), env, account)) {
      return accountFor(db(), identity);
    }
    return account;
  }
  if (auth) {
    // Keep the directory, webhook endpoints and health checks independent of Clerk.
    app.use((req, res, next) => {
      if (req.path === "/alerts" || req.path.startsWith("/alerts/")) return auth.middleware(req, res, next);
      next();
    });
  }
  const actions = createRateLimiter({ max: 12, windowMs: 10 * 60 * 1000 });
  const billing = billingConfigured(env) && !useLink ? (deps.billing ?? stripeBilling(env)) : null;
  const sms = smsConfigured(env) ? (deps.sms ?? twilioDelivery(env)) : null;
  app.use(["/alerts", "/unsubscribe"], (req, res, next) => {
    res
      .set("Cache-Control", "private, no-store")
      .set("Referrer-Policy", req.baseUrl === "/unsubscribe" ? "no-referrer" : "same-origin")
      .set("X-Frame-Options", "DENY")
      .set("X-Robots-Tag", "noindex");
    if (hosted) {
      const clerk = clerkFrontend(env)!;
      res.set("Content-Security-Policy", [
        "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
        `script-src 'self' ${clerk} https://challenges.cloudflare.com https://*.protect.clerk.com`,
        `connect-src 'self' ${clerk} https://*.protect.clerk.com:*`,
        `frame-src ${clerk} https://challenges.cloudflare.com https://*.protect.clerk.com`,
        "img-src 'self' data: https://img.clerk.com", "style-src 'self' 'unsafe-inline'",
        "worker-src 'self' blob:",
      ].join("; "));
    }
    if (
      req.method === "POST" &&
      req.baseUrl !== "/unsubscribe" &&
      req.get("origin") &&
      req.get("origin") !== new URL(publicBaseUrl(env)).origin
    ) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  if (hosted) {
    app.get("/alerts/client.js", (_req, res) => {
      res.type("text/javascript").sendFile(fileURLToPath(new URL("./alerts-client.js", import.meta.url)));
    });
    app.get("/alerts/session", asyncHandler(async (req, res) => {
      const identity = await auth!.identity(req);
      const account = identity && await currentAccount(identity);
      res.json({ signedIn: Boolean(identity), paid: Boolean(account?.paid) });
    }));
  }
  app.get(
    "/alerts",
    asyncHandler(async (req, res) => {
      if (!auth) {
        res.send(renderSimple("Daycare alerts", "Alerts are coming soon."));
        return;
      }
      if (req.query.session_id !== undefined) {
        // Never authorize a transaction from the return URL. Strip the Checkout
        // identifier before loading scripts or navigating anywhere else.
        res.redirect(303, "/alerts");
        return;
      }
      const notice = String(req.query.notice || "");
      const q = String(req.query.q || "").trim().slice(0, 150);
      const identity = await auth.identity(req);
      if (!identity) {
        const daycare = hosted && /^\d+(?:-\s*\d+)?$/.test(q) ? await getFacilityByNumber(db(), q) : null;
        res.send(signInPage(env, q, daycare?.removed_from_source ? null : daycare));
        return;
      }
      const account = await currentAccount(identity);
      if (!account) {
        res
          .status(409)
          .send(
            renderSimple(
              "Account already exists",
              "This email is linked to another account. Contact support before continuing.",
            ),
          );
        return;
      }
      const page = /^[1-9]\d{0,5}$/.test(String(req.query.page)) ? Number(req.query.page) : 1;
      const saved = (
        await db().query(
          `SELECT s.operation_number,f.operation_name,f.city,f.operation_type,f.zipcode,f.address_line,f.location_address
      FROM subscriptions s LEFT JOIN facilities f ON f.operation_number=s.operation_number
      WHERE subscriber_id=$1 ORDER BY s.id`,
          [account.id],
        )
      ).rows;
      const results = q
        ? await searchFacilities(db(), { query: q, offset: (page - 1) * 10, limit: 11 })
        : [];
      const recent = await db().query(
        `SELECT e.operation_number,e.event_type,e.payload,e.created_at,f.operation_name
      FROM (SELECT * FROM subscriptions WHERE subscriber_id=$1 ORDER BY id LIMIT $2) s
      JOIN subscribers owner ON owner.id=s.subscriber_id
      JOIN diff_events e ON e.operation_number=s.operation_number AND e.created_at>=s.created_at
      LEFT JOIN facilities f ON f.operation_number=e.operation_number
      WHERE e.alertable AND (e.event_type='new_violation' OR (e.id>owner.status_alerts_since AND ${statusEvent}))
      ORDER BY e.id DESC LIMIT 80`,
        [account.id, FOLLOW_LIMIT],
      );
      const updates = recent.rows.map((r) => ({
        name: r.operation_name || r.operation_number,
        number: r.operation_number,
        label: digestEventLabel(r.event_type, r.payload),
        date: r.created_at.toLocaleDateString("en-US"),
      }));
      res.send(dashboard({ env, account, saved, results, q, page, notice, updates }));
    }),
  );

  app.post(
    "/alerts/:action",
    asyncHandler(async (req, res) => {
      if (!auth) {
        res.sendStatus(404);
        return;
      }
      if (req.get("origin") !== new URL(publicBaseUrl(env)).origin) {
        res.sendStatus(403);
        return;
      }
      const { action } = req.params;
      if (!sms && ["phone", "verify", "both", "texts"].includes(action)) {
        res.sendStatus(404);
        return;
      }
      // A form in an old tab must never open checkout, even with Stripe configured.
      if (action === "upgrade") {
        res.redirect(303, "/alerts");
        return;
      }
      if (action === "logout") {
        await auth.logout(req);
        if (hosted) {
          res.clearCookie("__session", { path: "/", secure: true, domain: new URL(publicBaseUrl(env)).hostname });
          res.send(signingOutPage(env));
        } else res.redirect(303, "/");
        return;
      }
      if (
        !["add", "remove", "status", "phone", "verify", "email", "both", "texts", "billing"].includes(
          action,
        )
      ) {
        res.sendStatus(404);
        return;
      }
      const identity = await auth.identity(req);
      if (!identity) {
        // Keep the selection if a session expired. Never replay the mutation.
        const selection = action === "add" && typeof req.body?.number === "string" ? req.body.number.slice(0, 150) : "";
        res.redirect(303, selection ? "/alerts?" + new URLSearchParams({ q: selection }) : "/alerts");
        return;
      }
      const account = await currentAccount(identity);
      if (!account) {
        res.sendStatus(409);
        return;
      }
      const { id } = account;
      const back = (notice: string, keepSearch = false) => {
        const params = new URLSearchParams({ notice });
        if (keepSearch && req.body.q) {
          params.set("q", String(req.body.q).slice(0, 150));
          params.set("page", String(req.body.page || "1"));
        }
        res.redirect(303, "/alerts?" + params);
      };
      if (action === "add" || action === "remove") {
        const number = String(req.body.number || "");
        const outcome = await transaction(db(), async (c) => {
          if (action === "add") return follow(c, id, number);
          await removeFollow(c, id, number);
          return "removed";
        });
        back(outcome, true);
        return;
      }
      if (action === "status") {
        if (req.body?.enabled !== "1" && req.body?.enabled !== "0") {
          res.sendStatus(400);
          return;
        }
        const enabled = req.body.enabled === "1";
        const saved = await transaction(db(), (c) => setStatusAlerts(c, id, enabled));
        back(saved ? (enabled ? "statusOn" : "statusOff") : "failed", true);
        return;
      }
      if ((action === "both" || action === "texts") && sms) {
        const result = await db().query(
          `UPDATE subscribers SET delivery=$2
          WHERE id=$1 AND delivery IN ('sms','both') AND sms_stopped_at IS NULL`,
          [id, action === "both" ? "both" : "sms"],
        );
        back(result.rowCount ? (action === "both" ? "both" : "sms") : "consent");
        return;
      }
      if (action === "email") {
        await db().query(
          `UPDATE subscribers SET delivery='email', pending_phone=NULL,
        verification_sid=NULL,verify_until=NULL WHERE id=$1`,
          [id],
        );
        back("email");
        return;
      }
      if (!actions.check(id).ok) {
        back("limited");
        return;
      }
      try {
        if (action === "phone" && sms) {
          const phone = usNumber(String(req.body.phone || ""));
          back(
            phone && req.body.consent === "yes" ? await beginVerification(db(), id, phone, sms) : "consent",
          );
        } else if (action === "verify" && sms) {
          back((await finishVerification(db(), id, String(req.body.code || ""), sms)) ? "sms" : "invalid");
        } else if (action === "billing" && account.customer && useLink) {
          res.redirect(303, await hostedBillingLink(db(), env, id));
        } else if (action === "billing" && account.customer && billing) {
          res.redirect(303, await billingLink(db(), billing, id));
        } else {
          res.sendStatus(404);
        }
      } catch {
        back("failed");
      }
    }),
  );
}
