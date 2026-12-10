import assert from "node:assert/strict";
import { test } from "node:test";
import { alertsConfigured, assertAlertSecrets } from "../src/config.js";
import { tokenSecret } from "../src/hash.js";
import { sendAlertDigest, startSubscribe } from "../src/alerts.js";

test("alertsConfigured is false unless both env vars are set", () => {
  assert.equal(alertsConfigured({}), false);
  assert.equal(alertsConfigured({ RESEND_API_KEY: "re_x" }), false);
  assert.equal(alertsConfigured({ ALERTS_FROM: "alerts@example.com" }), false);
  assert.equal(alertsConfigured({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com" }), true);
});

test("TOKEN_SECRET is required when alerts are configured", () => {
  assert.throws(
    () => assertAlertSecrets({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com" }),
    /TOKEN_SECRET/
  );
  assert.doesNotThrow(() =>
    assertAlertSecrets({
      RESEND_API_KEY: "re_x",
      ALERTS_FROM: "alerts@example.com",
      TOKEN_SECRET: "s",
    })
  );
  assert.doesNotThrow(() => assertAlertSecrets({}));
  assert.equal(tokenSecret({ TOKEN_SECRET: "only-this" }), "only-this");
  assert.throws(
    () => tokenSecret({ RESEND_API_KEY: "re_x", ALERTS_FROM: "a@b.c", DATABASE_URL: "postgres://x" }),
    /TOKEN_SECRET/
  );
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

test("startSubscribe does not send when env is unset", async () => {
  let called = 0;
  const result = await startSubscribe({
    email: "parent@example.com",
    operationNumber: "112236",
    env: { DATABASE_URL: "postgres://unused" },
    sendEmail: async () => {
      called += 1;
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "alerts_disabled");
  assert.equal(called, 0);
});
