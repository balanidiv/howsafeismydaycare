// Texas publishes yes/no flags. An adverse action can include a suspension,
// but the flag alone never identifies which action the state took.
const labels = {
  temporarily_closed: "Temporarily closed",
  inactive: "Listed as inactive",
  suspended: "License suspension",
  corrective_action: "New corrective action",
  adverse_action: "New adverse action",
};

type Change = keyof typeof labels;
type Row = Record<string, unknown>;
const normalized = (v: unknown) => String(v ?? "").trim().toUpperCase();
const yes = (v: unknown) => ["Y", "YES"].includes(normalized(v));
const suspended = (row: Row) =>
  [row.operation_status, row.adverse_action, row.type_of_issuance].some((value) =>
    /^(?:(?:EMERGENCY|INVOLUNTARY|LICENSE|PERMIT) )?SUSPEN(?:SION|DED)$/.test(normalized(value)),
  );

export function newStatusChanges(before: Row, after: Row): Change[] {
  const changes: Change[] = [];
  if (yes(after.temporarily_closed) && !yes(before.temporarily_closed))
    changes.push("temporarily_closed");
  if (normalized(after.operation_status) === "N" && normalized(before.operation_status) !== "N")
    changes.push("inactive");
  if (suspended(after) && !suspended(before)) changes.push("suspended");
  if (yes(after.corrective_action) && !yes(before.corrective_action)) changes.push("corrective_action");
  if (yes(after.adverse_action) && !yes(before.adverse_action) && !suspended(after))
    changes.push("adverse_action");
  return changes;
}

export function statusLabel(changes: unknown): string {
  if (!Array.isArray(changes)) return "License status changed";
  return Object.entries(labels)
    .filter(([key]) => changes.includes(key))
    .map(([, label]) => label)
    .join(" · ") || "License status changed";
}
