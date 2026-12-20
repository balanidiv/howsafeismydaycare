import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { paginateSoda, sodaHeaders, sodaPageUrl } from "../src/soda.js";

const fixtures = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/soda-pages.json"), "utf8")
);

test("sodaPageUrl sets limit, offset, where, order", () => {
  const url = sodaPageUrl({
    dataset: "bc5r-88dy",
    limit: 2,
    offset: 4,
    where: "upper(city)='AUSTIN'",
    order: "operation_id",
  });
  const parsed = new URL(url);
  assert.equal(parsed.pathname, "/resource/bc5r-88dy.json");
  assert.equal(parsed.searchParams.get("$limit"), "2");
  assert.equal(parsed.searchParams.get("$offset"), "4");
  assert.equal(parsed.searchParams.get("$where"), "upper(city)='AUSTIN'");
  assert.equal(parsed.searchParams.get("$order"), "operation_id");
});

test("sodaHeaders send optional app token", () => {
  const h = sodaHeaders("tok-1");
  assert.equal(h["X-App-Token"], "tok-1");
  assert.match(h["User-Agent"], /howsafeismydaycare/);
});

test("paginateSoda walks pages with crawl-delay and stops on a short page", async () => {
  const urls: string[] = [];
  const delays: number[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(url);
    const parsed = new URL(url);
    const offset = Number(parsed.searchParams.get("$offset"));
    const body = offset === 0 ? fixtures.page1 : offset === 2 ? fixtures.page2 : [];
    return { ok: true, status: 200, json: async () => body };
  };
  const rows = await paginateSoda({
    dataset: "bc5r-88dy",
    fetchImpl,
    delayMs: 1000,
    limit: 2,
    order: "operation_id",
    sleep: async (ms) => {
      delays.push(ms);
    },
  });
  assert.equal(rows.length, 3);
  assert.equal(rows[2].operation_id, "3");
  assert.equal(urls.length, 2);
  assert.equal(delays.length, 1);
  assert.equal(delays[0], 1000);
  assert.equal(new URL(urls[0]).searchParams.get("$offset"), "0");
  assert.equal(new URL(urls[1]).searchParams.get("$offset"), "2");
});

test("paginateSoda honors maxPages and app token", async () => {
  const tokens: Array<string | undefined> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    tokens.push(headers["X-App-Token"]);
    return { ok: true, status: 200, json: async () => fixtures.page1 };
  };
  const rows = await paginateSoda({
    dataset: "bc5r-88dy",
    fetchImpl,
    delayMs: 0,
    limit: 2,
    maxPages: 1,
    appToken: "abc",
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(tokens, ["abc"]);
});

test("paginateSoda throws on HTTP error", async () => {
  await assert.rejects(
    () =>
      paginateSoda({
        dataset: "bc5r-88dy",
        delayMs: 0,
        retries: 0,
        fetchImpl: async () => ({ ok: false, status: 404, json: async () => [] }),
      }),
    /404/
  );
});

test("paginateSoda retries 429 then throws", async () => {
  let calls = 0;
  const sleeps: number[] = [];
  await assert.rejects(
    () =>
      paginateSoda({
        dataset: "bc5r-88dy",
        delayMs: 0,
        retries: 3,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        fetchImpl: async () => {
          calls += 1;
          return { ok: false, status: 429, json: async () => [] };
        },
      }),
    /429/
  );
  assert.equal(calls, 4);
  assert.ok(sleeps.length >= 3);
});

test("paginateSoda does not retry 404", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      paginateSoda({
        dataset: "bc5r-88dy",
        delayMs: 0,
        retries: 3,
        sleep: async () => {
          assert.fail("should not backoff on 404");
        },
        fetchImpl: async () => {
          calls += 1;
          return { ok: false, status: 404, json: async () => [] };
        },
      }),
    /404/
  );
  assert.equal(calls, 1);
});
