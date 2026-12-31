import { policyPaths, renderPolicy } from "../src/policies.js";
import { dashboard, signInPage, type Update } from "../src/alertPages.js";
import { FREE, PLUS } from "../src/config.js";
import { previewReviews } from "./previewReviews.js";
import { escapeHtml as esc, layout } from "../src/html.js";
import { renderAbout, renderFacilityPage, renderHome } from "../src/pages.js";
import { seed, inspect, sampleRating, type Entry } from "./previewData.js";
import { previewViolationEmail } from "../demo/previewEmail.js";

const email = "parent@example.test";
// Enable the page renderers' existing conditional UI with noncredential values.
const flags = {
  CLERK_SIGN_IN_URL: "https://preview.invalid/google",
  CLERK_PUBLISHABLE_KEY: "demo",
  CLERK_SECRET_KEY: "demo",
  TOKEN_SECRET: "demo",
  RESEND_API_KEY: "demo",
  ALERTS_FROM: "demo@example.test",
  STRIPE_PRICE_ID: "demo",
  STRIPE_SECRET_KEY: "demo",
  STRIPE_WEBHOOK_SECRET: "demo",
};

export function fresh() {
  return {
    rows: seed(),
    signedIn: false,
    paid: false,
    saved: [] as string[],
    updates: [] as Update[],
  };
}
function form(action: string, label: string, fields = "") {
  return `<form method="post" action="${action}">${fields}<button>${esc(label)}</button></form>`;
}
const notice =
  '<aside class="demo-notice">Demo only. Fictional records. No charges or emails. <a href="/demo">Demo controls</a></aside>';
const back = '<p><a href="/alerts">My alerts</a></p>';

export type PreviewRequest = {
  method: string;
  path: string;
  args: Record<string, string>;
  referer?: string;
  base?: string;
};
export function previewRouter(
  s: ReturnType<typeof fresh>,
  req: PreviewRequest,
): { html: string; status: number } | { redirect: string } {
  const base = req.base || "http://127.0.0.1:4173";
  const env = { ...flags, PUBLIC_BASE_URL: base };
  const send = (html: string) => ({
    html: html.replace("<body>", "<body>" + notice),
    status: 200,
  });
  const pageView = (title: string, body: string) =>
    send(
      layout({
        env,
        title,
        body: `<main class="wrap alert-hub"><h1>${esc(title)}</h1><section class="alert-panel">${body}</section></main>`,
      }),
    );
  const redirect = (to: string) => ({ redirect: to });
  const { args } = req;
  const q = String(args.q || "")
    .trim()
    .slice(0, 150);
  const page = Math.max(1, Math.min(100, parseInt(args.page, 10) || 1));
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  const suffix = params.size ? "?" + params : "";
  const hidden = `<input type="hidden" name="q" value="${esc(q)}"><input type="hidden" name="page" value="${page}">`;
  const matches = s.rows.filter(({ facility: r }) =>
    q
      ? [r.operation_name, r.city, r.zipcode, r.operation_number].some((x) =>
          x?.toLowerCase().includes(q.toLowerCase()),
        )
      : r.city === "Austin",
  );
  const find = (n: string) =>
    s.rows.find((r) => r.facility.operation_number === n);
  const max = s.paid ? PLUS : FREE;
  const saved = s.saved.map(find).filter((entry): entry is Entry => !!entry);
  const active = saved.slice(0, max);
  const latest = s.updates[0];
  const controls = active.length
    ? `<section class="alert-panel">
    <h2>Try an email alert</h2>
    <p>Add a fictional finding to a daycare you follow, then review the email without sending it.</p>
    ${form(
      "/demo/violation",
      "Simulate new violation",
      `<label>Daycare <select name="number">${active
        .map(
          ({ facility: r }) =>
            `<option value="${r.operation_number}">${esc(r.operation_name)}</option>`,
        )
        .join("")}</select></label>`,
    )}
    ${latest ? '<p><a href="/demo/email">View latest email</a></p>' : ""}</section>`
    : "";

  if (req.method === "GET") {
    if (req.path === "/") {
      const offset = 6 * (page - 1);
      return send(
        renderHome({
          env,
          q,
          page,
          offset,
          hasNext: matches.length > offset + 6,
          rows: matches.slice(offset, offset + 6),
        }),
      );
    }
    if (policyPaths.includes(req.path)) return send(renderPolicy(req.path, env));
    if (req.path === "/about") return send(renderAbout(env));
    if (req.path.startsWith("/tx/")) {
      const entry = find(req.path.slice(4));
      if (entry) {
        // This route carries its own sample marker and link to the demo controls.
        return { status: 200, html: renderFacilityPage({ env, q, page, ...entry, sample: true }) };
      }
    }
    if (req.path.startsWith("/demo/profile/")) {
      const item = find(req.path.slice("/demo/profile/".length));
      if (item) return { status: 200, html: previewReviews(item, env) };
    }
    if (req.path === "/demo") {
      return pageView(
        "Demo controls",
        `<p>Try <a href="/?q=Austin">Austin</a>, <a href="/?q=78704">78704</a> or <a href="/tx/900001">Acorn &amp; Finch Preschool</a>.</p>
        <p><a href="/alerts">${s.signedIn ? "My alerts" : "Try Google sign-in"}</a></p>
        ${s.signedIn ? controls || "<p>Follow a daycare to simulate a violation.</p>" : ""}
        ${form("/demo/reset", "Reset demo")}`,
      );
    }
    if (req.path === "/alerts") {
      if (!s.signedIn)
        return send(
          signInPage(env, q, false, find(q)?.facility).replace(
            /href="https:\/\/preview\.invalid\/google[^"]*"/g,
            () => `href="/demo/google${esc(suffix)}"`,
          ),
        );
      const offset = 10 * (page - 1);
      return send(
        dashboard({
          env,
          q,
          page,
          account: {
            id: "demo",
            email,
            paid: s.paid,
            customer: s.paid,
            delivery: "email",
            verifying: false,
            phone: null,
          },
          saved: saved.map((r) => r.facility),
          updates: s.updates,
          notice: String(args.notice || ""),
          results: q
            ? matches.slice(offset, offset + 11).map((r) => r.facility)
            : [],
        }).replace("</main>", controls + "</main>"),
      );
    }
    if (req.path === "/demo/google")
      return pageView(
        "Demo Google account",
        `<p>This local sign-in uses a fictional parent. No Google account is connected.</p>
      ${form("/demo/google", "Continue as " + email, hidden)}<p><a href="/alerts${esc(suffix)}">Cancel</a></p>`,
      );
    if (req.path === "/demo/email" && s.signedIn && latest) {
      const msg = previewViolationEmail({
        name: latest.name,
        number: latest.number,
        risk: "Medium",
        description: latest.label,
        to: email,
        unsubscribeHref: "/unsubscribe",
      });
      return pageView(
        "Email preview",
        `<p>From ${esc(msg.from)}<br>To ${esc(msg.to)}</p>
        <h2>${esc(msg.subject)}</h2>${msg.html}`,
      );
    }
    if (req.path === "/unsubscribe" && s.signedIn) {
      return pageView(
        "Stop email alerts?",
        `<p>This removes every daycare you follow. Your plan stays the same.</p>
        ${form("/unsubscribe", "Unsubscribe from all alerts")}${back}`,
      );
    }
  }

  if (req.method === "POST") {
    // Only the fictional, session-local demo can edit a rating.
    if (req.path === "/demo/rating" || req.path === "/demo/rating/reset") {
      const entry = find(args.number);
      if (!entry) return redirect("/demo");
      if (req.path === "/demo/rating/reset") {
        entry.googleListing = seed().find(r => r.facility.operation_number === args.number)?.googleListing;
      } else {
        const rating = Number(args.rating);
        const count = Number(args.count);
        if (rating >= 1 && rating <= 5 && Number.isInteger(rating * 10) &&
            Number.isInteger(count) && count >= 1 && count <= 999999) {
          sampleRating(entry, rating, count);
        }
      }
      return redirect("/demo/profile/" + encodeURIComponent(args.number));
    }
    if (req.path === "/demo/reset") {
      Object.assign(s, fresh());
      return redirect("/");
    }
    if (req.path === "/demo/google") {
      s.signedIn = true;
      return redirect("/alerts" + suffix);
    }
    if (!s.signedIn) return redirect("/alerts");
    if (req.path === "/alerts/logout") {
      s.signedIn = false;
      return redirect("/alerts");
    }
    if (req.path === "/alerts/add" || req.path === "/alerts/remove") {
      const entry = find(args.number);
      let code = "unavailable";
      if (entry && req.path.endsWith("/remove")) {
        s.saved = s.saved.filter((n) => n !== args.number);
        code = "removed";
      } else if (entry) {
        if (s.saved.includes(args.number)) code = "already";
        else if (s.saved.length >= max) code = s.paid ? "full" : "upgrade";
        else {
          s.saved.push(args.number);
          code = "added";
        }
      }
      params.set("notice", code);
      return redirect("/alerts?" + params);
    }
    if (req.path === "/alerts/upgrade" || req.path === "/alerts/billing") {
      const from = new URL(req.referer || base, base);
      const field = `<input type="hidden" name="q" value="${esc(from.searchParams.get("q"))}">`;
      return s.paid
        ? pageView(
            "Manage demo plan",
            `<p>Canceling Plus pauses all but the first daycare immediately in this demo.</p>
        ${form("/demo/cancel", "Cancel Plus", field)}${back}`,
          )
        : pageView(
            "Demo checkout",
            `<p>SafeDaycares Plus covers five daycares for $10 per month. No card or charge in this demo.</p>
        ${form("/demo/upgrade", "Confirm demo upgrade", field)}${back}`,
          );
    }
    if (req.path === "/demo/upgrade" || req.path === "/demo/cancel") {
      s.paid = req.path === "/demo/upgrade";
      return redirect("/alerts" + suffix);
    }
    if (req.path === "/demo/violation") {
      const entry = find(args.number);
      if (!entry || !active.includes(entry)) return redirect("/alerts");
      inspect(entry, 0, "Medium");
      const r = entry.facility;
      s.updates.unshift({
        name: r.operation_name!,
        number: r.operation_number,
        label: entry.violations[0].narrative!,
        date: new Date().toLocaleDateString("en-US", { dateStyle: "medium" }),
      });
      return redirect("/demo/email");
    }
    if (req.path === "/unsubscribe") {
      s.saved = [];
      s.updates = [];
      return pageView(
        "You’re unsubscribed",
        `<p>All daycares were removed. Your plan is unchanged.</p>${back}`,
      );
    }
  }
  return {
    ...pageView("Page unavailable", '<a href="/">Find a Texas daycare</a>'),
    status: 404,
  };
}
