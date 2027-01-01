import { renderViolationEmail } from "../src/violationEmail.js";
import { SITE_NAME } from "../src/config.js";

type PreviewOptions = {
  name?: string;
  number?: string;
  risk?: string;
  description?: string;
  changes?: string[];
  to?: string;
  recordHref?: string;
  manageHref?: string;
  unsubscribeHref?: string;
};

function localPath(href: string) {
  if (!href.startsWith("/") || href.startsWith("//") || /[\\\u0000-\u001f]/.test(href)) {
    throw new Error("Preview links must stay inside the demo");
  }
  return href;
}

// No credentials, live HHSC record, or unsubscribe token is used in a preview.
export function previewViolationEmail({
  name = "Example Grove Learning Center",
  number = "demo-101",
  risk = "Medium",
  description = "Playground equipment must be checked for damage before each use.",
  changes,
  to = "parent@example.test",
  recordHref = `/tx/${encodeURIComponent(number)}`,
  manageHref = "/alerts",
  unsubscribeHref = "/unsubscribe",
}: PreviewOptions = {}) {
  const event = {
    operation_number: number,
    operation_name: name,
    event_type: changes?.length ? "license_status_changed" : "new_violation",
    payload: changes?.length ? { changes } : { standard_risk_level: risk, standard_number_description: description },
  };
  return {
    from: `${SITE_NAME} <alerts@example.test>`,
    to,
    ...renderViolationEmail([event], {
      recordHref: () => localPath(recordHref),
      manageHref: localPath(manageHref),
      unsubscribeHref: localPath(unsubscribeHref),
    }),
  };
}
