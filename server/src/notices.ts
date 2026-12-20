export const NOTICE: Record<string, string> = {
  confirm_sent: "Check your email to confirm alerts.",
  daily_cap: "Daily email cap reached. Try again tomorrow.",
  invalid_email: "That email address does not look valid.",
  rate_limited: "Too many subscription attempts. Try again later.",
  email_limited: "Too many subscription attempts for this address. Try again tomorrow.",
  subscribe_failed: "Could not start a subscription.",
  unknown_facility: "That operation number is not in the Texas snapshot.",
  removed_facility: "Alerts are unavailable because this facility is no longer in Texas records.",
};

export function noticeText(code: unknown): string {
  const key = String(code || "");
  return NOTICE[key] || "";
}

export function subscribeNoticeCode(reason?: string): string {
  if (!reason) return "confirm_sent";
  if (reason in NOTICE) return reason;
  return "subscribe_failed";
}
