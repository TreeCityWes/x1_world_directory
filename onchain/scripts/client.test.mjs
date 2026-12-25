import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { Protocol, packInputs } from "../client/src/chain.ts";
import { Sim, PHASE, botInput, lungeLane, DASH_BIT } from "../client/src/sim.ts";
import { read, verify, recall } from "../client/src/history.ts";
import { Chain, Live, connect } from "../client/src/net.ts";
import { TESTNET } from "../client/src/testnet.ts";
import { Input } from "../client/src/input.ts";

const game = () => Sim.load(readFileSync(new URL("../client/public/omb.wasm", import.meta.url)));
const player = Keypair.generate().publicKey;
const p = new Protocol(Keypair.generate().publicKey);
const id = player.toBase58();

test("testnet checks the network, program and scoreboard before offering wallet play", async () => {
  const chain = new Chain(TESTNET);
  const data = Buffer.alloc(832);
  data.write("OMBBRD01");
  const program = { executable: true };
  const board = { owner: chain.p.id, data };
  chain.c.getMultipleAccountsInfo = async () => [program, board];
  chain.c.getGenesisHash = async () => "wrong-cluster";
  await assert.rejects(chain.board(), /Unexpected testnet/);
  chain.c.getGenesisHash = async () => TESTNET.genesis;
  assert.deepEqual(await chain.board(), { runs: 0, kills: 0, ticks: 0, top: [] });
  program.executable = false;
  assert.equal(await chain.board(), null);
  program.executable = true;
  board.owner = player;
  await assert.rejects(chain.board(), /owner/);
  board.owner = chain.p.id;
  board.data.fill(0);
  await assert.rejects(chain.board(), /Unrecognized/);
});

test("wallet connection supports an injected X1 wallet and rejects an account change", async () => {
  let signed = 0;
  const provider = {
    connect: async () => ({ publicKey: player }),
    signTransaction: async (tx) => { signed++; return tx; },
  };
  const previous = globalThis.window;
  try {
    globalThis.window = { x1Wallet: {}, x1wallet: { solana: provider } };
    const wallet = await connect(TESTNET);
    assert.equal(wallet.local, false);
    assert(wallet.publicKey.equals(player));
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
  chain.c.getBalance = async () => 1e9;
  chain.c.getLatestBlockhash = async () => ({ blockhash: id });
  chain.c.getMinimumBalanceForRentExemption = async () => 16540480;
  chain.c.getFeeForMessage = async () => ({ value: 1003000 });
  const wallet = { publicKey: player, local: false, sign: () => assert.fail("wallet was asked to sign") };
  await assert.rejects(Live.start(chain, wallet, await game(), () => {}), /at least 1\.018 test XNT/);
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
    assert.throws(() => verify(g, read(bad, 5), entry), /incomplete/);
  }
  assert.throws(() => verify(g, read(ixs, 5), { ...entry, score: entry.score + 1 }), /incomplete/);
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
