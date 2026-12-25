import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import pg from "pg";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, base64 } from "@scure/base";

// Deliberately fixed loopback endpoints: this suite must never mutate a hosted
// database or another project's default Postgres port.
const db = new pg.Client({ connectionString: "postgres://postgres:x1world-local-only@127.0.0.1:55432/x1world" });
const REST = "http://127.0.0.1:55433";
const jwt = (role) => {
  const body = [JSON.stringify({ alg: "HS256", typ: "JWT" }), JSON.stringify({ role })].map(s => Buffer.from(s).toString("base64url")).join(".");
  return `${body}.${createHmac("sha256", "x1world-local-development-secret-not-for-deployment").update(body).digest("base64url")}`;
};
const secret = randomBytes(32);
const wallet = base58.encode(ed25519.getPublicKey(secret));
const rids = [];
let route, runRoute, nonceModule, scoreModule, messages;
let ip = 1;
const request = (body, method = "POST") => new Request("http://localhost/api/leaderboard", {
  method, headers: { "Content-Type": "application/json", "x-forwarded-for": `198.51.100.${ip++}` }, body: JSON.stringify(body),
});
beforeAll(async () => {
  await db.connect();
  process.env.POSTGREST_URL = REST;
  process.env.SUPABASE_SERVICE_ROLE_KEY = jwt("service_role");
  delete process.env.x1_world_new_SUPABASE_SERVICE_ROLE_KEY;
  route = await import("@/app/api/leaderboard/route");
  runRoute = await import("@/app/api/leaderboard/run/route");
  nonceModule = await import("@/lib/nonce");
  scoreModule = await import("@/lib/scoreFormula");
  messages = await import("@/lib/leaderboardMessage");
});
afterAll(async () => {
  await db.query("drop trigger if exists local_retry_test on public.leaderboard");
  await db.query("drop function if exists public.local_retry_test()");
  await db.query("delete from public.leaderboard where wallet = $1", [wallet]);
  await db.query("delete from public.run_claims where rid = any($1::text[])", [rids]);
  await db.end();
});
async function claim(world = "big", kills = 3) {
  const proof = await (await runRoute.POST(request({ difficulty: "normal", world }))).json();
  expect(proof.ok).not.toBe(false);
  rids.push(proof.rid);
  const stats = { t: 2, kills, damage: 50, captured: 0, win: false };
  const mutator = scoreModule.mutatorById(proof.mutatorId);
  const score = scoreModule.computeRunScore({ ...stats, difficulty: "normal", world, mutatorScoreMult: mutator.scoreMult, timeMult: mutator.timeMult });
  const sig = base64.encode(ed25519.sign(new TextEncoder().encode(messages.runSignMessage({ score, diff: "normal", stats, rid: proof.rid })), secret));
  return { kind: "sig", name: "Local Test", wallet, score, diff: "normal", stats, runToken: proof.token, sig };
}

it("uses real Postgres for signed wallet claims, world isolation, replay protection and deletion", async () => {
  const big = await claim();
  expect((await route.POST(request(big))).status).toBe(200);
  expect((await route.POST(request(big))).status).toBe(200);
  expect((await route.POST(request({ ...big, name: "Altered retry" }))).status).toBe(409);
  const classic = await claim("classic", 7);
  expect((await route.POST(request(classic))).status).toBe(200);
  for (const [world, expected] of [["big", big.score], ["classic", classic.score]]) {
    const board = await (await route.GET(new Request(`http://localhost/api/leaderboard?world=${world}&diff=normal`))).json();
    expect(board.persistent).toBe(true);
    expect(board.board.find(r => r.wallet === wallet)?.score).toBe(expected);
  }
  const ts = String(Date.now());
  const nonce = nonceModule.nonceFor(ts);
  const sig = base64.encode(ed25519.sign(new TextEncoder().encode(`x1.world · remove my entries · ${nonce}`), secret));
  expect((await route.DELETE(request({ wallet, ts, nonce, sig: "wrong" }, "DELETE"))).status).toBe(401);
  expect((await db.query("select * from public.leaderboard where wallet = $1", [wallet])).rows).toHaveLength(2);
  expect((await route.DELETE(request({ wallet, ts, nonce, sig }, "DELETE"))).status).toBe(200);
  expect((await db.query("select * from public.leaderboard where wallet = $1", [wallet])).rows).toHaveLength(0);
  // A receipt may still be acknowledged, but never resurrect a deleted row.
  expect((await route.POST(request(big))).status).toBe(200);
  expect((await db.query("select * from public.leaderboard where wallet = $1", [wallet])).rows).toHaveLength(0);
});

it("rolls back the receipt with a failed score write so the same signature can be retried", async () => {
  const body = await claim();
  await db.query(`create function public.local_retry_test() returns trigger language plpgsql as $$
    begin if NEW.wallet = TG_ARGV[0] then raise exception 'local test failure'; end if; return NEW; end $$`);
  // Wallet is a freshly generated base58 address, not user input.
  await db.query(`create trigger local_retry_test after insert on public.leaderboard for each row execute function public.local_retry_test('${wallet}')`);
  try { expect((await route.POST(request(body))).status).toBe(500); }
  finally { await db.query("drop trigger local_retry_test on public.leaderboard"); }
  expect((await db.query("select * from public.run_claims where rid = $1", [rids.at(-1)])).rows).toHaveLength(0);
  expect((await db.query("select * from public.leaderboard where wallet = $1", [wallet])).rows).toHaveLength(0);
  expect((await route.POST(request(body))).status).toBe(200);
});

it("recovers a lost acknowledgement after the real database has committed without writing twice", async () => {
  const body = await claim();
  const actualFetch = globalThis.fetch;
  const dropped = vi.spyOn(globalThis, "fetch").mockImplementation(async (...args) => {
    const response = await actualFetch(...args);
    if (String(args[0]).endsWith("/rpc/claim_score") && response.ok) {
      expect(await response.json()).toBe(true);
      throw new TypeError("test: connection lost after database commit");
    }
    return response;
  });
  try { expect((await route.POST(request(body))).status).toBe(500); }
  finally { dropped.mockRestore(); }
  expect((await db.query("select * from public.run_claims where rid = $1", [rids.at(-1)])).rows).toHaveLength(1);
  // Simulate a later rename. Retrying the old claim must not undo later work.
  await db.query("update public.leaderboard set name = 'Later name' where wallet = $1", [wallet]);
  expect((await route.POST(request(body))).status).toBe(200);
  expect((await db.query("select name from public.leaderboard where wallet = $1", [wallet])).rows.every(r => r.name === "Later name")).toBe(true);
  expect((await db.query("select * from public.run_claims where rid = $1", [rids.at(-1)])).rows).toHaveLength(1);
});

it("serializes concurrent best-score updates and acknowledges identical concurrent claims only once", async () => {
  const { recordClaim } = await import("@/lib/boardStore");
  const makeId = () => { const rid = randomBytes(8).toString("hex"); rids.push(rid); return rid; };
  const row = { name: "Concurrent", wallet, score: 900, world: "big", diff: "normal", txSig: "test-proof" };
  const rid = makeId();
  const results = await Promise.all([
    recordClaim(rid, "a".repeat(64), row), recordClaim(rid, "a".repeat(64), row),
    recordClaim(makeId(), "b".repeat(64), { ...row, score: 50, txSig: null }),
    recordClaim(makeId(), "c".repeat(64), { ...row, world: "classic", score: 10, txSig: null }),
  ]);
  expect(results).toEqual([true, true, true, true]);
  expect((await db.query("select * from public.run_claims where rid = $1", [rid])).rows).toHaveLength(1);
  expect((await db.query("select score, tx_sig from public.leaderboard where wallet=$1 and world='big'", [wallet])).rows).toEqual([{ score: 900, tx_sig: "test-proof" }]);
  expect(await recordClaim(rid, "d".repeat(64), row)).toBe(false);
  // A later equal-score unverified run cannot erase the existing proof.
  expect(await recordClaim(makeId(), "e".repeat(64), { ...row, txSig: null })).toBe(true);
  expect((await db.query("select tx_sig from public.leaderboard where wallet=$1 and world='big'", [wallet])).rows[0].tx_sig).toBe("test-proof");
  const legacyRid = makeId();
  await db.query("insert into public.run_claims(rid,wallet) values($1,$2)", [legacyRid, wallet]);
  expect(await recordClaim(legacyRid, "f".repeat(64), row)).toBe(false);
});

it("denies direct public reads/writes, verifies RLS and permits the server role", async () => {
  const tables = await db.query("select relname, relrowsecurity from pg_class where oid in ('public.leaderboard'::regclass, 'public.run_claims'::regclass)");
  expect(tables.rows).toHaveLength(2);
  expect(tables.rows.every(r => r.relrowsecurity)).toBe(true);
  expect((await db.query("select * from pg_policies where schemaname='public' and tablename in ('leaderboard','run_claims')")).rows).toHaveLength(0);
  for (const role of ["anon", "authenticated"]) {
    const privilege = await db.query("select has_function_privilege($1, 'public.claim_score(text,text,text,text,integer,text,text,text)', 'EXECUTE') as allowed", [role]);
    expect(privilege.rows[0].allowed).toBe(false);
    for (const table of ["leaderboard", "run_claims"]) {
      const headers = { Authorization: `Bearer ${jwt(role)}`, "Content-Type": "application/json" };
      const read = await fetch(`${REST}/${table}?select=*`, { headers });
      expect(read.status).toBe(role === "anon" ? 401 : 403);
      expect(await read.json()).toMatchObject({ code: "42501" });
      const write = await fetch(`${REST}/${table}`, { method: "POST", headers, body: JSON.stringify(table === "leaderboard"
        ? { member: "denied", name: "denied", wallet, score: 1, diff: "normal" } : { rid: "denied", wallet }) });
      expect(write.status).toBe(role === "anon" ? 401 : 403);
      expect(await write.json()).toMatchObject({ code: "42501" });
    }
  }
  const functionSecurity = await db.query("select prosecdef, proconfig from pg_proc where oid='public.claim_score(text,text,text,text,integer,text,text,text)'::regprocedure");
  expect(functionSecurity.rows[0].prosecdef).toBe(false);
  expect(functionSecurity.rows[0].proconfig).toContain('search_path=""');
  expect((await fetch(`${REST}/leaderboard?select=member`, { headers: { Authorization: `Bearer ${jwt("service_role")}` } })).status).toBe(200);
});

it("keeps hidden legacy rows private while retaining eligible signed scores and guest deletion", async () => {
  const deviceId = randomBytes(12).toString("hex");
  const guest = "d:" + deviceId;
  const hidden = "w:" + wallet + ":hard";
  await db.query("insert into public.leaderboard(member,name,wallet,score,diff,verified) values ($1,'Guest',$3,999999,'hard',true),($2,'Hidden',$3,999998,'hard',false)", [guest, hidden, wallet]);
  const res = await route.GET(new Request("http://localhost/api/leaderboard?world=classic&diff=hard"));
  expect(res.status).toBe(200);
  expect((await res.json()).board.some(r => r.wallet === wallet)).toBe(false);
  expect((await route.DELETE(request({ deviceId }, "DELETE"))).status).toBe(200);
  expect((await db.query("select member from public.leaderboard where member = any($1::text[])", [[guest, hidden]])).rows).toEqual([{ member: hidden }]);
});
