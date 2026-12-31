import { FREE, PLUS, SMS_CONSENT, billingConfigured, smsConfigured } from "./config.js";
import { escapeHtml as esc, layout } from "./html.js";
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
};
export type Saved = Pick<FacilityRow, "operation_number" | "operation_name" | "city">
  & Partial<Pick<FacilityRow, "address_line" | "location_address">>;

function address(r: Saved) {
  if (r.location_address) return r.location_address;
  return r.address_line ? [r.address_line, r.city].filter(Boolean).join(", ")
    : [r.city, `Operation #${r.operation_number}`].filter(Boolean).join(" · ");
}
export type Update = { name: string; number: string; label: string; date: string };

const messages: Record<string, string> = {
  added: "Daycare added to your list.",
  already: "This daycare is already on your list.",
  removed: "Daycare removed.",
  upgrade: "Your free spot is in use. Remove a daycare or upgrade to follow more.",
  full: "All five spots are in use. Remove a daycare to make room.",
  unavailable: "This daycare is no longer available.",
  code: "Check your phone for a verification code.",
  invalid: "That code did not work. Check the number and try again.",
  limited: "Too many attempts. Please try again later.",
  consent: "Enter a valid US mobile number and check the consent box.",
  sms: "Phone verified. Updates will go to your phone.",
  email: "Updates will go to your email.",
  both: "You’ll get both email and text alerts.",
  activated: "Plus is active. You can now follow up to five daycares.",
  failed: "We couldn’t complete that request. Please try again later.",
};
function banner(code: string, env: NodeJS.ProcessEnv) {
  if (code === "upgrade" && !billingConfigured(env)) {
    return '<p class="alert-banner" role="status">Remove a daycare to make room on your list.</p>';
  }
  if (!smsConfigured(env) && ["code", "invalid", "consent", "sms", "both"].includes(code)) return "";
  return Object.hasOwn(messages, code) ? `<p class="alert-banner" role="status">${messages[code]}</p>` : "";
}
function form(action: string, label: string, fields = "", quiet = false, daycare = "") {
  const name = daycare ? ` aria-label="${label} ${esc(daycare)}"` : "";
  return `<form method="post" action="/alerts/${action}">${fields}<button${quiet ? ' class="quiet"' : ""}${name}>${label}</button></form>`;
}

export function signingOutPage(env: NodeJS.ProcessEnv) {
  return layout({
    title: "Signing out | HowSafe", env, alertsPage: true,
    body: `<main class="wrap alert-hub" data-signing-out>
      <h1>Signing out</h1>
      <p data-session-status role="status">Closing your session…</p>
      <p><a href="/">Return to the directory</a></p>
    </main>`,
  });
}

export function signInPage(env: NodeJS.ProcessEnv, q: string, returned = false, daycare?: Saved | null) {
  const portal = new URL(env.CLERK_SIGN_IN_URL!);
  const destination = new URL("/alerts", env.PUBLIC_BASE_URL!);
  if (q) destination.searchParams.set("q", q);
  if (returned) destination.searchParams.set("notice", "returned");
  function login(plus: boolean) {
    destination.hash = plus ? "plan" : "";
    portal.searchParams.set("redirect_url", destination.toString());
    return esc(portal.toString());
  }
  const plus = billingConfigured(env);
  return layout({
    title: "Daycare violation alerts | HowSafe",
    env,
    alertsPage: true,
    body: `<main class="wrap alert-hub" data-signed-out>
      <h1>Daycare violation alerts</h1>
      ${daycare ? `<p class="chosen-daycare"><a href="/tx/${encodeURIComponent(daycare.operation_number)}">${esc(daycare.operation_name || "Daycare #" + daycare.operation_number)}</a><br>${esc(address(daycare))}</p>` : ""}
      <p class="alert-lead">${smsConfigured(env) ? "Get new violations by email, text message or both." : "New violations go to your verified Google email."} We check Texas records every 15 minutes.</p>
      <p class="alert-banner" data-session-status role="status" hidden></p>
      <div hidden data-switch-account>${form("logout", "Sign out", "", true)}</div>
      ${returned ? '<p class="alert-banner">Sign in with the Google account you used at checkout to check your subscription.</p>' : ""}
      <div class="alert-panel signup">
        <dl>
          <div><dt>1 daycare</dt><dd>Free</dd></div>
          ${plus ? '<div id="plan"><dt>Up to 5 daycares</dt><dd>$10/month</dd></div>' : ""}
        </dl>
        ${plus ? '<p class="alert-note">The paid plan renews monthly until canceled.</p>' : ""}
        <a class="clerk-login" href="${login(returned)}"${plus && !returned ? ` data-plan-href="${login(true)}"` : ""}>Continue with Google</a>
      </div>
      <p class="alert-note">By continuing, you agree to the <a href="/terms">terms of service</a>. <a href="/privacy">Privacy policy</a></p>
    </main>`,
  });
}

function delivery(account: Account, env: NodeJS.ProcessEnv) {
  if (!smsConfigured(env)) {
    const active = account.delivery === "email" || account.delivery === "both";
    if (active) return `<p class="alert-note" id="delivery">Email to ${esc(account.email)}</p>`;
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
  const max = account.paid ? PLUS : FREE;
  const billing = billingConfigured(env);
  const active = Math.min(saved.length, max);
  const full = saved.length >= max;
  const pending = billing && notice === "returned" && !account.paid;
  const canUpgrade = billing && !account.paid && !account.billing_open && !pending;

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

    const status =
      selected && saved.length > FREE
        ? `<span>${paused ? "Paused" : index === 0 ? "Free spot" : "Plus"}</span>`
        : "";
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
  if (!saved.length && !account.paid) searchHeading = "Follow one daycare free";
  const searchForm = `<form class="alert-search" action="/alerts#find" role="search">
      <label>Daycare name, city, ZIP or operation number<input name="q" type="search" value="${esc(exact ? "" : q)}" maxlength="150" required></label>
      <button>Search</button>
    </form>`;
  const search = `<section class="alert-panel" id="find">
    <h2>${searchHeading}</h2>
    ${chosen ? "" : searchForm}
    ${q && needsRoom ? `<p>All spots are in use. <a href="#following">Remove a daycare</a>${canUpgrade ? ' or <a href="#plan">upgrade to Plus</a>' : ""} to follow another.</p>` : ""}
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
    <div class="alert-title"><h2>Daycares you follow</h2><span>${active} of ${max} ${max === 1 ? "spot" : "spots"} used</span></div>
    <ul>${saved.map((r, i) => row(r, i)).join("")}</ul>
    ${saved.length > FREE ? "<small>If Plus ends, only the first daycare stays active. Remove it to move the next one into the free spot.</small>" : ""}
  </section>`
    : "";
  const end = account.paid_until?.toLocaleString("en-US", {
    year: "numeric", month: "long", day: "numeric", timeZone: "America/Chicago",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  const paidCopy = account.cancelling
    ? `Plus ends ${end ? "on " + end : "at the end of your paid period"}. Your first daycare stays free.`
    : `Follow up to five daycares. Renews at $10/month${end ? " on " + end : ""} until you cancel.`;
  let planDetails = `<p>Check your payment status in Stripe before starting a new subscription.</p>`;
  if (account.paid) planDetails = `<p>${paidCopy}</p>`;
  else if (pending) planDetails = `<p role="status" data-checking-payment>Checking your payment with Stripe. This page will update automatically.</p>
    <p><a href="/alerts?notice=returned#plan">Check payment again</a></p>`;
  else if (canUpgrade) planDetails = `<p>Add four more daycares for $10/month. Renews monthly until you cancel in Stripe. <a href="/terms">Cancellation and refund terms</a></p>
    ${form("upgrade", "Upgrade with Stripe")}
    <small>Use ${esc(account.email)} at checkout.</small>`;
  const plan = billing
    ? `<section class="alert-panel" id="plan">
    <h2>SafeDaycares Plus${account.paid && !account.cancelling ? " · Active" : ""}</h2>
    ${planDetails}
    ${account.customer ? form("billing", account.paid ? "Manage billing or cancel Plus" : "Manage billing", "", true) : ""}
    ${account.paid ? "<small>Removing daycares or stopping emails won’t cancel your subscription.</small>" : ""}
    ${!canUpgrade ? '<p><a href="/support">Billing help</a></p>' : ""}
  </section>`
    : "";
  const history = updates.length
    ? `<section class="alert-panel">
    <h2>Recent violations</h2>
    <ul>${updates
      .map(
        (u) => `<li><div><a href="/tx/${encodeURIComponent(u.number)}">${esc(u.name)}</a>
      <small>${esc(u.label)}</small><small>Found ${esc(u.date)}</small></div></li>`,
      )
      .join("")}</ul>
  </section>`
    : "";
  return layout({
    title: "My daycare alerts | HowSafe",
    env,
    alertsPage: true,
    body: `<main class="wrap alert-hub">
      <div class="alert-title"><h1>My daycare alerts</h1>${form("logout", "Sign out", "", true)}</div>
      ${banner(notice === "returned" && account.paid ? "activated" : notice === "activated" ? "" : notice, env)}
      ${delivery(account, env)}
      ${notice === "returned" ? plan : ""}
      ${following}
      ${search}
      ${notice === "returned" ? "" : plan}
      ${history}
    </main>`,
  });
}
