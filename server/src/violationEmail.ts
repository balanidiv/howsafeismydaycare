import { hhscRecordUrl, SUPPORT_EMAIL } from "./config.js";
import { parentRiskWord } from "./grade.js";
import { escapeHtml as esc } from "./html.js";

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
      return "License status changed";
    case "new_inspection":
      return "New inspection";
    case "facility_removed":
      return "No longer in Texas records";
    default:
      return "File update";
  }
}

type Violation = {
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

const link = "color:#125746;text-decoration:underline";
const button =
  "display:inline-block;padding:12px 18px;background:#125746;color:#fff;border-radius:8px;font-weight:600;text-decoration:none";

// Include the published standard. Inspection narratives can contain sensitive details.
export function renderViolationEmail(events: Violation[], links: EmailLinks) {
  const single = events.length === 1;
  const subject = single ? "New Texas daycare violation" : `${events.length} new Texas daycare violations`;
  const intro = single
    ? "We found a new violation at a daycare you follow."
    : `We found ${events.length} new violations in the Texas records you follow.`;
  const items = events
    .map((event) => {
      const payload = event.payload ?? {};
      const label = digestEventLabel("new_violation", payload);
      const standard = String(payload.standard_number_description || "").trim();
      const number = String(event.operation_number);
      const name = event.operation_name || `Daycare #${number}`;
      const record = esc(links.recordHref(number));
      const official = event.operation_id ? esc(hhscRecordUrl(String(event.operation_id))) : "";
      return `<div style="padding:20px 0;border-top:1px solid #d5e1dc">
      <h2 style="margin:0 0 10px;font:700 ${single ? 25 : 19}px/1.25 Arial,sans-serif;color:#163c34">${esc(name)}</h2>
      <strong>${esc(label)}</strong>
      ${standard ? `<p style="margin:4px 0 0">${esc(standard)}</p>` : ""}
      <p style="margin:16px 0 0"><a href="${record}" style="${single ? button : link}">View daycare record</a>
      ${official ? `<br><a href="${official}" style="${link};display:inline-block;margin-top:12px">Read the official Texas record</a>` : ""}</p>
    </div>`;
    })
    .join("");
  const html = `<div lang="en" style="margin:0 auto;max-width:560px;background:#fff;color:#243e37;font:16px/1.5 Arial,sans-serif;overflow-wrap:anywhere">
    <div style="padding:24px 20px">
      <p style="margin:0;color:#125746;font-size:18px;font-weight:700">SafeDaycares</p>
      <h1 style="margin:8px 0 20px;font:400 16px/1.5 Arial,sans-serif;color:#405b54">${intro}</h1>
      ${items}
      <div style="border-top:1px solid #d5e1dc;color:#465f58;font-size:14px;padding-top:16px">
        <p style="margin:0 0 12px">Texas may publish findings after an inspection. Check the state record for dates and corrections.</p>
        <a style="${link};display:inline-block;padding:8px 16px 8px 0" href="${esc(links.manageHref)}">Manage alerts</a>
        <a style="${link};display:inline-block;padding:8px 0" href="${esc(links.unsubscribeHref)}">Unsubscribe</a>
        <p>For help, email ${SUPPORT_EMAIL}. Unsubscribing from email does not cancel Plus.</p>
      </div>
    </div>
  </div>`;
  return { subject, html };
}
