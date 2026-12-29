import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseUrl, sslForUrl } from "../src/db.js";

test("only the actual loopback host can use the local development connection", () => {
  assert.equal(sslForUrl("postgres://127.0.0.1/test"),false);
  assert.equal(sslForUrl("postgres://localhost/test"),false);
  assert.deepEqual(sslForUrl("postgres://localhost:pass@db.example/localhost"),{rejectUnauthorized:true});
  assert.deepEqual(sslForUrl("postgres://db.example/test","a\\nb"),{rejectUnauthorized:true,ca:"a\nb"});
});

test("connection URL options cannot replace the TLS trust settings", () => {
  const url=databaseUrl({DATABASE_URL:"postgres://db.example/test?sslmode=disable&application_name=hs"});
  assert.equal(new URL(url).searchParams.has("sslmode"),false);
  assert.equal(new URL(url).searchParams.get("application_name"),"hs");
  for(const opt of ["host=db.example","ssl=false","sslrootcert=example"]){
    assert.throws(()=>databaseUrl({DATABASE_URL:"postgres://localhost/test?"+opt}), /overrides/);
  }
});
