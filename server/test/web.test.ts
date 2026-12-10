import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Server } from "node:http";
import { CRON_SCHEDULE } from "../src/config.js";
import { errorMiddleware } from "../src/http.js";
import { noticeText, subscribeNoticeCode } from "../src/notices.js";
import { clientIp } from "../src/rateLimit.js";
import { createApp } from "../src/web.js";
import { unsubscribeToken } from "../src/hash.js";

function listen(app: ReturnType<typeof createApp>): Promise<Server> {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

test("cron default is 11:00 UTC", () => {
  assert.equal(CRON_SCHEDULE, "0 11 * * *");
});

test("createApp fails fast without TOKEN_SECRET when alerts are configured", () => {
  assert.throws(
    () => createApp({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com" }),
    /TOKEN_SECRET/
  );
});

test("notice codes are a closed set", () => {
  assert.equal(noticeText("confirm_sent"), "Check your email to confirm alerts.");
  assert.equal(noticeText("<script>alert(1)</script>"), "");
  assert.equal(noticeText("not-a-code"), "");
  assert.equal(subscribeNoticeCode("daily_cap"), "daily_cap");
  assert.equal(subscribeNoticeCode("mystery"), "subscribe_failed");
});

test("clientIp uses req.ip not X-Forwarded-For", () => {
  assert.equal(clientIp({ ip: "10.0.0.9" }), "10.0.0.9");
  assert.equal(
    clientIp({
      ip: "10.0.0.9",
      socket: { remoteAddress: "127.0.0.1" },
    }),
    "10.0.0.9"
  );
});

test("unsubscribe token is stable per subscriber", () => {
  const a = unsubscribeToken(7, "secret");
  const b = unsubscribeToken(7, "secret");
  const c = unsubscribeToken(8, "secret");
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("error middleware returns a generic MCP JSON 500", () => {
  const res: {
    headersSent: boolean;
    statusCode: number;
    body: string;
    status: (n: number) => unknown;
    json: (obj: unknown) => unknown;
    type: () => unknown;
    send: () => unknown;
  } = {
    headersSent: false,
    statusCode: 0,
    body: "",
    status(n) {
      this.statusCode = n;
      return this;
    },
    json(obj) {
      this.body = JSON.stringify(obj);
      return this;
    },
    type() {
      return this;
    },
    send() {
      return this;
    },
  };
  errorMiddleware(
    new Error("secret-db-blip"),
    { path: "/mcp" } as never,
    res as never,
    () => undefined
  );
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.includes("secret-db-blip"), false);
  assert.match(res.body, /Internal server error/);
});

test("a throwing query returns generic 500 and the process stays up", async () => {
  const db = {
    query: async () => {
      throw new Error("secret-db-blip");
    },
  };
  const app = createApp({ PUBLIC_BASE_URL: "http://127.0.0.1" }, { db: db as never });
  const server = await listen(app);
  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const first = await fetch(`${base}/tx/112236`);
    const firstBody = await first.text();
    assert.equal(first.status, 500);
    assert.equal(firstBody.includes("secret-db-blip"), false);
    assert.match(firstBody, /Please try again/);

    const home = await fetch(base + "/");
    const homeBody = await home.text();
    assert.equal(home.status, 500);
    assert.equal(homeBody.includes("secret-db-blip"), false);

    const mcp = await fetch(base + "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const mcpBody = await mcp.text();
    assert.equal(mcpBody.includes("secret-db-blip"), false);
    if (mcp.status === 500) assert.match(mcpBody, /Internal server error/);

    const second = await fetch(`${base}/tx/112236`);
    assert.equal(second.status, 500);
    assert.equal(server.listening, true);
  } finally {
    await closeServer(server);
  }
});
