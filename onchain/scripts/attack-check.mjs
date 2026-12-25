import { program, isLocal } from "./config.mjs";
/**
 * Tries to cheat, grief and confuse the program on a local validator. Each line
 * is one attempt and must end the way it says.   node scripts/attack-check.mjs
 */
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { Sim, PHASE, botInput } from "../client/src/sim.ts";
import { Protocol, computeLimit, hashAt, SLOT_HASHES } from "../client/src/chain.ts";
const url = process.env.RPC ?? "http://127.0.0.1:8899";
if (!isLocal(url)) throw Error("local validator only");
const c = new Connection(url, "confirmed"),
  P = new Protocol(new PublicKey(program));
const wasm = fs.readFileSync(new URL("../client/public/omb.wasm", import.meta.url)),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function raw(ixs, signers) {
  const tx = new Transaction().add(...ixs),
    b = await c.getLatestBlockhash("confirmed");
  tx.recentBlockhash = b.blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  const signature = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  return (await c.confirmTransaction({ signature, ...b }, "confirmed")).value.err;
}
let failed = 0;
const say = (ok, what, got) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${got ? `  -> ${got}` : ""}`);
};
const rejects = async (what, ixs, signers, code) => {
  const e = await raw(ixs, signers),
    s = JSON.stringify(e?.InstructionError?.[1] ?? e);
  say(e && (code === undefined || s.includes(code)), what, s);
};
const works = async (what, ixs, signers) => {
  const e = await raw(ixs, signers);
  say(!e, what, e && JSON.stringify(e));
};
const fund = async (k) => {
  const signature = await c.requestAirdrop(k, 5 * LAMPORTS_PER_SOL);
  await c.confirmTransaction({ signature, ...(await c.getLatestBlockhash()) }, "confirmed");
};

for (let i = 0; i < 80; i++) {
  try {
    await c.getLatestBlockhash();
    break;
  } catch {
    await sleep(500);
  }
}
const [me, key, thief] = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
await Promise.all([me, key, thief].map((k) => fund(k.publicKey)));
if (!(await c.getAccountInfo(P.board)))
  await works(
    "create the board after a stranger sent it dust",
    [
      SystemProgram.transfer({ fromPubkey: thief.publicKey, toPubkey: P.board, lamports: 900_000 }),
      P.initBoard(thief.publicKey),
    ],
    [thief],
  );
await rejects("create the board twice", [P.initBoard(thief.publicKey)], [thief]);
const nonCanonical = P.start(me.publicKey, key.publicKey);
nonCanonical.data = Buffer.concat([nonCanonical.data, Buffer.of(1)]);
await rejects("start must have the exact instruction length", [nonCanonical], [me]);
const run = P.run(me.publicKey),
  g = await Sim.load(wasm);
for (const lamports of [0, 900000, await c.getMinimumBalanceForRentExemption(3128), LAMPORTS_PER_SOL]) {
  const owner = Keypair.generate(),
    player = owner.publicKey;
  await fund(player);
  const start = P.start(player, key.publicKey);
  start.keys[0].isSigner = false;
  const deposit = lamports
    ? [SystemProgram.transfer({ fromPubkey: me.publicKey, toPubkey: P.run(player), lamports })]
    : [];
  if (deposit.length) await works("prefund " + lamports, deposit, [me]);
  const previous = await c.getAccountInfo(P.run(player)),
    board = (await c.getAccountInfo(P.board)).data;
  await rejects(
    "require player consent regardless of funding " + lamports,
    [start],
    [me],
    "MissingRequiredSignature",
  );
  const after = await c.getAccountInfo(P.run(player));
  say(
    (!previous && !after) ||
      (previous &&
        after &&
        previous.lamports === after.lamports &&
        previous.data.equals(after.data) &&
        previous.owner.equals(after.owner)),
    "rejection preserves run at " + lamports,
  );
  say((await c.getAccountInfo(P.board)).data.equals(board), "rejection preserves board");
  await works("signed start at " + lamports, [P.start(player, key.publicKey)], [owner]);
  await works("owner recovers rent at " + lamports, [P.abandon(player)], [owner]);
}
await works(
  "start a run after a stranger sent its address dust",
  [
    SystemProgram.transfer({ fromPubkey: thief.publicKey, toPubkey: run, lamports: 900_000 }),
    P.start(me.publicKey, key.publicKey),
  ],
  [thief, me],
);
await rejects("start a second run over a live one", [P.start(me.publicKey, key.publicKey)], [me]);
await rejects("bank before playing", [P.pick(me.publicKey, key.publicKey, 3, 0)], [key], '"Custom":5');
await rejects("finish an unfinished run", [P.finish(me.publicKey, key.publicKey)], [key], '"Custom":5');
await rejects(
  "send moves before picking a card",
  [P.advance(me.publicKey, key.publicKey, 0, [1, 2, 3])],
  [key],
  '"Custom":5',
);
g.init(Protocol.readBoard((await c.getAccountInfo(P.board)).data).top[0]?.build);
const target = Protocol.readRun((await c.getAccountInfo(run)).data).targetSlot;
let h;
while (!(h = hashAt((await c.getAccountInfo(SLOT_HASHES)).data, target))) await sleep(150);
g.dealFromHash(h, run.toBytes());
await rejects(
  "feed a fake slot-hash account",
  [
    {
      ...P.pick(me.publicKey, key.publicKey, 0, target, g.cards),
      keys: P.pick(me.publicKey, key.publicKey, 0, target, g.cards).keys.map((k, i) =>
        i === 2 ? { ...k, pubkey: thief.publicKey } : k,
      ),
    },
  ],
  [key],
  '"Custom":1',
);
const stolen = P.pick(me.publicKey, thief.publicKey, 0, target, g.cards);
await rejects("pick someone else's card", [stolen], [thief], "MissingRequiredSignature");
await rejects("pick a fifth card", [P.pick(me.publicKey, key.publicKey, 9, target, g.cards)], [key], '"Custom":5');
await rejects(
  "reject superseded hand",
  [P.pick(me.publicKey, key.publicKey, 1, target, [255, 255, 255])],
  [key],
  '"Custom":6',
);
await rejects(
  "reject wrong draft",
  [P.pick(me.publicKey, key.publicKey, 1, target + 1, g.cards)],
  [key],
  '"Custom":6',
);
await works("pick a card", [P.pick(me.publicKey, key.publicKey, 1, target, g.cards)], [key]);
g.restore(Protocol.readRun((await c.getAccountInfo(run)).data).game);
await rejects(
  "pick again mid-fight",
  [P.pick(me.publicKey, key.publicKey, 1, target, g.cards)],
  [key],
  '"Custom":5',
);
await rejects("bank mid-fight", [P.pick(me.publicKey, key.publicKey, 3, target, g.cards)], [key], '"Custom":5');
const moves = [];
for (let i = 0; i < 60; i++) {
  const m = botInput(g);
  g.step(m);
  moves.push(m);
}
await rejects("skip ahead in time", [P.advance(me.publicKey, key.publicKey, 30, moves)], [key], '"Custom":4');
await rejects(
  "play someone else's run",
  [P.advance(me.publicKey, thief.publicKey, 0, moves)],
  [thief],
  "MissingRequiredSignature",
);
await works("send 60 real moves", [computeLimit(400000), P.advance(me.publicKey, key.publicKey, 0, moves)], [key]);
await rejects(
  "send the same moves twice",
  [computeLimit(400000), P.advance(me.publicKey, key.publicKey, 0, moves)],
  [key],
  '"Custom":4',
);
await rejects(
  "redirect the rent refund",
  [
    {
      ...P.finish(me.publicKey, key.publicKey),
      keys: P.finish(me.publicKey, key.publicKey).keys.map((k, i) =>
        i === 2 ? { ...k, pubkey: thief.publicKey } : k,
      ),
    },
  ],
  [key],
  "MissingRequiredSignature",
);
await rejects(
  "abandon someone else's run",
  [
    {
      ...P.abandon(me.publicKey),
      keys: P.abandon(me.publicKey).keys.map((k, i) => (i === 0 ? { ...k, pubkey: thief.publicKey } : k)),
    },
  ],
  [thief],
  "MissingRequiredSignature",
);
// stall far longer than the slack: the program must call the run dead
const before = await c.getSlot("confirmed");
while ((await c.getSlot("confirmed")) < before + 95) await sleep(1000);
await works(
  "send moves after stalling 95 slots (accepted, but...)",
  [computeLimit(400000), P.advance(me.publicKey, key.publicKey, 60, [1, 1, 1])],
  [key],
);
const dead = Protocol.readRun((await c.getAccountInfo(run)).data).game;
say(
  dead[41] === PHASE.DEAD && dead[58] === 6 && dead.readUInt32LE(12) === 60,
  "...the run is over, no extra thinking time",
);
await rejects("preserve pending score", [P.abandon(me.publicKey)], [me], '"Custom":5');
await works("finish and close the run", [P.finish(me.publicKey, key.publicKey)], [key]);
await rejects("finish it again", [P.finish(me.publicKey, key.publicKey)], [key]);
await works("start fresh, then abandon", [P.start(me.publicKey, key.publicKey), P.abandon(me.publicKey)], [me]);
say(!(await c.getAccountInfo(run)), "the abandoned run is gone");
console.log(failed ? `${failed} FAILED` : "all attempts ended as they should");
process.exit(failed ? 1 : 0);
