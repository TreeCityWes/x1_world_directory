/** Exercise the actual Next production build on loopback. Never send a wallet request. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import { MAINNET, RELEASE, mainnetConfig } from "../client/src/release.ts";
import { TESTNET } from "../client/src/testnet.ts";

const host = "127.0.0.1";
const socket = createServer().listen(0, host);
await once(socket, "listening");
const { port } = socket.address();
await new Promise(resolve => socket.close(resolve));
const origin = "http://" + host + ":" + port, url = origin + "/one-more-block";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", host, "-p", String(port)],
  { windowsHide: true, stdio: "inherit" });
const stopped = once(server, "exit");
let browser;
try {
  const net = mainnetConfig(process.env);
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Next exited before the release check");
    if (await fetch(url + "/release.json").catch(() => null)) break;
    await sleep(200);
  }
  const response = await fetch(url + "/release.json", { redirect: "error" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const manifest = await response.json();
  assert.equal(manifest.mode, net?.mode ?? "off");
  for (const field of ["program", "authority", "origin"]) assert.equal(manifest[field], net?.[field]);
  assert.equal(manifest.sha256, RELEASE.sha256);
  assert.equal(manifest.wasm, RELEASE.wasm);
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA;
  if (commit) assert.equal(manifest.commit, commit);
  for (const suffix of ["", "/index.html", "/recover.html"]) {
    const page = await fetch(url + suffix, { redirect: "error" });
    assert.equal(page.status, 200);
    const csp = page.headers.get("content-security-policy");
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /script-src 'self' 'wasm-unsafe-eval';/);
    assert(csp.includes(TESTNET.rpc));
    assert.equal(csp.includes(MAINNET.rpc), !!net);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  }
  browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [], downloads = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (/Content Security Policy/i.test(msg.text())) errors.push(msg.text()); });
  await page.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin !== origin) return route.abort();
    downloads.push(target.pathname);
    return route.continue();
  });
  await page.goto(url + "?net=practice&low");
  await page.click("#go");
  await page.waitForSelector("#draft .card");
  assert(downloads.includes("/one-more-block/omb.wasm"));
  downloads.length = 0;
  await page.goto(url + "/recover.html?net=testnet");
  await page.waitForSelector("#check:enabled");
  assert.equal(await page.locator("canvas").count(), 0);
  assert(!downloads.some(path => /\.(wasm|glb)$/.test(path)));
  await page.goto(url + "/recover.html?net=mainnet");
  await page.waitForSelector(net ? "#check:enabled" : "#check:disabled");
  assert.deepEqual(errors, []);
  console.log("PASS production route, policy, manifest, practice and independent recovery", manifest.mode, manifest.commit);
} finally {
  await browser?.close();
  if (server.exitCode === null) server.kill();
  await stopped;
}
