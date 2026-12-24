import { program, isLocal } from "./config.mjs";
/**
 * Create the scoreboard once, after the program is deployed.
 *   node scripts/init-board.mjs                                    local chain, free throwaway key
 *   RPC=... PROGRAM=... KEYPAIR=path.json node scripts/init-board.mjs   anywhere else; that key pays the rent
 */
import fs from "node:fs";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { Protocol } from "../client/src/chain.ts";
const rpc = process.env.RPC ?? "http://127.0.0.1:8899",
  local = isLocal(rpc),
  c = new Connection(rpc, "confirmed"),
  P = new Protocol(new PublicKey(program));
if (!local && !process.env.KEYPAIR) {
  console.error("Set KEYPAIR to the key that should pay for the scoreboard.");
  process.exit(1);
}
let up = !local;
for (let i = 0; !up && i < 60; i++) {
  up = await c.getSlot().then(
    (n) => n > 0,
    () => false,
  );
  if (!up) await new Promise((r) => setTimeout(r, 500));
}
if (!up) {
  console.error("No local chain is answering. Start one first: wsl bash scripts/localnet.sh");
  process.exit(1);
}
if (await c.getAccountInfo(P.board)) {
  console.log("The scoreboard already exists:", P.board.toBase58());
  process.exit(0);
}
const payer = process.env.KEYPAIR
  ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.KEYPAIR, "utf8"))))
  : Keypair.generate();
if (local && !process.env.KEYPAIR) {
  const signature = await c.requestAirdrop(payer.publicKey, LAMPORTS_PER_SOL);
  await c.confirmTransaction({ signature, ...(await c.getLatestBlockhash()) }, "confirmed");
}
await sendAndConfirmTransaction(c, new Transaction().add(P.initBoard(payer.publicKey)), [payer], {
  commitment: "confirmed",
});
console.log("Scoreboard created:", P.board.toBase58());
process.exit(0);
