import { program, isLocal } from "./config.mjs";
/**
 * Create the scoreboard once, after the program is deployed.
 *   node scripts/init-board.mjs                                    local chain, free throwaway key
 *   Public X1 deployments require explicit coordinates. See MAINNET.md.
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
import { Protocol, computeLimit } from "../client/src/chain.ts";
import { TESTNET } from "../client/src/testnet.ts";
import { MAINNET, mainnetConfig, mainnetPayer, verifiedBoard } from "../client/src/release.ts";
import { WALLET_FEE_LIMIT } from "../client/src/fees.ts";
const rpc = process.env.RPC ?? "http://127.0.0.1:8899",
  local = isLocal(rpc),
  c = new Connection(rpc, "confirmed"),
  P = new Protocol(new PublicKey(program));
const net = local ? null : rpc === TESTNET.rpc ? TESTNET : rpc === MAINNET.rpc ? mainnetConfig(process.env) : null;
if (!local) {
  if (!net || net.program !== process.env.PROGRAM || !process.env.KEYPAIR)
    throw Error("Public initialization requires an explicit X1 network, matching PROGRAM and KEYPAIR");
  if (net.name === "mainnet" && process.env.OMB_INIT_BOARD !== net.program)
    throw Error("Confirm the mainnet program address in OMB_INIT_BOARD");
  if (net.name === "mainnet") mainnetPayer(net, process.env.OMB_MAINNET_PAYER);
  if (await verifiedBoard(c, net, true)) {
    console.log("Verified existing scoreboard", P.board.toBase58());
    process.exit(0);
  }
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
if (local && await c.getAccountInfo(P.board)) {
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
const tx = new Transaction().add(computeLimit(60000), P.initBoard(payer.publicKey));
if (net) {
  if (net.name === "mainnet" && !payer.publicKey.equals(mainnetPayer(net, process.env.OMB_MAINNET_PAYER)))
    throw Error("Unexpected mainnet fee payer");
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  const { value: fee } = await c.getFeeForMessage(tx.compileMessage());
  if (!Number.isSafeInteger(fee) || fee <= 0 || fee > WALLET_FEE_LIMIT) throw Error("Unexpected fee for initialization");
  const rent = await c.getMinimumBalanceForRentExemption(832);
  const funds = await c.getBalance(payer.publicKey);
  if (!Number.isSafeInteger(rent) || rent <= 0 || !Number.isSafeInteger(funds) || funds < rent + fee)
    throw Error("Insufficient verified funds to initialize the board");
  tx.sign(payer);
  const signature = await c.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  console.log("Submitted once", signature);
  // Public X1 endpoints may only support HTTP.
  for (let i = 0; i < 60; i++) {
    const receipt = (await c.getSignatureStatuses([signature])).value[0];
    if (receipt?.err) throw Error("Board creation failed. Check the receipt.");
    if (receipt?.confirmationStatus === "finalized") break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  await verifiedBoard(c, net);
} else {
  await sendAndConfirmTransaction(c, tx, [payer], { commitment: "confirmed" });
}
console.log("Scoreboard created:", P.board.toBase58());
process.exit(0);
