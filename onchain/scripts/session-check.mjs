/** Integration check for a funded, disposable fee payer and wallet-only recovery. */
import assert from "node:assert/strict";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
  PublicKey,
} from "@solana/web3.js";
import { program, isLocal } from "./config.mjs";
import { SESSION_BUDGET } from "../client/src/fees.ts";
import { Protocol, computeLimit, SLOT_HASHES, hashAt } from "../client/src/chain.ts";
import { Sim, PHASE, botInput } from "../client/src/sim.ts";
import fs from "node:fs";

const rpc = process.env.RPC ?? "http://127.0.0.1:8899";
assert(isLocal(rpc));
const c = new Connection(rpc, "confirmed"),
  p = new Protocol(new PublicKey(program));
const g = await Sim.load(fs.readFileSync(new URL("../client/public/omb.wasm", import.meta.url)));
const me = Keypair.generate(),
  owner = me.publicKey,
  run = p.run(owner);
let fees = 0;
async function tx(ixs, signers) {
  const signature = await sendAndConfirmTransaction(c, new Transaction().add(...ixs), signers, {
    commitment: "confirmed",
  });
  const receipt = await c.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  assert(receipt?.meta && !receipt.meta.err);
  fees += receipt.meta.fee;
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 160));
const sig = await c.requestAirdrop(owner, 5 * LAMPORTS_PER_SOL);
await c.confirmTransaction({ signature: sig, ...(await c.getLatestBlockhash()) }, "confirmed");
if (!(await c.getAccountInfo(p.board))) await tx([p.initBoard(owner)], [me]);
for (const action of ["abandon", "session", "wallet", "interrupted"]) {
  const key = Keypair.generate(),
    session = key.publicKey;
  const start = await c.getBalance(owner);
  fees = 0;
  await tx(
    [
      computeLimit(100000),
      SystemProgram.createNonceAccount({
        fromPubkey: owner,
        noncePubkey: session,
        authorizedPubkey: run,
        lamports: SESSION_BUDGET,
      }),
      p.start(owner, session),
    ],
    [me, key],
  );
  const account = async () => Protocol.readRun((await c.getAccountInfo(run)).data);
  const data = await account();
  assert(data.funded);
  if (action === "abandon") {
    await pause();
    await tx([p.abandon(owner, session)], [me]);
  } else {
    g.restore(data.game);
    for (let i = 0; i < 2; i++) {
      const { targetSlot } = await account();
      let h;
      while (!(h = hashAt((await c.getAccountInfo(SLOT_HASHES)).data, targetSlot))) await pause();
      g.dealFromHash(h, run.toBytes());
      await tx([computeLimit(30000), p.pick(owner, session, 0, targetSlot, g.cards)], [key]);
      g.restore((await account()).game);
      assert.equal(g.wave, i + 1);
      while (g.phase === PHASE.FIGHT) {
        const first = g.tick,
          moves = [];
        while (g.phase === PHASE.FIGHT && moves.length < 100) {
          const m = botInput(g, 1.6);
          moves.push(m);
          g.step(m);
        }
        await tx([computeLimit(600000), p.advance(owner, session, first, moves)], [key]);
      }
      if (g.phase === PHASE.DEAD) break;
    }
    const payer = action === "session" ? key : me;
    const bank = g.phase === PHASE.DRAFT ? [p.pick(owner, payer.publicKey, 3, (await account()).targetSlot)] : [];
    if (bank.length) {
      const stale = await c.simulateTransaction(new Transaction().add(p.abandon(owner, session)), [me]);
      assert(stale.value.err, "a delayed discard must preserve a bankable score");
    }
    if (action === "interrupted") {
      if (bank.length) await tx(bank, [me]);
      const terminal = await account();
      assert([PHASE.BANKED, PHASE.DEAD].includes(terminal.game[41]));
      const before = await c.getBalance(session);
      // Simulate a missing refund instruction account. Neither the run nor the
      // session can be closed partially, and the owner can still post the score.
      const attempt = await c.simulateTransaction(new Transaction().add(p.finish(owner, owner)), [me]);
      assert(attempt.value.err);
      assert.equal((await account()).game[41], terminal.game[41]);
      assert.equal(await c.getBalance(session), before);
      await tx([computeLimit(60000), p.finish(owner, owner, session)], [me]);
    } else await tx([computeLimit(60000), ...bank, p.finish(owner, payer.publicKey, session)], [payer]);
  }
  assert.equal(await c.getAccountInfo(run), null);
  assert.equal(await c.getBalance(session), 0);
  const delta = start - (await c.getBalance(owner));
  assert.equal(delta, fees, "no unrecovered balance beyond the recorded fees");
  console.log(action, "confirmed, refunded and closed. Local fees", delta);
}
