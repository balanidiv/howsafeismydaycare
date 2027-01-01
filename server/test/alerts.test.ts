import assert from "node:assert/strict";
import { test } from "node:test";
import { alertsConfigured, assertAlertSecrets, emailDailyCap } from "../src/config.js";
import { tokenSecret } from "../src/hash.js";
import { digestEventLabel, sendAlertDigest } from "../src/alerts.js";

test("alertsConfigured is false unless RESEND_API_KEY, ALERTS_FROM, and TOKEN_SECRET are set", () => {
  assert.equal(alertsConfigured({}), false);
  assert.equal(alertsConfigured({ RESEND_API_KEY: "re_x" }), false);
  assert.equal(alertsConfigured({ ALERTS_FROM: "alerts@example.com" }), false);
  assert.equal(alertsConfigured({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com" }), false);
  assert.equal(
    alertsConfigured({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com", TOKEN_SECRET: "s" }),
    true,
  );
});

test("TOKEN_SECRET is required when alerts are configured", () => {
  assert.throws(
    () => assertAlertSecrets({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com" }),
    /TOKEN_SECRET/,
  );
  assert.doesNotThrow(() =>
    assertAlertSecrets({
      RESEND_API_KEY: "re_x",
      ALERTS_FROM: "alerts@example.com",
      TOKEN_SECRET: "s",
    }),
  );
  assert.doesNotThrow(() => assertAlertSecrets({}));
  assert.equal(tokenSecret({ TOKEN_SECRET: "only-this" }), "only-this");
  assert.throws(
    () => tokenSecret({ RESEND_API_KEY: "re_x", ALERTS_FROM: "a@b.c", DATABASE_URL: "postgres://x" }),
    /TOKEN_SECRET/,
  );
});

test("digestEventLabel uses parent-facing copy", () => {
  assert.equal(digestEventLabel("new_violation", { standard_risk_level: "High" }), "New severe finding");
  assert.equal(
    digestEventLabel("new_violation", { standard_risk_level: "Medium" }),
    "New moderate finding",
  );
  assert.equal(digestEventLabel("violation_corrected"), "Finding corrected");
  assert.equal(digestEventLabel("license_status_changed"), "License status changed");
  assert.equal(digestEventLabel("new_inspection"), "New inspection");
  assert.equal(digestEventLabel("facility_removed"), "No longer in Texas records");
});

test("sendAlertDigest does not send when env is unset", async () => {
  let called = 0;
  const result = await sendAlertDigest({
    env: {},
    sendEmail: async () => {
      called += 1;
    },
  });
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "alerts_disabled");
  assert.equal(called, 0);
});

test("the daily email quota defaults to 100, allows a pause and rejects unsafe values", () => {
  assert.equal(emailDailyCap({}), 100);
  assert.equal(emailDailyCap({ EMAIL_DAILY_CAP: "0" }), 0);
  assert.equal(emailDailyCap({ EMAIL_DAILY_CAP: "125" }), 125);
  for (const value of ["-1", "4.5", "none", "1e9", "100000000000000000"]) {
    assert.throws(() => emailDailyCap({ EMAIL_DAILY_CAP: value }), /EMAIL_DAILY_CAP/);
  }
});

test("Resend receives an idempotency header outside the message body", async () => {
  const { defaultSendEmail } = await import("../src/alerts.js");
  const original = globalThis.fetch;
  try {
    let requests = 0;
    globalThis.fetch = async (url, init) => {
      requests++;
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(new Headers(init?.headers).get("Idempotency-Key"), "tx-violations/example");
      assert.ok(!String(init?.body).includes("tx-violations/example"));
      assert.equal(JSON.parse(String(init?.body)).reply_to, "support@safedaycares.com");
      assert.equal(JSON.parse(String(init?.body)).text, "Example in plain text");
      assert.deepEqual(JSON.parse(String(init?.body)).tags, [{ name: "application", value: "safe-daycares" }]);
      return Response.json({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    };
    const receipt = await defaultSendEmail({ RESEND_API_KEY: "test" })({
      idempotencyKey: "tx-violations/example",
      from: "alerts@example.org",
      to: "parent@example.org",
      subject: "Update",
      html: "Example",
      text: "Example in plain text",
    });
    assert.equal(receipt, "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794");
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("a successful HTTP status without a Resend receipt is not a successful send", async () => {
  const { defaultSendEmail } = await import("../src/alerts.js");
  const original = globalThis.fetch;
  const send = defaultSendEmail({ RESEND_API_KEY: "test" });
  try {
    for (const body of ["", "<html>error</html>", "null", "{}", '{"id":123}', '{"id":"  "}']) {
      globalThis.fetch = async () => new Response(body, { status: 200 });
      await assert.rejects(send({
        idempotencyKey: "tx-violations/receipt",
        from: "alerts@example.org",
        to: "parent@example.org",
        subject: "Update",
        html: "Example",
        text: "Example",
      }), /Resend.*message ID/);
    }
  } finally {
    globalThis.fetch = original;
  }
});
