import { program, isLocal } from "./config.mjs";
/** Rebuild every run on the scoreboard from transaction history alone and compare the result with what X1 recorded. */
import fs from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { Sim } from "../client/src/sim.ts";
import { Protocol } from "../client/src/chain.ts";
import { recall, verify } from "../client/src/history.ts";
const c = new Connection(process.env.RPC ?? "http://127.0.0.1:8899", "confirmed"),
  P = new Protocol(new PublicKey(program));
const g = await Sim.load(fs.readFileSync(new URL("../client/public/omb.wasm", import.meta.url))),
  { top } = Protocol.readBoard((await c.getAccountInfo(P.board)).data);
let bad = 0;
if (!top.length) throw Error("Record at least one run before verifying history");
for (const e of top) {
  const t = await recall(c, P, e),
    v = verify(g, t, e),
    ok = v.score === e.score && v.kills === e.kills && v.wave === e.wave;
  if (!ok) bad++;
  console.log(
    ok ? "ok  " : "BAD ",
    e.player.slice(0, 6),
    "X1 says",
    e.score,
    e.kills,
    `w${e.wave}`,
    "| rebuilt",
    v.score,
    v.kills,
    `w${v.wave}`,
    "from",
    t.txs,
    "transactions",
  );
}
console.log(bad ? `FAIL: ${bad} differ` : `PASS: all ${top.length} runs on the board rebuilt exactly`);
process.exit(bad ? 1 : 0);
