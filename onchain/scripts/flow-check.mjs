/** Browser regression tests. Run without arguments for offline checks, or with local / fast. */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { sampleValidatorFrames } from "./validator-browser.mjs";
import { TESTNET } from "../client/src/testnet.ts";

const suite = process.argv[2] ?? "offline";
const srv = await createServer({
  configFile: fileURLToPath(new URL("../client/vite.config.mjs", import.meta.url)),
  server: { port: 0, watch: null, hmr: false },
  logLevel: "warn",
});
await srv.listen();
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
});
const base = srv.resolvedUrls.local[0];
const errors = [];
// GitHub's Linux runner renders WebGL in software. Keep the CSS viewport and
// input coordinates intact while reducing the number of pixels it shades.
const software = process.env.GITHUB_ACTIONS === "true";
async function open(query = "", touch = false) {
  const page = await browser.newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 720 },
    deviceScaleFactor: software ? 0.5 : 1,
    hasTouch: touch,
    isMobile: touch,
  });
  page.setDefaultTimeout(software ? 45000 : 15000);
  page.on("pageerror", (e) => errors.push(e.message));
  if (suite === "offline") {
    // Simulate the configured network before the leaderboard exists.
    await page.route(TESTNET.rpc + "/**", (route) => {
      const { method, id } = route.request().postDataJSON();
      const result = method === "getGenesisHash" ? TESTNET.genesis : { context: { slot: 1 }, value: [null, null] };
      return route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    });
  }
  if (suite === "local" || suite === "fast") await sampleValidatorFrames(page);
  if (suite === "fast")
    await page.route("http://127.0.0.1:8899/**", (route) =>
      route.continue({ url: route.request().url().replace(":8899", ":8999") }),
    );
  await page.goto(base + "?" + (software ? "low&" : "") + query);
  await page.waitForFunction(() => window.omb);
  return page;
}
const mode = (p, what) => p.waitForFunction((m) => window.omb.mode === m, what);
async function hand(p) {
  await p.waitForSelector("#draft .card");
  await p.waitForTimeout(820);
  const codes = await p.locator(".card").evaluateAll((a) => a.map((b) => Number(b.dataset.card)));
  assert.deepEqual(codes, await p.evaluate(() => window.omb.g.cards));
  return codes;
}
async function keyboard(p) {
  await p.click("#go");
  await hand(p);
  await p.keyboard.press("2");
  await mode(p, "fight");
  const idle = () => p.evaluate(() => [window.omb.g.tick, window.omb.g.charges]);
  const before = await idle();
  await p.focus("#mute");
  await p.keyboard.press("Shift+Tab");
  assert.equal(await p.evaluate(() => document.activeElement.id), "pause");
  await p.keyboard.press("Space");
  await p.waitForSelector("#veil[open]");
  assert.deepEqual(await idle(), before);
  assert.match(await p.innerText("#veil .controls"), /Space/);
  await p.click("#veil [data-sound]");
  assert(await p.evaluate(() => window.omb.sfx.muted));
  await p.keyboard.press("m");
  assert.equal(await p.evaluate(() => window.omb.sfx.muted), false);
  await p.keyboard.press("Escape");
  await p.waitForSelector("#veil", { state: "detached" });
  await p.keyboard.down("w");
  await p.waitForFunction(() => window.omb.g.tick > 3 && window.omb.g.py < 0);
  await p.keyboard.up("w");
  console.log("PASS focused controls, Shift+Tab, Escape and movement");
}
async function offline() {
  const p = await open("net=testnet");
  assert.equal(await p.locator("#live").count(), 0);
  assert.match(await p.innerText("#menu"), /Testnet unavailable/);
  await p.click("#menu [data-sound]");
  assert(await p.evaluate(() => window.omb.sfx.muted));
  await p.reload();
  await p.waitForSelector("#menu [data-sound].silent");
  await p.keyboard.press("m");
  assert.equal(await p.evaluate(() => window.omb.sfx.muted), false);
  await p.click("#guide");
  assert.match(await p.innerText("#veil .controls"), /WASD/);
  await p.keyboard.press("Escape");
  await keyboard(p);
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Leave practice" }).click();
  await mode(p, "menu");
  await p.click("#rush");
  await hand(p);
  assert.match(await p.innerText("#draft"), /Blade Rush/);
  await p.keyboard.press("1");
  await mode(p, "fight");
  assert.equal(await p.innerText("#clock span"), "30s");
  await p.keyboard.press("Escape");
  await p.waitForSelector("#veil[open]");
  assert.equal(await p.evaluate(() => window.omb.g.tick), 0);
  await p.keyboard.press("Escape");
  await p.waitForSelector("#veil", { state: "detached" });
  // Advance the local simulation clock to exercise the final frame at any frame rate.
  await p.evaluate(() => {
    const { bytes } = window.omb.g;
    const data = new DataView(bytes.buffer, bytes.byteOffset);
    data.setUint32(8, 123, true);
    data.setUint32(12, 899, true);
  });
  await p.keyboard.down("w");
  await mode(p, "end");
  await p.keyboard.up("w");
  assert.equal(await p.evaluate(() => window.omb.g.tick), 900);
  assert.match(await p.innerText("#end"), /Time’s up/);
  assert.equal(await p.evaluate(() => localStorage.getItem("omb.rush.v1")), "123");
  assert.equal(await p.evaluate(() => localStorage.getItem("omb.best")), null);
  await p.click("#again");
  await hand(p);
  await p.keyboard.press("2");
  await mode(p, "fight");
  assert.equal(await p.innerText("#clock span"), "30s");
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Leave Rush" }).click();
  await mode(p, "menu");
  assert.match(await p.innerText("#rush"), /123/);
  console.log("PASS Rush timeout, isolated record, retry and exit");
  await p.click("#daily");
  const first = await hand(p);
  assert.match(await p.innerText("#draft h2"), /Daily Challenge/);
  await p.keyboard.press("1");
  await mode(p, "fight");
  await p.waitForSelector("#cells .ready");
  assert.equal(await p.locator("#cells .ready").count(), await p.evaluate(() => window.omb.g.charges));
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Leave challenge" }).click();
  await mode(p, "menu");
  await p.click("#daily");
  assert.deepEqual(await hand(p), first);
  assert.equal(await p.evaluate(() => window.omb.run.live), false);
  console.log("PASS daily practice rematch and charge display");
  await p.close();
  const phone = await open("net=practice&wave=5", true);
  await phone.tap("#guide");
  assert.match(await phone.innerText("#veil .controls"), /Swipe/);
  assert.match(await phone.innerText("#veil .controls"), /Tap Controls/);
  await phone.tap("#veil .btn");
  await phone.tap("#go");
  await hand(phone);
  await phone.tap("#draft [data-sound]");
  assert(await phone.evaluate(() => window.omb.sfx.muted));
  assert.equal(await phone.locator(".card").count(), 3);
  for (const [width, height] of [
    [320, 568],
    [667, 375],
    [844, 390],
    [390, 844],
  ]) {
    await phone.setViewportSize({ width, height });
    await phone.waitForTimeout(220);
    const cuts = await phone.evaluate(() =>
      [...document.querySelectorAll(".card,.card strong,.card p,#bank,#risk span")]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return (
            r.x < 0 ||
            r.y < 0 ||
            r.right > innerWidth + 1 ||
            r.bottom > innerHeight + 1 ||
            !r.height ||
            e.scrollWidth > e.clientWidth + 2
          );
        })
        .map((e) => [e.textContent, e.getBoundingClientRect().toJSON()]),
    );
    assert.deepEqual(cuts, [], "clipped at " + width + "x" + height + " " + JSON.stringify(cuts));
  }
  await phone.tap("#bank");
  await mode(phone, "end");
  assert.match(await phone.innerText("#end"), /Banked/);
  console.log("PASS rotating a pre-Shadow draft across four viewports, tap to bank");
  await phone.close();
}
async function local() {
  const p = await open();
  await p.locator("#board button[data-i]").first().click();
  await mode(p, "fight");
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Leave replay" }).click();
  await mode(p, "menu");
  await keyboard(p);
  await p.reload();
  await p.click("#live");
  await hand(p);
  assert.deepEqual(await p.evaluate(() => Object.keys(localStorage).filter((k) => /session/i.test(k))), []);
  await p.reload();
  await p.click("#recover");
  await p.getByRole("button", { name: "Keep for later" }).click();
  await mode(p, "menu");
  await p.click("#recover");
  await p.getByRole("button", { name: "Close unfinished run" }).click();
  await p.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("funds returned"));
  await p.reload();
  await p.click("#recover");
  await p.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("No pending"));
  console.log("PASS leaving a paused replay, new play, reload, decline recovery, reclaim once");
  await p.close();
}
async function fast() {
  const p = await open("", true);
  await p.tap("#live");
  const old = await hand(p);
  await p.waitForFunction(
    (cards) =>
      document.querySelector("#toast")?.textContent.includes("expired") && window.omb.g.cards.join() !== cards,
    old.join(),
    { timeout: 70000 },
  );
  const fresh = await hand(p);
  assert.notDeepEqual(old, fresh);
  await p.tap(".card >> nth=1");
  await mode(p, "fight");
  const c = fresh[1];
  assert.equal(await p.evaluate((id) => window.omb.g.ups[id], c & 127), c & 128 ? 2 : 1);
  await p.keyboard.press("Escape");
  await p.waitForSelector("#veil[open]");
  await p.waitForTimeout(6200);
  await p.keyboard.press("Escape");
  await mode(p, "end");
  const ack = await p.evaluate(() => [window.omb.run.stats.proven, window.omb.g.tick, window.omb.g.killer]);
  assert.deepEqual(ack, [0, 0, 6]);
  assert.match(await p.innerText("#end"), /too late/);
  console.log("PASS expired hand replaced, touch granted displayed card, paused deadline confirmed at tick zero");
  await p.close();
  const hidden = await open();
  await hidden.click("#live");
  await hand(hidden);
  await hidden.keyboard.press("1");
  await mode(hidden, "fight");
  const cdp = await hidden.context().newCDPSession(hidden);
  await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
  await new Promise((done) => setTimeout(done, 13400));
  await cdp.send("Page.setWebLifecycleState", { state: "active" });
  await hidden.bringToFront();
  await mode(hidden, "end");
  assert.deepEqual(
    await hidden.evaluate(() => [window.omb.run.stats.proven, window.omb.g.tick, window.omb.g.killer]),
    [0, 0, 6],
  );
  console.log("PASS suspended tab checks the slot deadline before playing");
  await hidden.close();
}
// Longer real-time milestone. A bot can lose, so run separately from CI.
async function milestone() {
  const p = await open("bot=1.65&live=1&bank=5");
  await p.waitForFunction(() => window.omb.mode === "end", null, { timeout: 160000 });
  const final = await p.evaluate(() => {
    const { g, run } = window.omb;
    return { wave: g.wave, phase: g.phase, score: g.score, tick: g.tick, proven: run.stats.proven };
  });
  console.log("Local run", final);
  assert.equal(final.wave, 5);
  assert.equal(final.phase, 3);
  assert.equal(final.proven, final.tick);
  assert.match(await p.innerText("#proof"), /Refund confirmed/);
  await p.click("#home");
  await p.locator("#board .me button[data-i]").click();
  await verifyPlayback(p, final.score);
  console.log("PASS live wave five bank, refund and matching replay");
}
async function replay() {
  const score = Number(process.argv[3]);
  assert(score > 0, "Pass the recorded score to replay");
  const p = await open();
  const row = p
    .locator("#board tr")
    .filter({ hasText: score.toLocaleString("en-US") })
    .first();
  await row.locator("button[data-i]").click();
  await verifyPlayback(p, score);
}
async function verifyPlayback(p, score) {
  await p.click("#fast");
  await p.waitForFunction(() => window.omb.mode === "end", null, { timeout: 90000 });
  assert.equal(await p.evaluate(() => window.omb.g.score), score);
  assert.match(await p.innerText("#end"), /Matched \d+ confirmed transactions/);
  console.log("PASS verified replay", score, await p.innerText("#end .why"));
  await p.close();
}
try {
  await { offline, local, fast, milestone, replay }[suite]();
  assert.deepEqual(errors, []);
} catch (e) {
  for (const page of browser.contexts().flatMap((c) => c.pages()))
    console.error((await page.locator("body").innerText()).slice(-420));
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  await srv.close();
}
