import { accountsConfigured, hostedBilling, SUPPORT_EMAIL } from "./config.js";
import { layout } from "./html.js";

const contact = `<a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>`;
const cancel = "Open My alerts, choose Manage billing or cancel Plus, then confirm cancellation in Stripe. You keep Plus through the paid period. After that, the first daycare stays active and the others pause.";
const refunds = `Email ${contact} with your account email and the charge date. We review refund requests case by case and honor all refund rights under applicable law. Cancellation alone does not issue a refund.`;

const pages = {
  "/privacy": {
    title: "Privacy policy",
    intro: "You can search Texas daycare records without an account. We use your verified Google email when you choose to follow a daycare.",
    sections: [
      ["Public records and visits", "We keep current and historical Texas licensing records, including published provider details and findings. Our hosting provider, Railway, processes requests to run the site. Request logs may include your IP address, search terms and visited URLs. We use request data for troubleshooting and abuse prevention."],
      ["Community data", "For approved community submissions we keep the location, source link, date, rating or sentiment and identifiers to prevent double counting. We do not publish contributor identifiers or keep review text. We process Google Maps averages and counts for the current page only."],
      ["Accounts and email", "Google and Clerk handle sign-in. Clerk uses cookies to manage your session. We store your Clerk ID, email address, followed daycares, alert preferences and delivery history. Before sending alerts through Resend, we check your address against the latest verification information received from Clerk. Messages include daycare names and details of new findings."],
      ["Payments", "Stripe processes payment details and manages subscriptions. We share your email and a checkout reference with Stripe and store billing identifiers, payment status and subscription dates. Enter card details only on Stripe’s checkout or billing page."],
      ["Contacting support", "Cloudflare forwards messages sent to our support address to the service operator. Include only what we need to help you. Please leave out card numbers, passwords and information about children."],
      ["Your choices", `Removing a daycare stops future alerts for that record. Unsubscribing clears your list. These actions leave your account and any Plus subscription in place. We retain account and delivery records to operate the service and resolve issues. To request access, a correction or deletion, email ${contact}. We may verify your identity and keep records needed for billing, dispute resolution or legal obligations.`],
    ],
  },
  "/terms": {
    title: "Terms of service",
    intro: "HowSafe helps adults research Texas child care. By using the directory or signing up for alerts, you agree to these terms.",
    sections: [
      ["Using the directory", 'HowSafe is independent of Texas HHSC. Grades summarize available evidence and cannot predict safety. Records may be incomplete, delayed or corrected. Check the official state record and contact the provider before making a decision. <a href="/about">How we grade</a>'],
      ["Email alerts", "Use your own verified Google account. Following a daycare requests email about newly recorded violations. Alerts can be delayed by state publication schedules, service interruptions and delivery limits. Do not rely on alerts for emergencies or immediate safety decisions."],
      ["SafeDaycares Plus", "Follow one daycare free. Plus adds four more for five total. When you subscribe, Stripe charges US $10 each month until you cancel. You can update your payment method in the billing portal. A failed payment may interrupt Plus access."],
      ["Cancellation", cancel + " Unsubscribing from email or removing daycares does not cancel billing."],
      ["Refunds", refunds],
      ["Questions", `For help with these terms or your account, contact ${contact}. Do not include card numbers, passwords or information about a child.`],
    ],
  },
  "/support": {
    title: "Help and support",
    intro: `Email ${contact} for help with your account, a charge or a daycare record. Please leave out card numbers, passwords and children’s private details.`,
    sections: [
      ["Missing an alert?", "Check your spam folder, the Google email on your account and your list of active daycares. Alerts cover new findings recorded after you follow a daycare. Texas may publish a finding well after an inspection."],
      ["Stop emails", "Remove a daycare in My alerts or use Unsubscribe in an email to clear the entire list. This does not cancel Plus."],
      ["Cancel Plus", cancel],
      ["Request a refund", refunds],
      ["Report a record issue", "Include the Texas operation number and describe what looks wrong. For corrections to the official record, contact Texas HHSC. For immediate danger, call 911."],
    ],
  },
};

export const policyPaths = Object.keys(pages);

export function renderPolicy(path: string, env: NodeJS.ProcessEnv) {
  const { title, intro, sections } = pages[path as keyof typeof pages];
  const maps = env.GOOGLE_PLACES_API_KEY && env.GOOGLE_PLACES_BY_OPERATION;
  const mapsNote = path === "/privacy"
    ? 'For matched locations, our server uses a public place ID to request the business name, address, overall rating, review count and attribution from Google. We send no account information and request no reviewer profiles or comments. Google processes visits to its own links under the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.'
    : 'Use of Google Maps content is subject to the <a href="https://policies.google.com/terms">Google Terms of Service</a>, the <a href="https://www.google.com/help/terms_maps/">Google Maps Additional Terms</a> and the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>. The grade breakdown shows when the overall Google Maps rating contributes to a HowSafe grade.';
  return layout({
    env,
    canonicalPath: path,
    title: title + " | HowSafe",
    description: title + " for the HowSafe Texas directory and SafeDaycares Plus.",
    body: `<main class="wrap alert-hub policy">
      <h1>${title}</h1>
      <p class="alert-lead">${intro}</p>
      ${path === "/support" && accountsConfigured(env) ? '<a class="clerk-login" href="/alerts">My alerts</a>' : ""}
      ${path === "/support" && hostedBilling(env) ? `<p>Can’t sign in? <a href="${env.STRIPE_PORTAL_URL}">Manage or cancel Plus with Stripe</a> using your billing email.</p>` : ""}
      ${sections.map(([heading, copy]) => `<section><h2>${heading}</h2><p>${copy}</p></section>`).join("")}
      ${maps && path !== "/support" ? `<section><h2>Google Maps</h2><p>${mapsNote}</p></section>` : ""}
    </main>`,
  });
}
