import { program, isLocal } from "./config.mjs";
/**
 * The core claim, tested: X1 replays a real run and lands on the same bytes.
 *   node scripts/replay-check.mjs [players=4] [maxWave=8] [ticksPerTx=150]
 * Plays bot runs against the local validator, checks every byte of on-chain game
 * state against the browser build after each wave, then reports compute and cost.
 */
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { Sim, PHASE, GAME_SIZE, botInput } from "../client/src/sim.ts";
import { Protocol, computeLimit, hashAt, SLOT_HASHES, RUN_HEADER } from "../client/src/chain.ts";

const [players = 4, maxWave = 8, chunk = 150] = process.argv.slice(2).map(Number);
const url = process.env.RPC ?? "http://127.0.0.1:8899";
if (!isLocal(url)) throw Error("this check only runs against a local validator");
const c = new Connection(url, "confirmed");
const P = new Protocol(new PublicKey(program));
const wasm = fs.readFileSync(new URL("../client/public/omb.wasm", import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(ixs, signers, capture) {
  const tx = new Transaction().add(...ixs);
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const { value } = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (value.err) throw Error(`tx failed: ${JSON.stringify(value.err)}`);
  const t = await c.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (capture) {
    const log = t?.meta?.logMessages.find(line => line.startsWith("Program data: "));
    if (!log) throw Error("Missing replay data");
    capture(...log.split(" ").slice(2).map(field => Buffer.from(field, "base64")));
  }
  return t?.meta?.computeUnitsConsumed ?? 0;
}
const fund = async (k, xnt) => {
  const s = await c.requestAirdrop(k, xnt * LAMPORTS_PER_SOL);
  const b = await c.getLatestBlockhash();
  await c.confirmTransaction({ signature: s, ...b }, "confirmed");
};

const rows = [];
let bytesChecked = 0;
async function play(n) {
  const player = Keypair.generate(),
    session = Keypair.generate(),
    run = P.run(player.publicKey);
  await Promise.all([fund(player.publicKey, 5), fund(session.publicKey, 5)]);
  const g = await Sim.load(wasm);
  const compare = async (step) => {
    const state = Protocol.readRun((await c.getAccountInfo(run)).data).game;
    if (!Buffer.from(g.bytes).equals(state)) throw Error("Browser and program differ after " + step);
    bytesChecked += GAME_SIZE;
  };
  const startCu = await send([P.start(player.publicKey, session.publicKey)], [player], shadow => g.init(shadow));
  await compare("start");
  let pickCu = 0;
  while (g.phase === PHASE.DRAFT && g.wave < maxWave) {
    // cards come from a block hash that did not exist while the wave was fought
    const { targetSlot } = Protocol.readRun((await c.getAccountInfo(run)).data);
    let hash;
    while (!(hash = hashAt((await c.getAccountInfo(SLOT_HASHES)).data, targetSlot))) await sleep(150);
    g.dealFromHash(hash, run.toBytes());
    const cards = g.cards;
    let fresh;
    pickCu = await send(
      [computeLimit(60000), P.pick(player.publicKey, session.publicKey, n % 3, targetSlot, cards)],
      [session],
      (_, seed) => { fresh = seed; },
    );
    const dealt = Protocol.readRun((await c.getAccountInfo(run)).data).game;
    const took = cards[n % 3],
      before = g.ups[took & 15];
    if (
      (took & 127) < 16 &&
      (took & 15) !== 14 &&
      dealt[68 + (took & 15)] !== Math.min(3, before + (took & 128 ? 2 : 1))
    )
      throw Error("X1 dealt different cards");
    if (!g.pick(n % 3, fresh.readInt32LE(), fresh.readInt32LE(4))) throw Error("Pick failed");
    await compare("pick");
    while (g.phase === PHASE.FIGHT) {
      const first = g.tick,
        inputs = [];
      let peak = 0,
        load = 0;
      while (inputs.length < chunk && g.phase === PHASE.FIGHT) {
        const i = botInput(g);
        g.step(i);
        inputs.push(i);
        peak = Math.max(peak, g.alive);
        load += g.hi;
      }
      const cu = await send(
        [computeLimit(1_400_000), P.advance(player.publicKey, session.publicKey, first, inputs)],
        [session],
      );
      rows.push({ wave: g.wave, ticks: inputs.length, cu, peak, load });
    }
    const onchain = Protocol.readRun((await c.getAccountInfo(run)).data).game;
    for (let i = 0; i < GAME_SIZE; i++)
      if (onchain[i] !== g.bytes[i])
        throw Error(`byte ${i} differs after wave ${g.wave}: X1 ${onchain[i]} browser ${g.bytes[i]}`);
    bytesChecked += GAME_SIZE;
  }
  if (g.phase === PHASE.DRAFT) {
    await send(
      [
        P.pick(
          player.publicKey,
          session.publicKey,
          3,
          Protocol.readRun((await c.getAccountInfo(run)).data).targetSlot,
        ),
      ],
      [session],
    );
    g.bank();
    await compare("bank");
  }
  const finishCu = await send(
    [
      P.finish(player.publicKey, session.publicKey),
      SystemProgram.transfer({ fromPubkey: session.publicKey, toPubkey: player.publicKey, lamports: 1000 }),
    ],
    [session],
  );
  if (await c.getAccountInfo(run)) throw Error("run account was not closed");
  return {
    key: player.publicKey.toBase58(),
    score: g.score,
    wave: g.wave,
    kills: g.kills,
    phase: g.phase,
    ticks: g.tick,
    startCu,
    pickCu,
    finishCu,
  };
}

for (let i = 0; i < 60; i++) {
  try {
    await c.getLatestBlockhash();
    break;
  } catch {
    await sleep(500);
  }
}
if (!(await c.getAccountInfo(P.board))) {
  const k = Keypair.generate();
  await fund(k.publicKey, 2);
  await send([P.initBoard(k.publicKey)], [k]);
}
const t0 = Date.now();
const done = await Promise.all(Array.from({ length: players }, (_, i) => play(i)));
const board = Protocol.readBoard((await c.getAccountInfo(P.board)).data);
for (const d of done) {
  const e = board.top.find((t) => t.player === d.key);
  if (!e && d.score > 0 && (board.top.length < 10 || d.score > board.top.at(-1).score))
    throw Error("Missing qualifying score");
  if (e && e.score !== d.score) throw Error("board disagrees with the run");
}
const byWave = new Map();
for (const r of rows) {
  const w = byWave.get(r.wave) ?? { cu: 0, ticks: 0, peak: 0, worst: 0 };
  w.cu += r.cu;
  w.ticks += r.ticks;
  w.peak = Math.max(w.peak, r.peak);
  w.worst = Math.max(w.worst, r.cu / r.ticks);
  byWave.set(r.wave, w);
}
console.table(
  [...byWave]
    .sort((a, b) => a[0] - b[0])
    .map(([wave, w]) => ({
      wave,
      "cu/tick": Math.round(w.cu / w.ticks),
      "worst chunk cu/tick": Math.round(w.worst),
      "peak enemies": w.peak,
      "secs/run": +(w.ticks / 30 / players).toFixed(1),
      "XNT/run": +(((w.cu / players) * 10) / 1e9).toFixed(4),
    })),
);
// what the client must request: cu = a*ticks + b*(enemy slots summed over ticks)
let tt = 0,
  tl = 0,
  ll = 0,
  tc = 0,
  lc = 0;
for (const r of rows) {
  const c = r.cu - 1500;
  tt += r.ticks ** 2;
  tl += r.ticks * r.load;
  ll += r.load ** 2;
  tc += r.ticks * c;
  lc += r.load * c;
}
const det = tt * ll - tl * tl,
  a = (tc * ll - lc * tl) / det,
  b = (tt * lc - tl * tc) / det;
const miss = rows.map((r) => r.cu / (1500 + a * r.ticks + b * r.load)).sort((x, y) => x - y);
console.log(
  `model: ${a.toFixed(0)} CU/tick + ${b.toFixed(1)} CU/enemy-slot/tick; actual/model median ${miss[miss.length >> 1].toFixed(2)}, max ${miss.at(-1).toFixed(2)}, over ${rows.length} chunks`,
);
console.table(done.map(({ key, ...d }) => ({ ...d, key: key.slice(0, 6) })));
console.log(
  "board",
  board.top.map((t) => `${t.player.slice(0, 6)} ${t.score} w${t.wave}`).join(" | "),
  `runs ${board.runs} ticks replayed ${board.ticks}`,
);
console.log(
  `PASS: ${bytesChecked.toLocaleString()} bytes of game state matched, in ${((Date.now() - t0) / 1000).toFixed(0)}s`,
);
