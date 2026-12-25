/** Exercise the mainnet UI against an isolated local ledger. No public RPC calls or real keys. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer as reservePort } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { Protocol } from "../client/src/chain.ts";
import { mainnetConfig, programDataAddress, RELEASE } from "../client/src/release.ts";
import { SESSION_BUDGET, xnt } from "../client/src/fees.ts";
import { program } from "./config.mjs";

const rpc = "http://127.0.0.1:8899";
const c = new Connection(rpc, "confirmed");
const payer = Keypair.generate(), pk = payer.publicKey;
const p = new Protocol(new PublicKey(program));
const net = mainnetConfig({
  OMB_MAINNET_MODE: "live", OMB_MAINNET_PROGRAM: program,
  OMB_MAINNET_AUTHORITY: Keypair.generate().publicKey.toBase58(),
});
const start = 2e9;
const signature = await c.requestAirdrop(pk, start);
await c.confirmTransaction({ signature, ...await c.getLatestBlockhash() }, "confirmed");
assert(await c.getAccountInfo(p.board), "Initialize the local board first");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const binary = readFileSync(new URL("../target/mainnet/omb_program.so", import.meta.url));
const programData = Buffer.concat([Buffer.of(3, 0, 0, 0), Buffer.alloc(8), Buffer.of(1),
  new PublicKey(net.authority).toBuffer(), binary, Buffer.alloc(binary.length)]);
const programState = Buffer.concat([Buffer.of(2, 0, 0, 0), programDataAddress(p.id).toBuffer()]);
const account = (bytes, executable) => ({ owner: loader, lamports: 1, executable, rentEpoch: 0,
  data: [bytes.toString("base64"), "base64"] });
let signed = 0;
let servingMode = "live";
let pauseDuringApproval = false, dropReply = false;
let pendingApproval = false, missingBoard = false;
const rotatedAuthority = Keypair.generate().publicKey;
const commit = "a".repeat(40);
const sent = [], errors = [];
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let server;
async function visit(mode, wrongNetwork = false, authority = net.authority) {
  await server?.close();
  const reservation = reservePort();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  server = await createServer({
    configFile: fileURLToPath(new URL("../client/vite.config.mjs", import.meta.url)),
    server: { port, strictPort: true, watch: null, hmr: false }, logLevel: "warn",
    define: { __MAINNET__: JSON.stringify({ ...net, mode, origin, authority }), __RELEASE_COMMIT__: JSON.stringify(commit) },
  });
  await server.listen();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(40000);
  page.on("pageerror", (e) => errors.push(e.message));
  // Simulate the extension's transaction API. The private key stays in the test process.
  await page.exposeFunction("walletSign", (bytes) => {
    const tx = Transaction.from(Buffer.from(bytes));
    assert(tx.feePayer.equals(pk));
    assert(tx.instructions.at(-1).programId.equals(p.id));
    tx.partialSign(payer);
    signed++;
    if (pauseDuringApproval) servingMode = "recover";
    return [...tx.serialize()];
  });
  await page.addInitScript((publicKey) => {
    window.x1Wallet = {
      publicKey, connect: async () => ({ publicKey }),
      async signTransaction(tx) {
        const raw = tx.serialize({ requireAllSignatures: false });
        return tx.constructor.from(Uint8Array.from(await window.walletSign([...raw])));
      },
    };
  }, pk.toBase58());
  await page.route("**/*", async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && url.pathname === "/one-more-block/release.json")
      return route.fulfill({ json: { ...net, origin, commit, mode: servingMode, sha256: RELEASE.sha256, wasm: RELEASE.wasm } });
    if (url.hostname === "127.0.0.1") return route.continue();
    if (url.origin !== net.rpc || req.method() !== "POST") return route.abort();
    const body = req.postDataJSON(), { method, id } = body;
    if (method === "getGenesisHash")
      return route.fulfill({ json: { jsonrpc: "2.0", id, result: wrongNetwork ? "other" : net.genesis } });
    if (method === "getSignatureStatuses" && pendingApproval)
      return route.fulfill({ json: { jsonrpc: "2.0", id, result: { context: { slot: 1 }, value: [null] } } });
    const reply = await (await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) })).json();
    // Local test-validator loads programs directly. Supply the verified loader metadata.
    if (method === "getMultipleAccounts") {
      assert.deepEqual(body.params[0], [program, programDataAddress(p.id).toBase58(), p.board.toBase58()]);
      reply.result.value[0] = account(programState, true);
      reply.result.value[1] = account(programData, false);
      if (missingBoard) reply.result.value[2] = null;
    }
    if (method === "sendTransaction" && reply.result) {
      sent.push(reply.result);
      if (dropReply) { dropReply = false; return route.abort(); }
    }
    await route.fulfill({ json: reply });
  });
  await page.goto(server.resolvedUrls.local[0] + "?net=mainnet&low&bot=1&live=1");
  await page.waitForSelector("#menu");
  assert.equal(await page.evaluate(() => !!window.omb || !!localStorage.getItem("omb.burner")), false);
  return page;
}

try {
  const wrong = await visit("live", true);
  assert.match(await wrong.innerText("#menu"), /Mainnet unavailable/);
  assert.equal(await wrong.locator("#live, #recover").count(), 0);
  await wrong.close();
  const page = await visit("live");
  assert.match(await page.innerText("#menu"), /Real XNT/);
  if (process.env.OMB_SHOTS) {
    await page.waitForTimeout(900);
    await page.screenshot({ path: process.env.OMB_SHOTS + "/opening.png" });
  }
  await page.click("#live");
  await page.getByText("Review in wallet").waitFor();
  assert.match(await page.innerText("#veil"), /Real XNT[\s\S]*upfront[\s\S]*Opening fee/);
  if (process.env.OMB_SHOTS) await page.screenshot({ path: process.env.OMB_SHOTS + "/quote.png" });
  for (const [width, height] of [[320, 568], [667, 375], [844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height });
    assert(await page.locator("#veil").evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
    await page.getByText("Cancel", { exact: true }).scrollIntoViewIfNeeded();
  }
  await page.keyboard.press("Escape");
  await page.waitForSelector("#menu");
  servingMode = "recover";
  await page.click("#live");
  await page.getByText("Review in wallet").click();
  await page.getByText(/New mainnet runs are paused/).waitFor();
  servingMode = "live";
  assert.equal(signed, 0);
  await page.getByText(/New mainnet runs are paused/).waitFor({ state: "hidden" });
  pauseDuringApproval = true;
  await page.click("#live");
  await page.getByText("Review in wallet").click();
  await page.getByText(/New mainnet runs are paused/).waitFor();
  assert.equal(signed, 1);
  assert.equal(sent.length, 0);
  pauseDuringApproval = false;
  signed = 0;
  servingMode = "live";
  dropReply = true;
  await page.click("#live");
  await page.getByText("Review in wallet").click();
  await page.waitForSelector("#draft .card");
  assert.equal(signed, 1);
  await page.waitForTimeout(900);
  await page.locator("#draft .card").first().tap();
  await page.waitForSelector("#end #proof", { timeout: 80000 });
  assert.equal(await c.getAccountInfo(p.run(pk)), null);
  const delta = start - await c.getBalance(pk);
  assert((await page.innerText("#proof")).includes(xnt(delta) + " XNT in total fees"));
  assert.equal(signed, 1, "moves and settlement should not need another wallet signature");
  await page.click("#home");
  pendingApproval = true;
  const submission = page.waitForResponse(response => response.url().startsWith(net.rpc)
    && response.request().method() === "POST" && response.request().postDataJSON().method === "sendTransaction");
  await page.click("#live");
  await page.getByText("Review in wallet").click();
  await submission;
  assert.equal(signed, 2);
  await page.reload();
  await page.click("#live");
  await page.getByText(/Transaction pending/).waitFor();
  assert.equal(signed, 2);
  pendingApproval = false;
  await page.click("#recover");
  await page.getByText("Keep for later").click();
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith("omb.pending."))), false);
  const run = Protocol.readRun((await c.getAccountInfo(p.run(pk))).data);
  assert.equal(await c.getBalance(run.session), SESSION_BUDGET);
  await page.close();
  // The old release refuses the new authority. Only a newly pinned build may proceed.
  rotatedAuthority.toBuffer().copy(programData, 13);
  const retired = await visit("recover");
  assert.equal(await retired.locator("#live, #recover").count(), 0);
  await retired.close();
  const recovery = await visit("recover", false, rotatedAuthority.toBase58());
  assert.equal(await recovery.locator("#live").count(), 0);
  await recovery.click("#recover");
  if (process.env.OMB_SHOTS) {
    await recovery.getByText("Keep for later").waitFor();
    await recovery.screenshot({ path: process.env.OMB_SHOTS + "/recover.png" });
  }
  await recovery.getByText("Keep for later").click();
  assert.equal(signed, 2);
  await recovery.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("Storage blocked"); } });
    HTMLCanvasElement.prototype.getContext = () => { throw Error("Graphics unavailable"); };
  });
  missingBoard = true;
  await recovery.goto(server.resolvedUrls.local[0] + "recover.html?net=mainnet");
  await recovery.getByText("Check my wallet").click();
  await recovery.getByText("Close unfinished run").click();
  await recovery.getByText(/rent returned/).waitFor();
  assert.equal(signed, 3);
  assert.equal(await c.getBalance(run.session), 0);
  assert.equal(await c.getAccountInfo(p.run(pk)), null);
  let fees = 0;
  for (const sig of new Set(sent)) fees += (await c.getTransaction(sig, { commitment: "confirmed" })).meta.fee;
  assert.equal(start - await c.getBalance(pk), fees);
  assert.deepEqual(errors, []);
  console.log("PASS wallet, pause during approval, lost reply, pending reload, fee total, authority rotation and independent refund");
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages())
    console.error((await page.innerText("body")).slice(-500));
  console.error(errors);
  throw error;
} finally {
  await browser.close();
  await server?.close();
}
