import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import http, { type Server } from "node:http";
import { CRON_SCHEDULE } from "../src/config.js";
import { errorMiddleware } from "../src/http.js";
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

test("the public styles share Ink across records, the directory, accounts and the grade guide", async () => {
  const server = await listen(createApp({}));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/styles.css`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") || "", /^text\/css/);
    const css = await res.text();
    const record = await (await fetch(`http://127.0.0.1:${port}/daycare.css`)).text();
    assert.ok(record.includes(".record-score"));
    for (const sheet of [record, css]) {
      for (const rule of [":root", "font-family: Allo", ".main-head", ".stamp", ".footer"]) {
        assert.ok(sheet.includes(rule), rule);
      }
      assert.equal(sheet.match(/@font-face/g)?.length, 1);
    }
    for (const selector of [".alert-hub", ".grade-guide", ".directory-grade", ".map-view", ".search-field"]) {
      assert.ok(css.includes(selector), selector);
    }
  } finally {
    await closeServer(server);
  }
});

test("the alerts page and browser fallback use the same cached Safe Daycares icon", async () => {
  const server = await listen(createApp({}));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const page = await (await fetch(base + "/alerts")).text();
    assert.match(page, /rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"/);
    for (const path of ["/favicon.svg", "/favicon.ico"]) {
      const icon = await fetch(base + path);
      assert.equal(icon.status, 200);
      assert.match(icon.headers.get("content-type") || "", /^image\/svg\+xml/);
      assert.match(icon.headers.get("cache-control") || "", /max-age=86400/);
      assert.match(await icon.text(), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^]*<path[^]*<\/svg>$/);
    }
  } finally {
    await closeServer(server);
  }
});

test("cron checks for new violations every 15 minutes", () => {
  assert.equal(CRON_SCHEDULE, "*/15 * * * *");
});

test("createApp fails fast without TOKEN_SECRET when alerts are configured", () => {
  assert.throws(
    () => createApp({ RESEND_API_KEY: "re_x", ALERTS_FROM: "alerts@example.com" }),
    /TOKEN_SECRET/
  );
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
    assert.match(body, /No longer in Texas records. Last seen/);
    assert.match(body, /Last known record below/);
    assert.match(body, /grade-tile/);
    assert.equal(body.includes("That operation number is not in the Texas snapshot"), false);
  } finally {
    await closeServer(server);
  }
});

test("public directory stays independent when Clerk is absent and old sign-in is retired",async()=>{
  const server=await listen(createApp({RESEND_API_KEY:"demo",ALERTS_FROM:"demo@example.com",TOKEN_SECRET:"demo"}));
  try {
    const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
    assert.match(await (await fetch(base+"/alerts")).text(),/coming soon/);
    for(const path of ["/confirm","/alerts/login","/tx/123/subscribe"])
      assert.equal((await fetch(base+path,{method:"POST"})).status,404);
  } finally { await closeServer(server); }
});

test("Clerk middleware directs signed-out parents back to the same daycare after sign-in",async()=>{
  const server=await listen(createApp({
    RESEND_API_KEY:"demo",ALERTS_FROM:"demo@example.com",TOKEN_SECRET:"demo",
    PUBLIC_BASE_URL:"https://app.example.com", CLERK_SIGN_IN_URL:"https://accounts.example.com/sign-in",
    CLERK_PUBLISHABLE_KEY:"pk_test_"+Buffer.from("test-example-11.clerk.accounts.dev$").toString("base64"),
    CLERK_SECRET_KEY:"sk_test_dummy"
  }));
  try {
    const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
    const page=await (await fetch(base+"/alerts?q=5909-%20667")).text();
    const href=page.match(/href="(https:\/\/accounts.example.com[^"]+)"/)?.[1];
    assert.ok(href);
    const target=new URL(new URL(href).searchParams.get("redirect_url")!);
    assert.equal(target.origin,"https://app.example.com");
    assert.equal(target.pathname,"/alerts");
    assert.equal(target.searchParams.get("q"),"5909- 667");
    assert.doesNotMatch(page,/name="email"|hs_session|checkout|upgrade|\$10|stripe/i);
    assert.match(page,/Free violation alerts/);
    assert.match(page,/Follow up to 5 daycares/);
  } finally { await closeServer(server); }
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

test("search looks ahead one row and loads history only for visible results", async () => {
  const rows = Array.from({ length: 41 }, (_, i) => ({
    operation_id: String(i + 1), operation_number: String(1000 + i),
    operation_name: "Sample " + (i + 1), raw: { operation_status: "Y" },
  }));
  const histories: string[][] = [];
  const db = {
    async query(sql: string, args: unknown[]) {
      if (sql.includes("FROM facilities")) {
        const [limit, offset] = args.slice(-2) as number[];
        assert.equal(limit, 41);
        return { rows: rows.slice(offset, offset + limit) };
      }
      histories.push(args[0] as string[]);
      return { rows: [] };
    },
  };
  const server = await listen(createApp({}, { db: db as never }));
  try {
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const first = await (await fetch(base + "/?q=Sample&page=-1")).text();
    assert.match(first, /Showing 1–40/);
    assert.match(first, /rel="next"/);
    assert.doesNotMatch(first, /Sample 41|rel="prev"/);
    assert.deepEqual(histories.map(ids => ids.length), [40, 40]);
    const last = await (await fetch(base + "/?q=Sample&page=2")).text();
    assert.match(last, /Result 41/);
    assert.match(last, /Sample 41/);
    assert.match(last, /rel="prev"/);
    assert.doesNotMatch(last, /rel="next"/);
    assert.deepEqual(histories.slice(2), [["41"], ["41"]]);
  } finally {
    await closeServer(server);
  }
});

test("readiness distinguishes a healthy process from a current Texas snapshot", async () => {
  const rows: Record<string, unknown>[] = [];
  const server = await listen(createApp({}, { db: {query: async () => ({ rows })} as never }));
  try {
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    assert.equal((await fetch(base + "/health")).status, 200);
    assert.equal((await fetch(base + "/ready")).status, 503);
    rows.push({ fresh: false, facilities_seen: 1, inspections_seen: 1, violations_seen: 1 });
    assert.equal((await fetch(base + "/ready")).status, 503);
    rows[0].fresh = true;
    assert.equal((await fetch(base + "/ready")).status, 200);
  } finally {
    await closeServer(server);
  }
});

test("support and policy pages describe free alerts without offering checkout", async () => {
  const server = await listen(createApp({ PUBLIC_BASE_URL: "https://safedaycares.com" }));
  try {
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    for (const path of ["/support", "/privacy", "/terms"]) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(html, /mailto:support@safedaycares\.com/);
      assert.match(html, /href="\/privacy"/);
      assert.match(html, /href="\/terms"/);
      assert.match(html, /href="\/support"/);
      assert.doesNotMatch(html, /\$10|upgrade|Safe ?Daycares Plus|buy\.stripe\.com|renew[s ]|billing\.stripe\.com/i);
      if (path !== "/privacy") {
        assert.match(html, /Follow up to 5 daycares for free/);
        assert.match(html, /Unsubscribe/);
      }
    }
    const alias = await fetch(base + "/alerts?q=112236", {
      headers: { "x-forwarded-host": "www.safedaycares.com" }, redirect: "manual",
    });
    assert.equal(alias.status, 308);
    assert.equal(alias.headers.get("location"), "https://safedaycares.com/alerts?q=112236");
  } finally {
    await closeServer(server);
  }
});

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

const CANON_ENV = { PUBLIC_BASE_URL: "https://safedaycares.com" };
const OLD_HOST = "howsafeismydaycare-production.up.railway.app";

test("canonical host pass-through, www and railway.app redirect, health and mcp stay put", async () => {
  const app = createApp(CANON_ENV, { db: okDb as never });
  const server = await listen(app);
  try {
    const apex = await rawRequest(server, { path: "/about", host: "safedaycares.com" });
    assert.equal(apex.status, 200);
    assert.equal(apex.location, undefined);
    assert.match(apex.body, /How daycare grades work/);

    const www = await rawRequest(server, {
      path: "/tx/112236?notice=hi",
      host: "www.safedaycares.com",
    });
    assert.equal(www.status, 308);
    assert.equal(www.location, "https://safedaycares.com/tx/112236?notice=hi");

    const railway = await rawRequest(server, {
      path: "/tx/112236?notice=hi",
      host: OLD_HOST,
    });
    assert.equal(railway.status, 308);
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
    assert.equal(unsubGet.status, 308);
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

function facilityRow<T extends Record<string, unknown>>(over: T) {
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
      if (/WHERE state='TX' AND operation_id = \$1/.test(s)) {
        return { rows: params[0] === southlake.operation_id ? [southlake] : [] };
      }
      if (/WHERE state='TX' AND operation_number = \$1/.test(s)) {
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

test("both aliases preserve path and query over HTTPS and POST callbacks avoid redirects", async () => {
  const server = await listen(createApp({ ...CANON_ENV, RAILWAY_ENVIRONMENT: "production" }, { db: okDb as never }));
  try {
    for (const host of ["www.safedaycares.com", "web-production-a4e513a9.up.railway.app"]) {
      const redirect = await rawRequest(server, { method: "HEAD", host, path: "/?q=Round%20Rock&page=2" });
      assert.equal(redirect.status, 308);
      assert.equal(redirect.location, "https://safedaycares.com/?q=Round%20Rock&page=2");
    }
    const home = await rawRequest(server, { host: "safedaycares.com", path: "/about", headers: { "x-forwarded-proto": "http" } });
    assert.equal(home.location, "https://safedaycares.com/about");
    for (const path of ["/hooks/stripe", "/hooks/clerk", "/ready", "/ready/alerts"]) {
      const check = await rawRequest(server, { host: OLD_HOST, path, method: path.startsWith("/hooks") ? "POST" : "GET" });
      assert.equal(check.location, undefined);
    }
    const address = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const resp = await fetch(address + "/terms", { headers: { "x-forwarded-host": "safedaycares.com", "x-forwarded-proto": "https" } });
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get("strict-transport-security"), "max-age=31536000");
    assert.match(await resp.text(), /rel="canonical" href="https:\/\/safedaycares\.com\/terms"/);
  } finally {
    await closeServer(server);
  }
});

test("nearby accepts explicit same-origin requests, limits lookups and never echoes a street", async () => {
  const origin = "https://example.org";
  let calls = 0;
  const addressFetch: typeof fetch = async () => {
    ++calls;
    if (calls === 2) throw new Error("private request address");
    return Response.json({ result: { addressMatches: calls === 1 ? [
      { addressComponents: {state: "TX"}, coordinates: {x: -97.743581, y: 30.27472} },
    ] : [] } });
  };
  const server = await listen(createApp({ PUBLIC_BASE_URL: origin }, { addressFetch }));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/nearby/address`;
  const post = (address: string, from = origin) => fetch(url, {
    method: "POST", headers: { origin: from, "Content-Type": "application/json" },
    body: JSON.stringify({address}),
  });
  const sample = "123 Example St, Austin TX";
  try {
    assert.equal((await post(sample, "https://elsewhere.test")).status,403);
    assert.equal((await post("example@example.com")).status,400);
    assert.equal((await post(sample.repeat(100))).status,413);
    assert.equal(calls,0);
    const point = await post(sample);
    assert.equal(point.status,200);
    assert.equal(point.headers.get("cache-control"),"no-store");
    assert.deepEqual(await point.json(),{point:[-97.74,30.27]});
    const unavailable = await post(sample);
    assert.equal(unavailable.status,503);
    assert.doesNotMatch(await unavailable.text(), /private|Example/);
    for (let i=0;i<7;i++) assert.equal((await post(sample)).status,422);
    const limit = await post(sample);
    assert.equal(limit.status,429);
    assert.ok(limit.headers.has("retry-after"));
    assert.equal(calls,9);
  } finally { await closeServer(server); }
});
