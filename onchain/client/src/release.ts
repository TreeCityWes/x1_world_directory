import { PublicKey, type AccountInfo, type Connection } from "@solana/web3.js";
import { Protocol } from "./chain.ts";
import { TESTNET } from "./testnet.ts";

export const MAINNET = {
  name: "mainnet",
  rpc: "https://rpc.mainnet.x1.xyz",
  genesis: "4SvBP3omtvcCVWdxq1zBY5cDp4wndjsThb6nEMn6iMdN",
  faucet: false,
} as const;
export const RELEASE = {
  size: 64864,
  sha256: "884e65b5b6e7259c864319949c3de4a0af3c4406d067b1469752df3229fd93f3",
  wasm: "1ac84e017abf6c4e0287bce9d494f251246d9930c82c4c55932203c5e7f66b60",
};
// Only for diagnosing a pending testnet upgrade in the read-only preparation tool.
const previousTestnet = { size: 64824, sha256: "75c582d7acf7aecfe463106ad8966923a0e356016298c12e31ad3ae3ef2eeb4c" };
export const PRODUCTION_ORIGIN = "https://www.x1.world";
export const TEST_AUTHORITY = "AG7MwJRtJzWdpnTDWpZV4Mm4xzpou6zjb61UU9jQitxP";
const loader = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export type Deployment = typeof MAINNET & {
  program: string;
  authority: string;
  mode: "live" | "recover";
  origin: string;
};
export type Net = Deployment | typeof TESTNET
  | { name: "local"; rpc: string; program: string | null; faucet: true }
  | { name: "practice"; rpc: ""; program: null; faucet: false };

// Only public addresses can enter the bundle. No configurable signing endpoint.
export function mainnetConfig(env: Record<string, string | undefined>): Deployment | null {
  const mode = env.OMB_MAINNET_MODE ?? "off";
  if (mode === "off") return null;
  if (mode !== "live" && mode !== "recover") throw Error("Invalid OMB_MAINNET_MODE");
  const program = env.OMB_MAINNET_PROGRAM, authority = env.OMB_MAINNET_AUTHORITY;
  for (const key of [program, authority]) {
    if (!key || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key) ||
        new PublicKey(key).equals(PublicKey.default) || key === TESTNET.program || key === TEST_AUTHORITY)
      throw Error("Mainnet requires separate public program and upgrade authority addresses");
  }
  if (!program || !authority || program === authority) throw Error("Use a distinct upgrade authority");
  // Production never accepts an immutable deployment URL as the pause authority.
  const origin = env.OMB_MAINNET_ORIGIN ?? PRODUCTION_ORIGIN;
  if (origin !== PRODUCTION_ORIGIN)
    throw Error("Mainnet requires a stable, approved game origin");
  return { ...MAINNET, program, authority, mode, origin };
}

export function mainnetPayer(net: Deployment, address?: string) {
  if (!address || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ||
      [TESTNET.program, TEST_AUTHORITY, net.program, net.authority].includes(address))
    throw Error("OMB_MAINNET_PAYER must be a separate public mainnet fee payer");
  const payer = new PublicKey(address);
  if (payer.equals(PublicKey.default) || !PublicKey.isOnCurve(payer.toBytes()))
    throw Error("Invalid mainnet signer address");
  return payer;
}

export function selectNetwork(request: string | null, local: boolean, localProgram: string | null, release: Deployment | null): Net {
  if (local && (request === null || request === "local"))
    return { name: "local", rpc: "http://127.0.0.1:8899", program: localProgram, faucet: true };
  if (request === "testnet" || (!request && !release)) return TESTNET;
  if (release && (request === "mainnet" || request === null)) return release;
  return { name: "practice", rpc: "", program: null, faucet: false };
}

// A stale tab can lose permission to open a run. The server can never grant
// permission or change the program selected by the compiled client.
declare const __RELEASE_COMMIT__: string;
export async function checkStartPermission(net: Deployment) {
  if (location.origin !== net.origin) throw Error("Open " + net.origin + "/one-more-block to start a new run.");
  const response = await fetch(net.origin + "/one-more-block/release.json", {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5500),
  });
  const current = response.ok && await response.json();
  if (net.mode !== "live" || current?.mode !== "live" || current.program !== net.program ||
      current.authority !== net.authority || current.sha256 !== RELEASE.sha256 || current.wasm !== RELEASE.wasm ||
      current.origin !== net.origin || current.commit !== __RELEASE_COMMIT__)
    throw Error("New mainnet runs are paused or the game changed. Reload to continue.");
}

export async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes));
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("");
}

type Account = AccountInfo<Uint8Array> | null;
export function programDataAddress(id: PublicKey) {
  return PublicKey.findProgramAddressSync([id.toBuffer()], loader)[0];
}

// Loader v3 Program and ProgramData must come from the same RPC snapshot.
export async function verifyBinary(id: PublicKey, authority: string, program: Account, data: Account, legacyTestnet = false) {
  if (!program?.executable || !program.owner.equals(loader) || program.data.length !== 36 ||
      new DataView(program.data.buffer, program.data.byteOffset).getUint32(0, true) !== 2 ||
      !new PublicKey(program.data.subarray(4)).equals(programDataAddress(id)))
    throw Error("Unexpected executable program");
  if (!data || data.executable || !data.owner.equals(loader) || data.data.length < 45 ||
      new DataView(data.data.buffer, data.data.byteOffset).getUint32(0, true) !== 3 ||
      data.data[12] !== 1 || new PublicKey(data.data.subarray(13, 45)).toBase58() !== authority)
    throw Error("Unexpected program data or upgrade authority");
  for (const pin of legacyTestnet ? [RELEASE, previousTestnet] : [RELEASE]) {
    if (data.data.length >= 45 + pin.size && !data.data.subarray(45 + pin.size).some(Boolean) &&
        await sha256(data.data.subarray(45, 45 + pin.size)) === pin.sha256) return;
  }
  throw Error("Program does not match the verified release");
}

export async function verifiedBoard(c: Connection, net: Deployment | typeof TESTNET, allowMissing = false,
  commitment: "confirmed" | "finalized" = "finalized", legacyTestnet = false) {
  const p = new Protocol(new PublicKey(net.program));
  const [genesis, [program, data, board]] = await Promise.all([
    c.getGenesisHash(),
    c.getMultipleAccountsInfo([p.id, programDataAddress(p.id), p.board], commitment),
  ]);
  if (genesis !== net.genesis) throw Error("Unexpected " + net.name + " network");
  await verifyBinary(p.id, net.name === "mainnet" ? net.authority : TEST_AUTHORITY, program, data,
    legacyTestnet && net.name === "testnet");
  if (allowMissing && !board) return null;
  if (!board || board.executable || !board.owner.equals(p.id)) throw Error("Missing or unexpected leaderboard");
  return Protocol.readBoard(board.data);
}
