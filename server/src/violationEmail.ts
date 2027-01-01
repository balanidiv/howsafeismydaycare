import { hhscRecordUrl, SITE_NAME, SUPPORT_EMAIL } from "./config.js";
import { parentRiskWord } from "./grade.js";
import { escapeHtml as esc } from "./html.js";
import { statusLabel } from "./licensing.js";

export function digestEventLabel(eventType: string, payload: Record<string, unknown> = {}): string {
  switch (eventType) {
    case "new_violation": {
      const word = parentRiskWord(payload.standard_risk_level);
      if (word === "severe") return "New severe finding";
      if (word === "moderate") return "New moderate finding";
      if (word === "minor") return "New minor finding";
      return "New finding";
    }
    case "violation_corrected":
      return "Finding corrected";
    case "license_status_changed":
      return statusLabel(payload.changes);
    case "new_inspection":
      return "New inspection";
    case "facility_removed":
      return "No longer in Texas records";
    default:
      return "File update";
  }
}

type AlertItem = {
  event_type?: string;
  operation_number: string;
  operation_name?: string | null;
  operation_id?: string | null;
  payload?: Record<string, unknown> | null;
};

type EmailLinks = {
  recordHref: (number: string) => string;
  manageHref: string;
  unsubscribeHref: string;
};

const link = "color:#1c2329;text-decoration:underline";
const button =
  "display:inline-block;padding:12px 18px;background:#1c2329;color:#fff;border-radius:8px;font-weight:600;text-decoration:none";

// Include the published standard. Inspection narratives can contain sensitive details.
export function renderViolationEmail(events: AlertItem[], links: EmailLinks) {
  const single = events.length === 1;
  const hasStatus = events.some((event) => event.event_type === "license_status_changed");
  const subject = hasStatus
    ? (single ? "Texas daycare status update" : `${events.length} Texas daycare updates`)
    : (single ? "New Texas daycare violation" : `${events.length} new Texas daycare violations`);
  const intro = hasStatus
    ? (single ? "Texas updated the status of a daycare you follow."
      : `We found ${events.length} updates in the Texas records you follow.`)
    : (single ? "We found a new violation at a daycare you follow."
      : `We found ${events.length} new violations in the Texas records you follow.`);
  const note = hasStatus
    ? "Texas records can change. Check the official record for the current status, dates and details."
    : "Texas may publish findings after an inspection. Check the state record for dates and corrections.";
  const findings = events.map((event) => {
    const payload = event.payload ?? {};
    const number = String(event.operation_number);
    return {
      name: (event.operation_name || `Daycare #${number}`).replace(/\s+/g, " ").trim(),
      label: digestEventLabel(event.event_type ?? "new_violation", payload),
      standard: event.event_type === "license_status_changed"
        ? ""
        : String(payload.standard_number_description || "").replace(/\s+/g, " ").trim(),
      record: links.recordHref(number),
      official: event.operation_id ? hhscRecordUrl(String(event.operation_id)) : "",
    };
  });
  const text = [
    SITE_NAME,
    intro,
    ...findings.map(({ name, label, standard, record, official }) => [
      name, label, standard, `View daycare record\n${record}`, official && `Read the official Texas record\n${official}`,
    ].filter(Boolean).join("\n")),
    note,
    `Manage alerts\n${links.manageHref}`,
    `Unsubscribe\n${links.unsubscribeHref}`,
    `For help, email ${SUPPORT_EMAIL}.`,
  ].join("\n\n");
  const items = findings
    .map(({ name, label, standard, record, official }) => {
      return `<div style="padding:20px 0;border-top:1px solid #e0e3e6">
      <h2 style="margin:0 0 10px;font:700 ${single ? 25 : 19}px/1.25 Arial,sans-serif;color:#171819">${esc(name)}</h2>
      <strong>${esc(label)}</strong>
      ${standard ? `<p style="margin:4px 0 0">${esc(standard)}</p>` : ""}
      <p style="margin:16px 0 0"><a href="${esc(record)}" style="${single ? button : link}">View daycare record</a>
      ${official ? `<br><a href="${esc(official)}" style="${link};display:inline-block;margin-top:12px">Read the official Texas record</a>` : ""}</p>
    </div>`;
    })
    .join("");
  const html = `<div lang="en" style="margin:0 auto;max-width:560px;background:#fff;color:#313538;font:16px/1.5 Arial,sans-serif;overflow-wrap:anywhere">
    <div style="padding:24px 20px">
      <p style="margin:0;color:#1c2329;font-size:18px;font-weight:700">${SITE_NAME}</p>
      <h1 style="margin:8px 0 20px;font:400 16px/1.5 Arial,sans-serif;color:#313538">${intro}</h1>
      ${items}
      <div style="border-top:1px solid #e0e3e6;color:#5c6165;font-size:14px;padding-top:16px">
        <p style="margin:0 0 12px">${note}</p>
        <a style="${link};display:inline-block;padding:8px 16px 8px 0" href="${esc(links.manageHref)}">Manage alerts</a>
        <a style="${link};display:inline-block;padding:8px 0" href="${esc(links.unsubscribeHref)}">Unsubscribe</a>
        <p>For help, email ${SUPPORT_EMAIL}.</p>
      </div>
    </div>
  </div>`;
  return { subject, html, text };
}
