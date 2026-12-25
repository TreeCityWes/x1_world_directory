/** Read-only. Never loads a signer, submits a transaction or uses a configurable RPC. */
import { readFileSync } from "node:fs";
import { Connection, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { Protocol, RUN_SIZE, computeLimit } from "../client/src/chain.ts";
import { MAINNET, RELEASE, mainnetConfig, mainnetPayer, sha256, verifiedBoard } from "../client/src/release.ts";
import { TESTNET } from "../client/src/testnet.ts";
import { SESSION_BUDGET, quoteRun, xnt } from "../client/src/fees.ts";

const mode = process.argv[2] ?? "prepare";
if (!["prepare", "verify", "artifact"].includes(mode)) throw Error("Expected prepare, verify or artifact");
const wasm = readFileSync(new URL("../client/public/omb.wasm", import.meta.url));
if (await sha256(wasm) !== RELEASE.wasm) throw Error("WASM hash mismatch");
if (mode !== "verify") {
  const binary = readFileSync(process.argv[3] ?? new URL("../target/mainnet/omb_program.so", import.meta.url));
  if (binary.length !== RELEASE.size || await sha256(binary) !== RELEASE.sha256)
    throw Error("Program binary hash mismatch");
  console.log("Verified local program and rules", RELEASE.sha256);
}
if (mode === "artifact") process.exit(0);
const connect = rpc => new Connection(rpc, { commitment: "finalized", disableRetryOnRateLimit: true,
  fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(12000) }) });
const c = connect(MAINNET.rpc);
if (await c.getGenesisHash() !== MAINNET.genesis) throw Error("Wrong X1 mainnet genesis");
const net = mainnetConfig(process.env);
const inventory = async (rpc, network) => {
  const accounts = await rpc.getProgramAccounts(new PublicKey(network.program), {
    commitment: "finalized", filters: [{ dataSize: RUN_SIZE }], dataSlice: { offset: 0, length: 0 },
  });
  console.log(network.name, "open run accounts", accounts.length);
};
if (!net && (process.env.OMB_MAINNET_PROGRAM || process.env.OMB_MAINNET_AUTHORITY || process.env.OMB_MAINNET_PAYER))
  throw Error("Set an explicit mainnet mode before checking a configured deployment");
if (mode === "verify") {
  if (!net) throw Error("Set OMB_MAINNET_MODE and both public addresses to verify a deployment");
  const board = await verifiedBoard(c, net);
  console.log("Verified finalized X1 mainnet program, upgrade authority, binary and board", net.program, board.runs, "runs");
} else {
  if (net && await c.getAccountInfo(new PublicKey(net.program)))
    throw Error("This mainnet program address is already in use. Use verify instead.");
}

// Public placeholders only. getFeeForMessage prices a message without executing it.
const p = new Protocol(new PublicKey(net?.program ?? TESTNET.program));
const wallet = new PublicKey(Uint8Array.from({ length: 32 }, () => 1));
const session = new PublicKey(Uint8Array.from({ length: 32 }, () => 2));
const { blockhash } = await c.getLatestBlockhash();
const open = new Transaction({ feePayer: wallet, recentBlockhash: blockhash }).add(
  computeLimit(100000),
  SystemProgram.createNonceAccount({ fromPubkey: wallet, noncePubkey: session,
    authorizedPubkey: p.run(wallet), lamports: SESSION_BUDGET }),
  p.start(wallet, session),
);
const { value: fee } = await c.getFeeForMessage(open.compileMessage());
const rents = [];
for (const bytes of [36, 45 + 2 * RELEASE.size, 832, 37 + RELEASE.size, RUN_SIZE, 80, 0]) {
  const cost = await c.getMinimumBalanceForRentExemption(bytes);
  if (!Number.isSafeInteger(cost) || cost <= 0) throw Error("Missing rent estimate");
  rents.push(cost);
}
const [program, data, board, buffer, rent, nonce, walletRent] = rents;
const q = quoteRun(fee, rent, nonce, walletRent);
console.log("X1 mainnet estimates in XNT");
console.log("Program and board deposits with 2x capacity", xnt(program + data + board));
console.log("Temporary upload buffer", xnt(buffer), "Deployment fees excluded");
console.log("Run upfront", xnt(q.total), "including opening fee", xnt(q.fee), "and run rent", xnt(rent));
console.log("Minimum player wallet balance including recovery reserve", xnt(q.total + q.reserve));
if (mode === "verify") {
  await inventory(c, net);
} else {
  if (net) {
    const payer = mainnetPayer(net, process.env.OMB_MAINNET_PAYER);
    const margin = Number(process.env.OMB_DEPLOY_FEE_BUDGET_LAMPORTS);
    const required = program + data + board + buffer + margin;
    if (!Number.isSafeInteger(required) || margin <= 0 || !Number.isSafeInteger(margin))
      throw Error("Set a positive OMB_DEPLOY_FEE_BUDGET_LAMPORTS based on the approved upload fee estimate");
    const balance = await c.getBalance(payer);
    if (!Number.isSafeInteger(balance) || balance < required)
      throw Error("Mainnet payer must cover at least " + xnt(required) + " XNT including the configured fee budget");
    console.log("Verified role separation and payer balance against approved budget");
  }
  const test = connect(TESTNET.rpc);
  try { await verifiedBoard(test, TESTNET); }
  catch (error) {
    if (error.message !== "Program does not match the verified release") throw error;
    await verifiedBoard(test, TESTNET, false, "finalized", true);
    await inventory(test, TESTNET);
    throw Error("Testnet still runs the previous binary. Verify the new candidate on testnet before promotion.");
  }
  await inventory(test, TESTNET);
  console.log("Verified matching X1 testnet deployment");
  if (!net) console.log("Estimates only. Mainnet addresses, fee budget and balance have not been checked.");
}
