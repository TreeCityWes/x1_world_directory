import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { Protocol, packInputs } from "../client/src/chain.ts";
import { Sim, PHASE, botInput, lungeLane, DASH_BIT } from "../client/src/sim.ts";
import { read, verify, recall } from "../client/src/history.ts";
import { Chain, Live, Practice, Rush, dailySeed, utcDay, connect } from "../client/src/net.ts";
import { TESTNET } from "../client/src/testnet.ts";
import { MAINNET, TEST_AUTHORITY, mainnetConfig, mainnetPayer, checkStartPermission, selectNetwork, programDataAddress, verifiedBoard } from "../client/src/release.ts";
import { SESSION_BUDGET, WAVE_BUDGET, WALLET_FEE_LIMIT, quoteRun, openingReview, xnt } from "../client/src/fees.ts";
import { Input } from "../client/src/input.ts";
import { Settlement, confirmedFees } from "../client/src/settlement.ts";

const game = () => Sim.load(readFileSync(new URL("../client/public/omb.wasm", import.meta.url)));
const player = Keypair.generate().publicKey;
const p = new Protocol(Keypair.generate().publicKey);
const id = player.toBase58();

const env = { OMB_MAINNET_MODE: "live", OMB_MAINNET_PROGRAM: p.id.toBase58(), OMB_MAINNET_AUTHORITY: id };

test("a URL cannot turn on mainnet, change endpoints or enable a local signer remotely", () => {
  assert.equal(mainnetConfig({}), null);
  assert.equal(selectNetwork(null, false, id, null), TESTNET);
  for (const request of ["mainnet", "local", "practice", "https://invalid"])
    assert.equal(selectNetwork(request, false, id, null).program, null);
  const deployment = mainnetConfig({ ...env, RPC: "https://invalid" });
  assert.equal(selectNetwork(null, false, null, deployment).rpc, MAINNET.rpc);
  assert.equal(selectNetwork("testnet", false, null, deployment), TESTNET);
  assert.equal(selectNetwork("mainnet", true, id, deployment).faucet, false);
  for (const invalid of [{ OMB_MAINNET_MODE: "yes" }, { OMB_MAINNET_PROGRAM: "" },
    { OMB_MAINNET_PROGRAM: TESTNET.program }, { OMB_MAINNET_AUTHORITY: TEST_AUTHORITY },
    { OMB_MAINNET_ORIGIN: "https://old.vercel.app" }, { OMB_MAINNET_AUTHORITY: env.OMB_MAINNET_PROGRAM },
    { OMB_MAINNET_AUTHORITY: JSON.stringify([1,2,3]) }])
    assert.throws(() => mainnetConfig({ ...env, ...invalid }));
  for (const key of [undefined, TESTNET.program, TEST_AUTHORITY, id, p.id.toBase58()])
    assert.throws(() => mainnetPayer(deployment, key));
  const payer = Keypair.generate().publicKey;
  assert(mainnetPayer(deployment, payer.toBase58()).equals(payer));
});

test("older deployment URLs cannot authorize a wallet start", async () => {
  globalThis.location = { origin: "https://old.vercel.app" };
  try { await assert.rejects(checkStartPermission(mainnetConfig(env)), /Open https/); }
  finally { delete globalThis.location; }
});

test("mainnet rejects an unexpected genesis, program owner, authority or binary", async () => {
  const net = mainnetConfig(env);
  const owner = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
  const program = { executable: true, owner,
    data: Buffer.concat([Buffer.of(2, 0, 0, 0), programDataAddress(p.id).toBuffer()]) };
  const data = { executable: false, owner, data: Buffer.alloc(129693) };
  data.data[0] = 3;
  data.data[12] = 1;
  const c = { getGenesisHash: async () => TESTNET.genesis, getMultipleAccountsInfo: async () => [program, data, null] };
  await assert.rejects(verifiedBoard(c, net), /network/);
  c.getGenesisHash = async () => MAINNET.genesis;
  program.owner = player;
  await assert.rejects(verifiedBoard(c, net), /executable/);
  program.owner = owner;
  await assert.rejects(verifiedBoard(c, net), /authority/);
  data.data.set(player.toBytes(), 13);
  await assert.rejects(verifiedBoard(c, net), /release/);
});

test("the run quote separates refundable rent, network fees and the recovery reserve", () => {
  const quote = quoteRun(1004500, 16540480, 1056640, 650240);
  assert.equal(quote.total, SESSION_BUDGET + 16540480 + 1004500);
  assert.equal(quote.reserve, 650240 + WALLET_FEE_LIMIT);
  assert.equal(openingReview(true, id, quote).total, "0.51754498 XNT upfront");
  assert.match(openingReview(false, id, quote).total, /test XNT upfront/);
  assert.equal(xnt(0), "0");
  assert.equal(xnt(1), "0.000000001");
  for (const fee of [null, -1, 0, 0.5, WALLET_FEE_LIMIT + 1])
    assert.throws(() => quoteRun(fee, 16540480, 1056640, 650240));
  assert.throws(() => quoteRun(1004500, 16540480, SESSION_BUDGET - WAVE_BUDGET + 1, 650240));
});

test("recovery mode blocks new runs and review cannot be bypassed or silently repriced", async () => {
  const g = await game();
  const wallet = { publicKey: player, local: false, sign: () => assert.fail("unexpected signature") };
  const paused = new Chain(mainnetConfig({ ...env, OMB_MAINNET_MODE: "recover" }));
  await assert.rejects(Live.start(paused, wallet, g, () => {}), /paused/);
  const ch = new Chain(mainnetConfig(env));
  ch.pending = async () => null;
  ch.board = async () => ({ top: [] });
  ch.allowStart = async () => {};
  ch.c.getLatestBlockhash = async () => ({ blockhash: id, lastValidBlockHeight: 123 });
  ch.c.getBalance = async () => 1e9;
  ch.c.getMinimumBalanceForRentExemption = async () => 1000000;
  let fee = 1000000;
  ch.c.getFeeForMessage = async () => ({ value: fee });
  ch.c.sendRawTransaction = async () => assert.fail("unexpected submission");
  const start = (approve) => Live.start(ch, wallet, g, () => {}, approve);
  await assert.rejects(start(), { name: "AbortError" });
  await assert.rejects(start(async () => false), { name: "AbortError" });
  await assert.rejects(start(async () => { fee++; return true; }), /costs changed/);
  wallet.sign = async (tx) => { tx.recentBlockhash = p.id.toBase58(); return tx; };
  await assert.rejects(start(async () => true), /changed the transaction/);
});

test("testnet rejects the wrong network and an unverified program even when the board looks valid", async () => {
  const chain = new Chain(TESTNET);
  const data = Buffer.alloc(832);
  data.write("OMBBRD01");
  const program = { executable: true, owner: player };
  const board = { owner: chain.p.id, data };
  chain.c.getMultipleAccountsInfo = async () => [program, null, board];
  chain.c.getGenesisHash = async () => "wrong-cluster";
  await assert.rejects(chain.board(), /Unexpected testnet/);
  chain.c.getGenesisHash = async () => TESTNET.genesis;
  await assert.rejects(chain.board(), /executable/);
  await assert.rejects(chain.board(true), /executable/);
  assert.deepEqual(Protocol.readBoard(data), { runs: 0, kills: 0, ticks: 0, top: [] });
  assert.throws(() => Protocol.readBoard(data.fill(0)), /Unrecognized/);
  const run = Buffer.alloc(3128);
  run.write("OMBRUN01");
  run.writeBigUInt64LE(257n, 120);
  assert.throws(() => Protocol.readRun(run), /funding/);
});

test("wallet connection supports an injected X1 wallet and rejects an account change", async () => {
  let signed = 0;
  const listeners = new Map();
  const provider = {
    on: (name, listener) => listeners.set(name, listener),
    removeListener: (name, listener) => { if (listeners.get(name) === listener) listeners.delete(name); },
    connect: async () => ({ publicKey: player }),
    signTransaction: async (tx) => { signed++; return tx; },
  };
  const previous = globalThis.window;
  try {
    globalThis.window = { x1Wallet: {}, x1wallet: { solana: provider } };
    const wallet = await connect(TESTNET);
    assert.equal(wallet.local, false);
    assert(wallet.publicKey.equals(player));
    let warnings = 0;
    const stop = wallet.watchAccount(() => warnings++);
    try {
      listeners.get("accountChanged")(player);
      assert.equal(warnings, 0);
      listeners.get("accountChanged")(p.id);
      listeners.get("disconnect")();
      assert.equal(warnings, 1);
    } finally { stop(); }
    assert.equal(listeners.size, 0);
    await wallet.sign({});
    provider.publicKey = Keypair.generate().publicKey;
    assert.throws(() => wallet.sign({}), /account changed/);
    assert.equal(signed, 1);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test("an underfunded testnet wallet is stopped before a signature is requested", async () => {
  const chain = new Chain(TESTNET);
  chain.pending = async () => null;
  chain.c.getBalance = async () => 0.5e9;
  chain.c.getLatestBlockhash = async () => ({ blockhash: id, lastValidBlockHeight: 123 });
  chain.c.getMinimumBalanceForRentExemption = async (n) => n === 0 ? 650240 : n === 80 ? 1056640 : 16540480;
  chain.c.getFeeForMessage = async () => ({ value: 1003000 });
  const wallet = { publicKey: player, local: false, sign: () => assert.fail("wallet was asked to sign") };
  await assert.rejects(Live.start(chain, wallet, await game(), () => {}), /at least 0\.52019372 test XNT/);
});

test("public receipts survive reloads until confirmed or expired, isolated by network, program and player", async () => {
  const store = new Map(), previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const session = p.id, signature = "1".repeat(64), scope = TESTNET.genesis + "." + TESTNET.program;
  const receipt = () => new Settlement(scope);
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: key => store.get(key), setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key),
    } });
    let status = null, height = 5;
    const rpc = { getSignatureStatuses: async () => ({ value: [status] }),
      getBlockHeight: async () => height, getSlot: async () => 24, getBalance: async () => 500 };
    const read = async () => null;
    const start = { player, session, kind: "start" }, close = { ...start, kind: "close" };
    receipt().remember(start, signature, 10);
    assert.deepEqual(JSON.parse([...store.values()][0]), { signature, session: session.toBase58(), expiry: 10, kind: "start" });
    assert.equal(await new Settlement("other").reconcile(rpc, player, read), null);
    assert.equal(await receipt().reconcile(rpc, session, read), null);
    await assert.rejects(receipt().reconcile(rpc, player, read), /pending/);
    assert.throws(() => receipt().remember(start, signature, 10), /pending/);
    status = { confirmationStatus: "confirmed", slot: 21, err: null };
    await assert.rejects(receipt().reconcile(rpc, player, read), /pending/);
    await receipt().reconcile(rpc, player, async slot => { assert.equal(slot, 21); return { session }; });
    assert.equal(store.size, 0);
    receipt().remember(close, signature, 10);
    await assert.rejects(receipt().reconcile(rpc, player, async () => ({ session })), /pending/);
    assert.equal(await receipt().reconcile(rpc, player, read), null);
    receipt().remember(start, signature, 10);
    status = null;
    height = 11;
    await receipt().reconcile(rpc, player, async slot => { assert.equal(slot, 24); return null; });
    assert.equal(store.size, 0);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw Error("blocked"); } });
    assert.throws(() => receipt().remember(start, signature, 10), /storage/);
    receipt().remember(close, signature, 11);
    await assert.rejects(receipt().reconcile(rpc, player, read), /pending/);
    height++;
    await receipt().reconcile(rpc, player, read);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});

test("damaged local receipts allow recovery of a chain-checked session only", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const rpc = { getSlot: async commitment => { assert.equal(commitment, "finalized"); return 53; } };
  const close = { player, session: p.id, kind: "close" }, signature = "1".repeat(64);
  try {
    for (let raw of ["{", "{}", "null", ""]) {
      const receipts = new Settlement("corrupt");
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
        getItem: () => raw, setItem: (_, value) => { raw = value; }, removeItem: () => { raw = null; },
      } });
      await assert.rejects(receipts.reconcile(rpc, player, async () => null), /damaged/);
      assert.throws(() => receipts.remember(close, signature, 100), /damaged/);
      const prior = await receipts.reconcile(rpc, player, async slot => {
        assert.equal(slot, 53);
        return { session: p.id };
      });
      assert(prior.session.equals(p.id));
      assert.throws(() => receipts.remember({ ...close, kind: "start" }, signature, 100), /damaged/);
      assert.throws(() => receipts.remember({ ...close, session: player }, signature, 100), /damaged/);
      receipts.remember(close, signature, 100);
      assert.throws(() => receipts.remember(close, signature, 100), /pending/);
      receipts.clear(player, signature);
      assert.equal(raw, null);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});

test("paid recovery stops on changed account state, shortfall or a changed fee", async () => {
  const ch = new Chain(mainnetConfig(env)), session = p.id;
  const game = new Uint8Array(3000);
  game[41] = PHASE.FIGHT;
  const prior = { session, funded: true, rent: 123, targetSlot: 1, game };
  const wallet = { publicKey: player, local: false, sign: () => assert.fail("unexpected signature") };
  let fee = 1000, balance = 0;
  ch.pending = async () => prior;
  ch.board = async () => null;
  ch.c.getBalance = async key => key.equals(player) ? balance : SESSION_BUDGET;
  ch.c.getLatestBlockhash = async () => ({ blockhash: id, lastValidBlockHeight: 10 });
  ch.c.getMinimumBalanceForRentExemption = async () => 1000;
  ch.c.getFeeForMessage = async () => ({ value: fee });
  await assert.rejects(Live.recover(ch, wallet, prior), /needs .*more XNT/);
  balance = 1e9;
  await assert.rejects(Live.recover(ch, wallet, prior, async () => { fee++; return true; }), /fee changed/);
  ch.pending = async () => ({ ...prior, game: game.slice().fill(1) });
  await assert.rejects(Live.recover(ch, wallet, prior, async () => true), /run changed/);
  fee = WALLET_FEE_LIMIT + 1;
  await assert.rejects(Live.recover(ch, wallet, prior), /limit/);
});

test("confirmed totals count every session fee up to close and reject an inconsistent payer", async () => {
  const rpc = { getTransaction: async sig => ({
    meta: { fee: sig === "open" ? 5 : 9, preBalances: [SESSION_BUDGET - 175], postBalances: [0] },
    transaction: { message: { getAccountKeys: () => ({ get: () => player }) } },
  }) };
  assert.equal(await confirmedFees(rpc, "open", "close", player, SESSION_BUDGET), 189);
  assert(Number.isNaN(await confirmedFees(rpc, "open", "close", p.id, SESSION_BUDGET)));
});

function recording(g) {
  const seed = Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0);
  const start = { op: 1, data: new Uint8Array(), slot: 10, logs: [new Uint8Array(16), new Uint8Array(32)] };
  g.init();
  g.deal(1, 0);
  const pick = (choice, target, slot) => ({
    op: 2,
    slot,
    data: p.pick(player, player, choice, target, g.cards).data.slice(1),
    logs: choice === 3 ? [] : [seed, seed],
  });
  const hand = pick(0, 12, 13);
  g.pick(0, 1, 0);
  const inputs = [];
  while (g.phase === PHASE.FIGHT) {
    const m = botInput(g, 1.6);
    inputs.push(m);
    g.step(m);
  }
  assert(g.bank());
  const entry = {
    player: id,
    slot: 18,
    score: g.score,
    hearts: g.hearts,
    wave: g.wave,
    bestCombo: g.bestCombo,
    kills: g.kills,
    build: g.ups.slice(),
  };
  return {
    ixs: [
      start,
      hand,
      { op: 3, data: packInputs(0, inputs), logs: [], slot: 14 },
      pick(3, 16, 17),
      { op: 4, slot: 18, data: new Uint8Array(), logs: [] },
    ],
    entry,
  };
}

test("history requires all seeds, inputs, the bank and the published result", async () => {
  const g = await game();
  const { ixs, entry } = recording(g);
  verify(g, read(ixs, 5), entry);
  for (const change of [
    (a) => a[0].logs.pop(),
    (a) => a[1].logs.pop(),
    (a) => (a[1].data[9] ^= 128),
    (a) => a[2].data[0]++,
    (a) => (a[2].data[4] = 0),
    (a) => a[3].data[1]++,
    (a) => a.splice(3, 1),
    (a) => a.pop(),
  ]) {
    const bad = structuredClone(ixs);
    change(bad);
    assert.throws(() => verify(g, read(bad, 5), entry), /incomplete|does not match/);
  }
  assert.throws(() => verify(g, read(ixs, 5), { ...entry, score: entry.score + 1 }), /does not match/);
});

test("recall passes 8,000 newer signatures, filters foreign logs and supports cancellation", async () => {
  const g = await game();
  const { ixs, entry } = recording(g);
  const run = p.run(player),
    keys = [p.id, player, run],
    enc = (b) => Buffer.from(b).toString("base64");
  let page = 0,
    reads = 0;
  const c = {
    async getSignaturesForAddress(k, { limit }) {
      assert(run.equals(k));
      page++;
      if (page <= 41) return Array.from({ length: limit }, (_, i) => ({ slot: 500, signature: page + "-" + i }));
      return ixs.map(({ slot }, i) => ({ slot, signature: String(i) })).reverse();
    },
    async getTransaction(sig) {
      reads++;
      const x = ixs[Number(sig)];
      const logs = [
        "Program " + id + " invoke [1]",
        "Program data: AAAA",
        "Program " + id + " success",
        "Program " + p.id + " invoke [1]",
      ];
      if (x.logs.length) logs.push("Program data: " + x.logs.map(enc).join(" "));
      logs.push("Program " + p.id + " success");
      return {
        slot: x.slot,
        meta: { logMessages: logs },
        transaction: {
          message: {
            getAccountKeys: () => ({ get: (i) => keys[i] }),
            compiledInstructions: [
              { programIdIndex: 0, accountKeyIndexes: [1, 2], data: Uint8Array.of(x.op, ...x.data) },
            ],
          },
        },
      };
    },
  };
  const tape = await recall(c, p, entry);
  assert.equal(page, 42);
  assert.equal(reads, 5);
  verify(g, tape, entry);
  await assert.rejects(recall(c, p, entry, undefined, AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(recall({ getSignaturesForAddress: async () => [] }, p, entry), /whole run/);
  const board = Buffer.alloc(832);
  board.write("OMBBRD01");
  assert.deepEqual(Protocol.readBoard(board).top, []);
});

test("one queued reversal fires exactly once on every tick of every dash length", () => {
  const input = Object.create(Input.prototype);
  input.move = () => null;
  input.onDash = () => {};
  for (let level = 0; level < 4; level++)
    for (let press = 1; press <= 5 + level; press++) {
      const g = { hi: 0, charges: 0, dashT: press };
      input.press({ x: -1, z: 0 });
      for (; g.dashT > 0; g.dashT--) assert.equal(input.sample(g), 0);
      g.charges = 1;
      assert.equal(input.sample(g), 17 | DASH_BIT);
      assert.equal(input.sample(g), 0);
    }
});

test("warning capsules include the full movement and contact radius at every angle", () => {
  for (const level of [0, 1, 2, 3])
    for (let i = 0; i < 32; i++) {
      const theta = (i * Math.PI) / 16;
      const x = Math.round(1000 * Math.cos(theta)) / 1024,
        y = Math.round(1000 * Math.sin(theta)) / 1024;
      const lane = lungeLane(x, y, level);
      const end = (level > 1 ? 12 : 8) * Math.hypot(x, y);
      const contains = (along, side) =>
        Math.hypot(Math.max(0, Math.abs(along - lane.midpoint) - lane.halfLength + lane.radius), side) <=
        lane.radius;
      assert(contains(end + 1100 / 1024 - 0.001, 0));
      assert(!contains(end + 1100 / 1024 + 0.001, 0));
      assert(contains(end / 2, 1));
      assert(!contains(end / 2, 1.08));
      assert.equal(contains(10.5, 0), level >= 2);
    }
});

test("lost transport stops after four attempts, resume only acknowledges confirmed ticks", async () => {
  const g = await game();
  g.init();
  g.deal(1, 0);
  g.pick(0);
  let attempts = 0;
  const key = Keypair.generate(),
    a = { session: key.publicKey, waveSlot: 10, game: g.bytes.slice() };
  const ch = {
    p,
    pending: async () => a,
    c: { getSlot: async () => 10 },
    send: async () => {
      attempts++;
      throw Error("offline");
    },
  };
  const r = new Live(ch, { publicKey: player }, g, key);
  r.waveSlot = 10;
  for (let i = 0; i < 40; i++) r.push(0, 1);
  await assert.rejects(r.settle());
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(attempts, 4);
  assert.equal(r.stats.state, "lost");
  assert.equal(r.stats.proven, 0);
  new DataView(a.game.buffer).setUint32(12, 15, true);
  await r.resume(true);
  assert.equal(r.stats.proven, 15);
  assert.equal(r.queue.length, 25);
  a.game[41] = PHASE.DEAD;
  a.game[58] = 6;
  await r.resume();
  assert.equal(r.stats.proven, 15);
  assert.equal(g.phase, PHASE.DEAD);
  assert.match(r.stats.note, /too late/);
  assert.equal(attempts, 4);
});

test("low fee balance prevents another wave and leaves the bank path available", async () => {
  const g = await game(),
    key = Keypair.generate();
  g.init();
  const a = { session: key.publicKey, game: g.bytes.slice() };
  a.game[40] = 1;
  let sent = 0;
  const r = new Live(
    {
      p,
      pending: async () => a,
      send: async () => {
        sent++;
        a.game[41] = PHASE.BANKED;
      },
    },
    { publicKey: player },
    g,
    key,
  );
  r.available = 0.29e9;
  assert(r.needsFuel);
  await assert.rejects(r.pick(0), /Bank/);
  assert.equal(sent, 0);
  await r.bank();
  assert.equal(g.phase, PHASE.BANKED);
  assert.equal(sent, 1);
});

test("daily practice uses UTC and reproduces the same simulation regardless of leaderboard", async () => {
  const day = utcDay(Date.parse("2026-12-25T23:59:59Z"));
  assert.equal(day + 1, utcDay(Date.parse("2026-12-26T00:00:00Z")));
  assert.notDeepEqual(dailySeed(day, 0, false), dailySeed(day + 1, 0, false));
  assert.notDeepEqual(dailySeed(day, 0, true), dailySeed(day, 0, false));
  const a = await game(), b = await game();
  const first = new Practice(a, undefined, day);
  const second = new Practice(b, new Uint8Array(16).fill(3), day);
  assert.equal(first.live, false);
  for (let wave = 0; wave < 4; wave++) {
    await first.deal();
    await second.deal();
    assert.deepEqual(a.cards, b.cards);
    await first.pick(1);
    await second.pick(1);
    assert.equal(a.phase, PHASE.FIGHT);
    while (a.phase === PHASE.FIGHT) {
      const input = botInput(a, 1.6);
      a.step(input);
      b.step(input);
    }
    assert.deepEqual(a.bytes, b.bytes);
    if (a.phase === PHASE.DEAD) break;
  }
});

test("Rush accepts a final-tick save, raises the target and caps at one minute", async () => {
  const g = await game();
  const rush = new Rush(g);
  await rush.deal();
  await rush.pick(0);
  assert.equal(rush.live, false);
  assert.equal(rush.seconds, 30);
  assert.equal(rush.credit(0), false);
  const clock = new DataView(g.bytes.buffer, g.bytes.byteOffset);
  clock.setUint32(12, 899, true);
  assert.equal(rush.seconds, 1);
  g.step(0);
  assert.equal(rush.ticksLeft, 0);
  assert.equal(rush.credit(4), true);
  assert.equal(rush.ticksLeft, 30);
  for (let i = 1; i < 30; i++) {
    const need = i < 8 ? 1 : i < 16 ? 2 : i < 24 ? 3 : 4;
    assert.equal(rush.target, need);
    assert.equal(rush.credit(need - 1), false);
    assert(rush.credit(need));
  }
  assert.equal(rush.target, 0);
  assert.equal(rush.credit(2), false);
  assert.equal(rush.bonus, 30);
  clock.setUint32(12, 1800, true);
  assert.equal(rush.seconds, 0);
});
