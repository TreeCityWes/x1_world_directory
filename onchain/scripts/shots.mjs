// Opens the client in real Chrome, lets the bot play, saves screenshots.
// usage: node scripts/shots.mjs <outDir> <name:WxH:query:sec,sec,...> ...
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
const [, , out, ...jobs] = process.argv,
  srv = await createServer({
    configFile: fileURLToPath(new URL("../client/vite.config.mjs", import.meta.url)),
    server: { port: 0, watch: null, hmr: false },
    logLevel: "warn",
  });
await srv.listen();
const base = srv.resolvedUrls.local[0],
  b = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: [
      ...(process.platform === "win32" ? ["--use-angle=d3d11"] : ["--enable-unsafe-swiftshader"]),
      "--enable-gpu",
      "--ignore-gpu-blocklist",
    ],
  });
for (const j of jobs) {
  const [name, size, query, at] = j.split(":"),
    [width, height] = size.split("x").map(Number),
    touch = width < 700 || (height < 500 && width < 1000),
    p = await b.newPage({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
      deviceScaleFactor: touch ? 2 : 1,
    }),
    errs = [];
  p.on("pageerror", (e) => errs.push(String(e.stack ?? e).slice(0, 600)));
  p.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errs.push(m.text().slice(0, 900));
  });
  await p.goto(base + (query ? "?" + query : ""));
  try {
    await p.waitForFunction(() => window.omb, undefined, { timeout: 25000 });
  } catch {
    console.log(name, "did not start", errs);
    process.exitCode = 1;
    await p.close();
    continue;
  }
  await p.evaluate(() => {
    const renderer = window.omb.view.world.renderer;
    renderer.info.autoReset = false;
    let prev = 0,
      start = 0;
    window.__f = [];
    window.__said = [];
    new MutationObserver(() => {
      for (const id of ["proof", "toast", "veil", "chain"]) {
        const t = document.getElementById(id)?.textContent.trim();
        if (t && window.__said.at(-1) !== t && (id !== "chain" || window.__said.length < 12))
          window.__said.push(t);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    const f = (t) => {
      const info = renderer.info.render;
      if (!start) start = t;
      if (prev && t > start + 800)
        window.__f.push([
          t - prev,
          info.calls,
          info.triangles,
          renderer.domElement.width,
          renderer.domElement.height,
          window.omb.view.world.blades.geometry.instanceCount,
        ]);
      prev = t;
      renderer.info.reset();
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  // a job named idle-* starts by hand, takes the first card and then does nothing
  if (name.startsWith("idle")) {
    await p.click("#go");
    setTimeout(() => p.keyboard.press("1").catch(() => {}), 2600);
  }
  // live-die does the same on X1
  if (name.startsWith("live-die")) {
    await p.click("#live");
    await p.waitForSelector(".card", { timeout: 20000 });
    await p.waitForTimeout(500);
    await p.keyboard.press("1");
    await p.waitForTimeout(900);
    await p.keyboard.press("KeyW", { delay: 200 });
  }
  // watch-* plays back the best run on the board, watch-last the lowest one; -fast in the name speeds it up
  if (name.startsWith("watch")) {
    const rows = p.locator("#board button[data-i]");
    await (name.includes("last") ? rows.last() : rows.first()).click();
    if (name.includes("fast")) await p.click("#fast", { timeout: 30000 });
  }
  const t0 = Date.now();
  for (const s of at.split(",").map(Number)) {
    await p.waitForTimeout(Math.max(0, s * 1000 - (Date.now() - t0)));
    if (!name.startsWith("bench")) {
      if (process.env.SHOT_FORMAT === "jpeg") await p.screenshot({ path: `${out}/${name}-${s}.jpg`, quality: 91 });
      else await p.screenshot({ path: `${out}/${name}-${s}.png` });
    }
  }
  if (name.includes("boom")) {
    await p.evaluate(() => {
      const { g, view } = window.omb;
      view.boom(g.px - 2, g.py + 4, 3.2, 1);
    });
    await p.waitForTimeout(50);
    await p.screenshot({ path: `${out}/${name}-boom.png` });
  }
  if (name.includes("leave")) {
    await p.click("#leave", { timeout: 5000 });
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${out}/${name}-left.png` });
  }
  const said = await p.evaluate(() => window.__said ?? []);
  console.log(
    name,
    JSON.stringify(
      await p.evaluate(() => {
        const { g, mode, view } = window.omb,
          frames = window.__f,
          n = frames.length;
        const quant = (index, q = 0.5) =>
          frames.map((f) => f[index]).sort((a, b) => a - b)[Math.max(0, Math.ceil(n * q) - 1)];
        const time = frames.reduce((t, f) => t + f[0], 0);
        return {
          mode,
          wave: g.wave,
          tick: g.tick,
          kills: g.kills,
          score: g.score,
          hearts: g.hearts,
          frames: n,
          fps: time ? +((n * 1000) / time).toFixed(1) : null,
          p95ms: n ? +quant(0, 0.95).toFixed(2) : null,
          medianDraws: quant(1),
          medianTriangles: quant(2),
          canvas: [quant(3), quant(4)],
          grass: quant(5),
        };
      }),
    ),
    errs.length ? [...new Set(errs)].slice(0, 6) : "no errors",
    /^(live|watch)/.test(name) ? said.join("\n   | ") : "",
  );
  if (errs.length) process.exitCode = 1;
  await p.close();
}
await b.close();
await srv.close();
process.exit(process.exitCode ?? 0);
