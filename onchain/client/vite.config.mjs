import { program } from "../scripts/config.mjs";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { TESTNET } from "./src/testnet.ts";
import { Connection } from "@solana/web3.js";
import { mainnetConfig, RELEASE, sha256, verifiedBoard } from "./src/release.ts";
const mainnet = mainnetConfig(process.env);
const commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || (() => {
  try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return "local"; }
})();
if (!mainnet && (process.env.OMB_MAINNET_PROGRAM || process.env.OMB_MAINNET_AUTHORITY))
  throw Error("Configured mainnet addresses require an explicit recover or live mode");
export default {
  css: { postcss: { plugins: [] } },
  root: fileURLToPath(new URL(".", import.meta.url)),
  define: {
    __MAINNET__: JSON.stringify(mainnet),
    __RELEASE_COMMIT__: JSON.stringify(commit),
    __LOCAL_PROGRAM__: JSON.stringify(program),
    "process.env": {}, global: "globalThis",
  },
  plugins: [{
    name: "verify-mainnet",
    apply: "build",
    async buildStart() {
      if (mainnet && !/^[a-f0-9]{40}$/.test(commit)) throw Error("Missing release commit");
      const manifest = { mode: mainnet?.mode ?? "off", program: mainnet?.program, authority: mainnet?.authority,
        origin: mainnet?.origin, sha256: RELEASE.sha256, wasm: RELEASE.wasm, commit };
      this.emitFile({ type: "asset", fileName: "release.json", source: JSON.stringify(manifest) });
      if (await sha256(readFileSync(new URL("./public/omb.wasm", import.meta.url))) !== RELEASE.wasm)
        throw Error("Game rules do not match the release");
      // Recovery can be built during outages. Wallet actions still verify the deployment.
      if (mainnet?.mode !== "live") return;
      if (process.env.OMB_APPROVED_COMMIT !== commit) throw Error("Approve this exact release commit before enabling starts");
      await verifiedBoard(new Connection(TESTNET.rpc, "finalized"), TESTNET);
      await verifiedBoard(new Connection(mainnet.rpc, "finalized"), mainnet);
    },
  }],
  server: {
    host: "127.0.0.1",
    port: 3333,
    fs: {
      allow: [
        fileURLToPath(new URL(".", import.meta.url)),
        fileURLToPath(new URL("../node_modules", import.meta.url)),
      ],
    },
  },
  build: {
    rolldownOptions: { input: {
      game: fileURLToPath(new URL("./index.html", import.meta.url)),
      recovery: fileURLToPath(new URL("./recover.html", import.meta.url)),
    } },
    outDir: fileURLToPath(new URL("../dist", import.meta.url)),
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1600,
  },
};
