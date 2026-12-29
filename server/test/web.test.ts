import assert from "node:assert/strict";
import http from "node:http";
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

function rawRequest(
  server: Server,
  opts: {
    method?: string;
    path: string;
    host: string;
    headers?: Record<string, string>;
    body?: string;
  }
): Promise<{ status: number; location?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: opts.path,
        method: opts.method || "GET",
        headers: { host: opts.host, ...(opts.headers || {}) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode || 0,
            location: res.headers.location,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

const okDb = {
  query: async () => ({ rows: [{ n: 1 }], rowCount: 1 }),
  connect: async () => ({
    query: async () => ({ rows: [], rowCount: 0 }),
    release: () => undefined,
  }),
};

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

test("GET /tx/:n serves a removed facility with a banner instead of 404", async () => {
  const db = {
    query: async (sql: string) => {
      if (sql.includes("FROM facilities") && sql.includes("operation_number")) {
        return {
          rows: [
            {
              operation_id: "95997",
              operation_number: "112236",
              operation_name: "Example Care",
              operation_type: "Licensed Center",
              operation_status: "Y",
              temporarily_closed: "NO",
              address_line: "1 Main",
              location_address: "1 Main Austin TX",
              city: "AUSTIN",
              county: "TRAVIS",
              zipcode: "78701",
              phone_number: null,
              total_capacity: "10",
              licensed_to_serve_ages: "Infant",
              hours_of_operation: null,
              days_of_operation: null,
              type_of_issuance: null,
              issuance_date: null,
              adverse_action: "NO",
              corrective_action: "NO",
              website_address: null,
              source_url: null,
              raw: { operation_status: "Y", temporarily_closed: "NO" },
              content_hash: "x",
              removed_from_source: true,
              last_seen: "2026-05-01T12:00:00.000Z",
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const app = createApp({ PUBLIC_BASE_URL: "http://127.0.0.1" }, { db: db as never });
  const server = await listen(app);
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/tx/112236`);
    const body = await res.text();
    assert.equal(res.status, 200);
    assert.match(body, /No longer in Texas records as of/);
    assert.match(body, /Last known record below/);
    assert.match(body, /g-closed/);
    assert.equal(body.includes("That operation number is not in the Texas snapshot"), false);
  } finally {
    await closeServer(server);
  }
});

test("GET /confirm is prefetch-safe and POST completes confirmation", async () => {
  const sqls: string[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      sqls.push(sql.replace(/\s+/g, " ").trim());
      if (sql.includes("pending_subscriptions") && sql.includes("SELECT")) {
        return { rowCount: 1, rows: [{ id: 1, email: "a@b.c", operation_number: "112236" }] };
      }
      if (sql.includes("FROM facilities")) {
        return {
          rows: [{ operation_number: "112236", operation_name: "Example", removed_from_source: false }],
        };
      }
      if (sql.includes("max(id)")) return { rows: [{ n: 0 }] };
      if (sql.includes("INSERT INTO subscribers")) return { rows: [{ id: 1 }] };
      return { rows: [], rowCount: 0 };
    },
  };
  const app = createApp(
    { PUBLIC_BASE_URL: "http://127.0.0.1", TOKEN_SECRET: "test-unsub-secret" },
    { db: db as never }
  );
  const server = await listen(app);
  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const getRes = await fetch(`${base}/confirm?token=abc`);
    const getBody = await getRes.text();
    assert.equal(getRes.status, 200);
    assert.match(getBody, /method="post"/i);
    assert.match(getBody, /Confirm subscription/);
    assert.equal(sqls.some((s) => /DELETE FROM pending_subscriptions/.test(s)), false);
    assert.equal(sqls.some((s) => /INSERT INTO subscribers/.test(s)), false);

    sqls.length = 0;
    const postRes = await fetch(`${base}/confirm`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "token=abc",
    });
    const postBody = await postRes.text();
    assert.equal(postRes.status, 200);
    assert.match(postBody, /Subscription confirmed/);
    assert.ok(sqls.some((s) => /INSERT INTO subscribers/.test(s)));
    assert.ok(sqls.some((s) => /DELETE FROM pending_subscriptions/.test(s)));
  } finally {
    await closeServer(server);
  }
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

const CANON_ENV = { PUBLIC_BASE_URL: "https://safedaycares.com" };
const OLD_HOST = "howsafeismydaycare-production.up.railway.app";

test("canonical host pass-through, www and railway.app redirect, health and mcp stay put", async () => {
  const app = createApp(CANON_ENV, { db: okDb as never });
  const server = await listen(app);
  try {
    const apex = await rawRequest(server, { path: "/about", host: "safedaycares.com" });
    assert.equal(apex.status, 200);
    assert.equal(apex.location, undefined);
    assert.match(apex.body, /Public records/);

    const www = await rawRequest(server, {
      path: "/tx/112236?notice=hi",
      host: "www.safedaycares.com",
    });
    assert.equal(www.status, 301);
    assert.equal(www.location, "https://safedaycares.com/tx/112236?notice=hi");

    const railway = await rawRequest(server, {
      path: "/tx/112236?notice=hi",
      host: OLD_HOST,
    });
    assert.equal(railway.status, 301);
    assert.equal(railway.location, "https://safedaycares.com/tx/112236?notice=hi");

    const post = await rawRequest(server, {
      method: "POST",
      path: "/tx/112236/subscribe",
      host: OLD_HOST,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "email=a@b.c",
    });
    assert.equal(post.status, 308);
    assert.equal(post.location, "https://safedaycares.com/tx/112236/subscribe");

    const health = await rawRequest(server, { path: "/health", host: OLD_HOST });
    assert.equal(health.status, 200);
    assert.equal(health.location, undefined);
    assert.match(health.body, /"ok":true/);

    const mcp = await rawRequest(server, {
      method: "POST",
      path: "/mcp",
      host: OLD_HOST,
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.ok(mcp.status < 300, `mcp status ${mcp.status}`);
    assert.equal(mcp.location, undefined);
    assert.equal(mcp.body.includes("jsonrpc") || mcp.body.includes("event:"), true);

    const unsubGet = await rawRequest(server, {
      path: "/unsubscribe?token=abc",
      host: OLD_HOST,
    });
    assert.equal(unsubGet.status, 301);
    assert.equal(unsubGet.location, "https://safedaycares.com/unsubscribe?token=abc");

    const unsubPost = await rawRequest(server, {
      method: "POST",
      path: "/unsubscribe",
      host: OLD_HOST,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "token=abc",
    });
    assert.ok(unsubPost.status < 300, `unsub POST status ${unsubPost.status}`);
    assert.equal(unsubPost.location, undefined);
    assert.match(unsubPost.body, /Unsubscribe/);
  } finally {
    await closeServer(server);
  }
});

function facilityRow(over: Record<string, unknown>) {
  return {
    operation_status: "Y",
    temporarily_closed: "NO",
    address_line: "1 Main",
    location_address: "1 Main",
    city: "AUSTIN",
    county: "TRAVIS",
    zipcode: "78701",
    phone_number: null,
    total_capacity: "10",
    licensed_to_serve_ages: "Infant",
    hours_of_operation: null,
    days_of_operation: null,
    type_of_issuance: null,
    issuance_date: null,
    adverse_action: "NO",
    corrective_action: "NO",
    website_address: null,
    source_url: null,
    raw: { operation_status: "Y", temporarily_closed: "NO" },
    content_hash: "x",
    removed_from_source: false,
    ...over,
  };
}

test("GET /tx/:n is operation_number only; /tx/id/:id 301s and does not collide", async () => {
  const southlake = facilityRow({
    operation_id: "1511645",
    operation_number: "999001",
    operation_name: "Southlake Montessori",
    operation_type: "Licensed Center",
  });
  const richardson = facilityRow({
    operation_id: "other-id",
    operation_number: "1511645",
    operation_name: "Richardson ISD Northlake Elementary",
    operation_type: "Licensed Center",
  });
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      const s = sql.replace(/\s+/g, " ");
      if (/WHERE operation_id = \$1/.test(s)) {
        return { rows: params[0] === southlake.operation_id ? [southlake] : [] };
      }
      if (/WHERE operation_number = \$1/.test(s)) {
        if (params[0] === richardson.operation_number) return { rows: [richardson] };
        if (params[0] === southlake.operation_number) return { rows: [southlake] };
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const app = createApp({ PUBLIC_BASE_URL: "http://127.0.0.1" }, { db: db as never });
  const server = await listen(app);
  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const byNumber = await fetch(`${base}/tx/1511645`);
    const byNumberBody = await byNumber.text();
    assert.equal(byNumber.status, 200);
    assert.match(byNumberBody, /Richardson ISD Northlake Elementary/);
    assert.equal(byNumberBody.includes("Southlake Montessori"), false);

    const byId = await fetch(`${base}/tx/id/1511645`, { redirect: "manual" });
    assert.equal(byId.status, 301);
    assert.equal(byId.headers.get("location"), "/tx/999001");

    const missing = await fetch(`${base}/tx/id/missing`);
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /operation id is not in the Texas snapshot/);
  } finally {
    await closeServer(server);
  }
});

test("host redirect is a no-op when PUBLIC_BASE_URL is unset", async () => {
  const app = createApp({}, { db: okDb as never });
  const server = await listen(app);
  try {
    const res = await rawRequest(server, { path: "/about", host: OLD_HOST });
    assert.equal(res.status, 200);
    assert.equal(res.location, undefined);
  } finally {
    await closeServer(server);
  }
});
