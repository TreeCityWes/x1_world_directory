/** Plays by hand: real touch events on a phone-sized page, then a pause in the middle of a run on X1 (needs localnet). */
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { sampleValidatorFrames } from "./validator-browser.mjs";
const srv = await createServer({
  configFile: fileURLToPath(new URL("../client/vite.config.mjs", import.meta.url)),
  server: { port: 0, watch: null, hmr: false },
  logLevel: "warn",
});
await srv.listen();
const base = srv.resolvedUrls.local[0];
const b = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    ...(process.platform === "win32" ? ["--use-angle=d3d11"] : ["--enable-unsafe-swiftshader"]),
    "--enable-gpu",
    "--ignore-gpu-blocklist",
  ],
});
let bad = 0;
const say = (ok, what, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "ok  " : "BAD ", what, more);
};
const open = async (o, live = false) => {
  const software = process.env.GITHUB_ACTIONS === "true";
  const p = await b.newPage(software ? { ...o, deviceScaleFactor: 0.5 } : o),
    errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  if (live) await sampleValidatorFrames(p);
  await p.goto(software ? base + "?low" : base);
  await p.waitForFunction(() => window.omb, undefined, { timeout: 25000 });
  return {
    p,
    errs,
    at: () =>
      p.evaluate(() => {
        const { g, mode } = window.omb;
        return { x: g.px, y: g.py, tick: g.tick, charges: g.charges, mode, wave: g.wave, phase: g.phase };
      }),
  };
};

async function touch() {
  const { p, errs, at } = await open({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    }),
    cdp = await p.context().newCDPSession(p);
  const send = (type, pts) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([id, x, y]) => ({ id, x, y })) });
  await p.tap("#go");
  await p.waitForSelector(".card");
  await p.waitForTimeout(700);
  await p.tap(".card >> nth=1");
  await p.waitForFunction(() => window.omb.mode === "fight");
  await p.waitForTimeout(500);
  const a = await at();
  say(a.tick === 0, "touch: the first wave waits for a finger", `tick ${a.tick}`);
  await send("touchStart", [[4, 300, 600]]);
  await send("touchMove", [[4, 300, 525]]);
  await p.waitForTimeout(150);
  say(await p.evaluate(() => window.omb.view.aim?.z < -0.9), "touch: swipe previews upward dash");
  await send("touchCancel", []);
  await p.waitForTimeout(180);
  const cancelled = await at();
  say(cancelled.tick === 0 && cancelled.charges === a.charges, "touch: cancelling the swipe spends no charge");
  await send("touchStart", [[1, 90, 600]]);
  for (let i = 1; i <= 6; i++) await send("touchMove", [[1, 90 - i * 9, 600]]);
  await p.waitForTimeout(600);
  const c = await at();
  say(
    c.x < a.x - 0.8 && Math.abs(c.y - a.y) < 0.8,
    "touch: a left drag walks left",
    `${a.x.toFixed(1)},${a.y.toFixed(1)} to ${c.x.toFixed(1)},${c.y.toFixed(1)}`,
  );
  // each call names only the finger that changed
  await p.evaluate(() => {
    window.__p = [];
    for (const t of ["pointerdown", "pointerup", "pointercancel"])
      addEventListener(
        t,
        (e) => window.__p.push(`${t.slice(7)}@${Math.round(e.clientX)},${Math.round(e.clientY)}`),
        true,
      );
  });
  await send("touchStart", [[2, 300, 600]]);
  for (let i = 1; i <= 4; i++) await send("touchMove", [[2, 300, 600 - i * 22]]);
  const d0 = await at();
  await send("touchEnd", [[2, 300, 512]]);
  await p.waitForTimeout(260);
  const heard = await p.evaluate(() => window.__p.join(" ")),
    stick = await p.evaluate(() => {
      const o = window.omb;
      return o.g.charges;
    });
  const d = await at();
  say(
    d.y < d0.y - 1.5,
    "touch: a swipe up on the right dashes up while the left thumb still walks",
    `${d0.x.toFixed(1)},${d0.y.toFixed(1)} to ${d.x.toFixed(1)},${d.y.toFixed(1)}; page heard ${heard}; charges ${d0.charges} to ${stick}`,
  );
  await send("touchEnd", [[1, 36, 600]]);
  say(!errs.length, "touch: no page errors", errs.join());
  await p.close();
}
async function pause() {
  const { p, errs, at } = await open({ viewport: { width: 1280, height: 720 } }, true);
  await p.click("#live");
  await p.waitForSelector(".card", { timeout: 25000 });
  await p.waitForTimeout(500);
  await p.keyboard.press("1");
  await p.waitForFunction(() => window.omb.mode === "fight");
  await p.waitForTimeout(300);
  await p.keyboard.down("KeyD");
  await p.waitForFunction(() => window.omb.g.tick > 5);
  await p.keyboard.up("KeyD");
  await p.keyboard.press("Escape");
  await p.waitForSelector("#veil[open]");
  const a = await at();
  await p.waitForTimeout(3000);
  const c = await at();
  say(a.tick > 5 && c.tick === a.tick, "X1: pause stops the fight", `tick ${a.tick}, still ${c.tick}`);
  await p.keyboard.press("Escape");
  // Resume verifies the run with the validator before advancing. Require
  // progress well before the 12-second automatic resume can trigger.
  await p.waitForFunction(
    (tick) => !document.querySelector("#veil[open]") && window.omb.g.tick > tick,
    c.tick,
    { timeout: 5000 },
  );
  say((await at()).tick > c.tick, "X1: the same key resumes it");
  await p.keyboard.press("Escape");
  await p.waitForSelector("#veil[open]");
  const d = await at();
  await p.waitForTimeout(10500);
  const e = await at();
  say(
    e.tick > d.tick,
    "X1: pause time is limited, then the fight restarts by itself",
    `tick ${d.tick} to ${e.tick}`,
  );
  // Some opening cards clear the wave even after the player stops moving.
  // In that case the run waits for a bank decision before it can settle.
  try {
    await p.waitForSelector("#end, #bank", { timeout: 45000 });
    if (await p.locator("#bank").isVisible()) {
      await p.waitForTimeout(500); // Draft choices ignore input during the first 320 ms.
      await p.click("#bank");
      await p.waitForSelector("#end", { timeout: 30000 });
    }
    await p.waitForSelector("#proof:not(:empty)", { timeout: 20000 });
  } catch (err) {
    console.error("Pause settlement", await at(), (await p.innerText("body")).slice(-350), errs);
    throw err;
  }
  const t = await p.evaluate(() => document.getElementById("end").innerText.replace(/\s+/g, " "));
  say(
    /X1 replayed all/.test(t) && /Refund confirmed/.test(t) && !/too late|differently/.test(t),
    "X1: a paused run still settles",
    t.slice(0, 260),
  );
  say(!errs.length, "X1: no page errors", errs.join());
  await p.close();
}
const only = process.argv[2];
await Promise.all([
  only !== "pause" && touch().catch((e) => say(false, "touch", String(e).slice(0, 400))),
  only !== "touch" && pause().catch((e) => say(false, "pause", String(e).slice(0, 400))),
]);
await b.close();
await srv.close();
console.log(bad ? `FAIL: ${bad}` : "PASS");
process.exit(bad ? 1 : 0);
