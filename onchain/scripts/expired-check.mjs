import { program, isLocal } from "./config.mjs";
/**
 * What happens when someone stares at the cards until the block hash is gone?
 * X1 must deal the fixed fallback hand, the same one the client predicts, and
 * waiting even longer must not change it.
 *   PORT=8999 TICKS=8 scripts/localnet.sh   (a fast chain, so this takes a minute)
 *   RPC=http://127.0.0.1:8999 node scripts/expired-check.mjs
 */
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { Sim } from "../client/src/sim.ts";
import { Protocol, hashAt, SLOT_HASHES } from "../client/src/chain.ts";
const url = process.env.RPC ?? "http://127.0.0.1:8999";
if (!isLocal(url)) throw Error("local validators only");
const c = new Connection(url, "confirmed"),
  P = new Protocol(new PublicKey(program)),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function send(ixs, ...keys) {
  const tx = new Transaction().add(...ixs),
    b = await c.getLatestBlockhash();
  tx.recentBlockhash = b.blockhash;
  tx.feePayer = keys[0].publicKey;
  tx.sign(...keys);
  const s = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const { value } = await c.confirmTransaction({ signature: s, ...b });
  if (value.err) throw Error(JSON.stringify(value.err));
  return s;
}
for (let i = 0; ; i++)
  try {
    await c.getSlot();
    break;
  } catch (e) {
    if (i > 60) throw e;
    await sleep(500);
  }
const me = Keypair.generate(),
  key = Keypair.generate(),
  run = P.run(me.publicKey);
for (const k of [me, key]) {
  const s = await c.requestAirdrop(k.publicKey, 3 * LAMPORTS_PER_SOL);
  await c.confirmTransaction({ signature: s, ...(await c.getLatestBlockhash()) });
}
if (!(await c.getAccountInfo(P.board))) await send([P.initBoard(me.publicKey)], me);
await send([P.start(me.publicKey, key.publicKey)], me);
const { targetSlot } = Protocol.readRun((await c.getAccountInfo(run)).data),
  g = await Sim.load(fs.readFileSync(new URL("../client/public/omb.wasm", import.meta.url)));
g.init();
const look = async () => hashAt((await c.getAccountInfo(SLOT_HASHES)).data, targetSlot);
let h;
while (!(h = await look())) await sleep(50);
g.dealFromHash(h, run.toBytes());
const first = g.cards.join();
const t0 = Date.now();
while ((await look()) !== "gone") {
  if (Date.now() - t0 > 300000) throw Error("hash never aged out");
  await sleep(500);
}
g.dealFromHash(run.toBytes(), run.toBytes());
const hand = g.cards.slice(),
  slot = await c.getSlot();
console.log(`hash gone after ${slot - targetSlot} slots; hand ${first} became ${hand.join()}`);
await sleep(3000);
await send([P.pick(me.publicKey, key.publicKey, 1, targetSlot, hand)], key);
const after = Protocol.readRun((await c.getAccountInfo(run)).data).game,
  id = hand[1] & 15,
  want = id === 14 ? 0 : hand[1] & 128 ? 2 : 1;
if (after[68 + id] !== want)
  throw Error(`FAIL: X1 gave a different card (${[...after.slice(68, 84)]}, wanted ${id} at ${want})`);
console.log(`PASS: X1 dealt the predicted fallback card (${id}${want === 2 ? ", gold" : ""}) and the run went on`);
