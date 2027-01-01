import { FOLLOW_LIMIT, SMS_CONSENT, SUPPORT_EMAIL, billingConfigured, smsConfigured } from "./config.js";
import { escapeHtml as esc, layout } from "./html.js";
import { publicArea, recordAddress } from "./daycareProfile.js";
import type { FacilityRow } from "./queries.js";

export type Account = {
  id: string;
  email: string;
  paid: boolean;
  customer: boolean;
  paid_until?: Date | null;
  billing_open?: boolean;
  cancelling?: boolean;
  delivery: "sms" | "email" | "both" | "paused";
  verifying: boolean;
  phone: string | null;
  statusAlerts?: boolean;
  emailBlocked?: boolean;
};
export type Saved = Pick<FacilityRow, "operation_number" | "operation_name" | "city">
  & Partial<Pick<FacilityRow, "address_line" | "location_address" | "operation_type" | "zipcode">>;

function address(r: Saved) {
  if (r.operation_type !== "Licensed Center") return `${publicArea(r)} · Operation #${r.operation_number}`;
  if (r.location_address) return recordAddress(r.location_address, r.city ?? undefined);
  return r.address_line ? [r.address_line, r.city].filter(Boolean).join(", ")
    : [r.city, `Operation #${r.operation_number}`].filter(Boolean).join(" · ");
}
export type Update = { name: string; number: string; label: string; date: string };

const messages: Record<string, string> = {
  added: "Daycare added to your list.",
  already: "This daycare is already on your list.",
  removed: "Daycare removed.",
  full: `You’re following ${FOLLOW_LIMIT} daycares. Remove one to follow another.`,
  unavailable: "This daycare is no longer available.",
  code: "Check your phone for a verification code.",
  invalid: "That code did not work. Check the number and try again.",
  limited: "Too many attempts. Please try again later.",
  consent: "Enter a valid US mobile number and check the consent box.",
  sms: "Phone verified. Updates will go to your phone.",
  email: "Updates will go to your email.",
  statusOn: "Closure and licensing emails are on for all daycares you follow.",
  statusOff: "Closure and licensing emails are off. Your violation alerts are unchanged.",
  both: "You’ll get both email and text alerts.",
  failed: "We couldn’t complete that request. Please try again later.",
};
const canEmail = (account: Account) =>
  !account.emailBlocked && (account.delivery === "email" || account.delivery === "both");

function banner(code: string, env: NodeJS.ProcessEnv, account: Account) {
  if (!smsConfigured(env) && ["code", "invalid", "consent", "sms", "both"].includes(code)) return "";
  if ((code === "statusOn" && (!account.statusAlerts || !canEmail(account))) || (code === "statusOff" && account.statusAlerts)) return "";
  return Object.hasOwn(messages, code) ? `<p class="alert-banner" role="status">${messages[code]}</p>` : "";
}
function form(action: string, label: string, fields = "", quiet = false, daycare = "") {
  const name = daycare ? ` aria-label="${label} ${esc(daycare)}"` : "";
  return `<form method="post" action="/alerts/${action}">${fields}<button${quiet ? ' class="quiet"' : ""}${name}>${label}</button></form>`;
}

export function signingOutPage(env: NodeJS.ProcessEnv) {
  return layout({
    title: "Signing out", env, alertsPage: true,
    body: `<main class="wrap alert-hub" data-signing-out>
      <h1>Signing out</h1>
      <p data-session-status role="status">Closing your session…</p>
      <p><a href="/">Return to the directory</a></p>
    </main>`,
  });
}

export function signInPage(env: NodeJS.ProcessEnv, q: string, daycare?: Saved | null) {
  const portal = new URL(env.CLERK_SIGN_IN_URL!);
  const destination = new URL("/alerts", env.PUBLIC_BASE_URL!);
  if (q) destination.searchParams.set("q", q);
  portal.searchParams.set("redirect_url", destination.toString());
  return layout({
    title: "Free daycare violation alerts",
    description: `Follow up to ${FOLLOW_LIMIT} Texas daycares for free. Get email alerts when Texas publishes new violations.`,
    env,
    alertsPage: true,
    body: `<main class="wrap alert-hub" data-signed-out>
      <h1>Free violation alerts</h1>
      <p class="alert-lead">Follow up to ${FOLLOW_LIMIT} daycares. We’ll ${smsConfigured(env) ? "notify you by email or text" : "email you"} when Texas publishes a new violation.</p>
      ${daycare ? `<p class="chosen-daycare"><a href="/tx/${encodeURIComponent(daycare.operation_number)}">${esc(daycare.operation_name || "Daycare #" + daycare.operation_number)}</a><br>${esc(address(daycare))}</p>` : ""}
      <p class="alert-banner" data-session-status role="status" hidden></p>
      <div hidden data-switch-account>${form("logout", "Sign out", "", true)}</div>
      <div class="alert-panel signup">
        <a class="clerk-login" href="${esc(portal.toString())}">Continue with Google</a>
      </div>
      <p class="alert-note">After signing in, choose <strong>Follow</strong> to start alerts. You can also turn on closure and licensing emails.</p>
      <p class="alert-note">By continuing, you agree to the <a href="/terms">terms of service</a>. <a href="/privacy">Privacy policy</a></p>
    </main>`,
  });
}

function delivery(account: Account, env: NodeJS.ProcessEnv) {
  if (account.emailBlocked) {
    return `<p class="alert-banner" id="delivery" role="alert">Email delivery to ${esc(account.email)} is paused. <a href="mailto:${SUPPORT_EMAIL}">Contact support</a> for help.</p>`;
  }
  if (!smsConfigured(env)) {
    if (canEmail(account)) return `<p class="alert-note" id="delivery">Email to ${esc(account.email)}</p>`;
    return `<section id="delivery" class="alert-panel">
      <h2>Alerts are paused</h2>
      <p>Enable email alerts to send new violations to ${esc(account.email)}.</p>
      ${form("email", "Enable email alerts")}</section>`;
  }
  const both = account.delivery === "both";
  const text = both || account.delivery === "sms";
  const paused = account.delivery === "paused";
  const status = paused
    ? "Texts stopped. Alerts are paused."
    : text
      ? (both ? "Email to " + esc(account.email) + " and texts to " : "Text messages to ") +
        "••• " +
        esc(account.phone?.slice(-4))
      : "Email to " + esc(account.email);
  const verify = account.verifying
    ? form(
        "verify",
        "Verify and use texts",
        '<label>Verification code<input inputmode="numeric" name="code" autocomplete="one-time-code" pattern="[0-9]{4,10}" required></label>',
      )
    : "";
  return `<section id="delivery" class="alert-panel"><h2>Alert delivery</h2>
    <p>${status}</p>
    ${text && smsConfigured(env) ? form(both ? "texts" : "both", both ? "Texts only" : "Also send email", "", true) : ""}
    ${paused || text ? form("email", "Email only", "", true) : ""}
    ${
      smsConfigured(env)
        ? `${verify}
    <details ${paused && !verify ? "open" : ""}><summary>${text ? "Change mobile number" : "Use text messages"}</summary>
      ${form(
        "phone",
        "Send verification code",
        `<label>US mobile number<input type="tel" autocomplete="tel" name="phone" placeholder="(512) 555-0123" required></label>
        <label class="consent"><input type="checkbox" name="consent" value="yes" required><span>${SMS_CONSENT}</span></label>`,
      )}
      <small>We’ll send one verification code. If you previously replied STOP, reply START to the original number before you verify again.</small>
    </details>`
        : ""
    }
  </section>`;
}

export function dashboard(opts: {
  env: NodeJS.ProcessEnv;
  account: Account;
  saved: Saved[];
  results: FacilityRow[];
  q: string;
  page: number;
  notice: string;
  updates: Update[];
}) {
  const { env, account, saved, results, q, page, notice, updates } = opts;
  const max = FOLLOW_LIMIT;
  const full = saved.length >= max;

  function row(r: Saved, index?: number) {
    const selected = index !== undefined;
    const number = r.operation_number;
    const name = r.operation_name || `Daycare #${number}`;
    const description = r.operation_name ? `${name}, operation ${number}` : name;
    const field = `<input type="hidden" name="number" value="${esc(number)}"><input type="hidden" name="q" value="${esc(q)}"><input type="hidden" name="page" value="${page}">`;
    const position = selected ? index : saved.findIndex((item) => item.operation_number === number);
    const paused = position >= max;
    let action = "";
    if (selected) action = form("remove", "Remove", field, true, description);
    else if (position >= 0) action = `<strong>${paused ? "Paused" : "Following"}</strong>`;
    else if (!full) action = form("add", "Follow", field, false, description);

    const status = selected && paused ? "<span>Paused</span>" : "";
    return `<li><div><a href="/tx/${encodeURIComponent(number)}">${esc(name)}</a>
      <small><span>${esc(address(r))}</span>${status}</small></div>
      ${action}</li>`;
  }

  const pager = (n: number) => `/alerts?q=${encodeURIComponent(q)}&amp;page=${n}#find`;
  const empty =
    page > 1
      ? `<p>No more results. <a href="${pager(1)}">Back to the first page</a></p>`
      : "<p>No matches. Try a different name, Texas city, ZIP code or operation number.</p>";
  const needsRoom =
    full &&
    results.slice(0, 10).some((r) => !saved.some((item) => item.operation_number === r.operation_number));
  // A record link already identifies a daycare. Keep its name and action together.
  const exact = page === 1 && results.length === 1 && results[0].operation_number === q;
  const alreadySaved = exact && saved.some((r) => r.operation_number === q);
  const chosen = exact && !alreadySaved;
  let searchHeading = saved.length ? "Find another daycare" : "Find a daycare";
  if (chosen) searchHeading = "Selected daycare";
  const searchForm = `<form class="alert-search" action="/alerts#find" role="search">
      <label>Daycare name, city, ZIP or operation number<input name="q" type="search" value="${esc(exact ? "" : q)}" maxlength="150" required></label>
      <button>Search</button>
    </form>`;
  const search = `<section class="alert-panel" id="find">
    <h2>${searchHeading}</h2>
    ${chosen ? "" : searchForm}
    ${q && needsRoom ? `<p>You’re following ${max} daycares. <a href="#following">Remove one</a> to follow another.</p>` : ""}
    ${
      q && !alreadySaved
        ? results.length
          ? `<ul>${results
              .slice(0, 10)
              .map((r) => row(r))
              .join("")}</ul>`
          : empty
        : ""
    }
    ${chosen ? `<details><summary>Find a different daycare</summary>${searchForm}</details>` : ""}
    ${
      q && (page > 1 || results.length > 10)
        ? `<nav class="alert-title" aria-label="Search pages">
      ${page > 1 ? `<a rel="prev" href="${pager(page - 1)}">Previous</a>` : ""}
      ${results.length > 10 ? `<a rel="next" href="${pager(page + 1)}">Next</a>` : ""}
    </nav>`
        : ""
    }
  </section>`;
  const following = saved.length
    ? `<section class="alert-panel" id="following">
    <div class="alert-title"><h2>Daycares you follow</h2><span>${Math.min(saved.length, max)} of ${max} followed</span></div>
    <ul>${saved.map((r, i) => row(r, i)).join("")}</ul>
  </section>`
    : "";
  const licensing = (saved.length && canEmail(account)) || account.statusAlerts
    ? `<section class="alert-panel" id="licensing">
        <div class="alert-title"><h2>Closures and licensing actions</h2><span>${!canEmail(account) ? "Paused" : account.statusAlerts ? "On" : "Off"}</span></div>
        <p>Get email when Texas marks a daycare you follow as temporarily closed or inactive, or reports a new corrective or adverse action. Adverse actions can include suspensions.</p>
        ${form(
          "status",
          account.statusAlerts ? "Turn off licensing emails" : "Turn on licensing emails",
          `<input type="hidden" name="enabled" value="${account.statusAlerts ? 0 : 1}"><input type="hidden" name="q" value="${esc(q)}"><input type="hidden" name="page" value="${page}">`,
          true,
        )}
      </section>`
    : "";
  // Only past customers need this link. No payment state affects the watchlist.
  const legacyBilling = account.customer && billingConfigured(env)
    ? `<section class="alert-panel" id="plan">
      <h2>Previous subscription</h2>
      <p>Violation alerts are free. ${account.paid || account.billing_open
        ? "Manage any remaining subscription separately in Stripe. Stopping alerts won’t stop billing."
        : "You can still view your past invoices."}</p>
      ${form("billing", "Manage billing", "", true)}
    </section>`
    : "";
  const history = updates.length
    ? `<section class="alert-panel">
    <h2>${account.statusAlerts ? "Recent updates" : "Recent violations"}</h2>
    <ul>${updates
      .map(
        (u) => `<li><div><a href="/tx/${encodeURIComponent(u.number)}">${esc(u.name)}</a>
      <small>${esc(u.label)}</small><small>Found ${esc(u.date)}</small></div></li>`,
      )
      .join("")}</ul>
  </section>`
    : "";
  return layout({
    title: "My daycare alerts",
    env,
    alertsPage: true,
    body: `<main class="wrap alert-hub">
      <div class="alert-title"><h1>My daycare alerts</h1>${form("logout", "Sign out", "", true)}</div>
      ${banner(notice, env, account)}
      ${delivery(account, env)}
      ${!saved.length ? `<p class="alert-lead">Follow up to ${max} daycares for free. We’ll email you when Texas publishes a new violation.</p>` : ""}
      ${chosen ? search + following : following + search}
      ${licensing}
      ${history}
      ${legacyBilling}
    </main>`,
  });
}
