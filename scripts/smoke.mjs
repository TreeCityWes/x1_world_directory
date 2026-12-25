/**
 * Boot-and-play smoke test — the game must START, RENDER, and TICK.
 *
 *   npm run build && node scripts/smoke.mjs
 *
 * Asserts, in a real headless Chrome (playwright-core, system browser):
 *   1. the landing menu renders (start button present)
 *   2. a run starts and the time-attack countdown TICKS DOWN
 *   3. the WebGL scene actually draws (renderer draw calls > threshold —
 *      catches the black-canvas class of regression)
 *   4. holding W moves the world (planet quaternion changes)
 *   5. if a rigged hero is in the scene, its bones animate while moving
 *      (the floating-legs regression, permanently pinned)
 *   6. zero page errors / uncaught exceptions end to end
 *
 * Exit code 0 = pass. Non-zero = fail with a reason list.
 */
import { spawn, spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { collectNearestBeacon } from "./smoke-contact.mjs";

const PORT = 3210;
const ORIGIN = `http://localhost:${PORT}`;
const URL = ORIGIN + (process.env.SMOKE_WORLD === "classic" ? "/?world=classic" : "/");
const failures = [];
const note = (s) => console.log(`  ${s}`);
const fail = (s) => {
  failures.push(s);
  console.error(`  ✗ ${s}`);
};
const pass = (s) => console.log(`  ✓ ${s}`);

// ---- 1. serve the production build ----
console.log("smoke: starting next start on :" + PORT);
const server = spawn(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["next", "start", "-p", String(PORT)],
  { stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" },
);
server.stderr.on("data", (d) => process.stderr.write(`[next] ${d}`));

// Windows: server.kill() only kills the npx shell wrapper — the node child
// keeps the port and poisons the NEXT run with EADDRINUSE. Kill the tree.
const killServer = () => {
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* already gone */
    }
  } else {
    server.kill();
  }
};

const up = await (async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(URL);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
})();
if (!up) {
  console.error("smoke: server never came up — did you run `next build` first?");
  killServer();
  process.exit(1);
}

// ---- 2. drive a real browser ----
// system Chrome (CI ubuntu images ship it); fall back to Edge on Windows
let browser;
for (const channel of ["chrome", "msedge"]) {
  try {
    browser = await chromium.launch({ channel, headless: true });
    break;
  } catch {
    /* try next channel */
  }
}
if (!browser) {
  console.error("smoke: no system Chrome/Edge found for playwright-core");
  killServer();
  process.exit(1);
}

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") pageErrors.push(m.text());
});

try {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30_000 });

  // DOM-dispatched clicks: Playwright's actionability check fights the
  // framer-motion roster cards (whileHover keeps them animating under the
  // pointer), and text-locators are brittle here ("Balanced Starter …
  // your first run" matches /start .* run/ when the ninja card is
  // unselected). Element.click() sidesteps both.
  const clickButton = (pattern) =>
    page.evaluate((src) => {
      const rx = new RegExp(src, "i");
      const b = [...document.querySelectorAll("button")].find((el) => rx.test(el.textContent));
      if (b) b.click();
      return !!b;
    }, pattern);

  // menu is the landing experience — one primary "Play" CTA
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((b) => /^\s*play\s*$/i.test(b.textContent)),
    undefined,
    { timeout: 30_000 },
  );
  pass("landing menu rendered");
  await page.locator('a[href="/one-more-block"]').waitFor({ state: "visible" });
  pass("desktop game menu links to One More Block");

  // the canvas debug hook mounts with the 3D bundle
  await page.waitForFunction(() => !!window.__x1dbg, undefined, { timeout: 30_000 });
  pass("3D scene mounted (__x1dbg)");

  // play as JACK — he's the RIGGED hero, which makes the gait probe below a
  // required assertion instead of a skip (a fresh browser defaults to the
  // procedural ninja, whose limbs three can't probe by bone name)
  const jackSelected = await clickButton("Jack Levin");
  if (!jackSelected) note("Jack roster card not found — running default character");

  if (!(await clickButton("^\\s*play\\s*$"))) {
    // dump state — a missing asset 404 escalates to Next's error page here
    const body = await page.evaluate(() => document.body.innerText.slice(0, 200));
    throw new Error(`start button vanished; body: ${body}; errors: ${JSON.stringify(pageErrors)}`);
  }

  // countdown: grab mm:ss twice — it must tick DOWN (time attack is live)
  const clock = async () => {
    const txt = await page.evaluate(() => document.body.innerText);
    const m = txt.match(/(\d+):(\d{2})/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  };
  // Poll until the clock DECREASES. The game loop clamps dt at 0.05s/frame,
  // so on a software-GL CI runner at ~3fps game time crawls (~0.15 game-s
  // per wall-s) — a fixed 2.5s gap reads the same mm:ss twice and lies.
  await page.waitForTimeout(1500);
  const t1 = await clock();
  let t2 = t1;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1000);
    t2 = await clock();
    if (t1 !== null && t2 !== null && t2 < t1) break;
  }
  if (t1 === null || t2 === null) fail(`countdown not found in HUD (t1=${t1}, t2=${t2})`);
  else if (t2 >= t1) fail(`countdown not ticking (stuck at ${t1}s for 45s)`);
  else pass(`countdown ticks (${t1}s -> ${t2}s)`);

  // real rendering: wait for AT LEAST one full frame, then judge total calls
  // against a black-canvas baseline. Two traps here: info.autoReset zeroes
  // the counter every frame (a point read lands on 0-1), and CI's software
  // GL manages ~1 frame per 400ms — so any fixed calls-per-window threshold
  // is really a frame-rate assertion. One healthy frame is ~85+ calls; an
  // empty scene is composer overhead only (~3-5).
  const draw = await page.evaluate(async () => {
    const info = window.__x1dbg?.gl?.info;
    if (!info) return { calls: 0, frames: 0 };
    const f0 = info.render.frame;
    info.autoReset = false;
    info.reset();
    const deadline = Date.now() + 5000;
    while (info.render.frame - f0 < 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const out = { calls: info.render.calls, frames: info.render.frame - f0 };
    info.autoReset = true;
    return out;
  });
  if (draw.frames < 1) fail("renderer produced no frames in 5s");
  else if (draw.calls < 30)
    fail(`suspiciously few draw calls (${draw.calls} over ${draw.frames} frames) — black canvas?`);
  else pass(`scene draws (${draw.calls} calls over ${draw.frames} frame${draw.frames > 1 ? "s" : ""})`);

  // movement: hold W, the planet must rotate under the hero
  const quatBefore = await page.evaluate(() => {
    let q = null;
    window.__x1dbg.scene.traverse((o) => {
      // the planet group is the rotating parent of the ocean sphere mesh
      if (!q && o.isMesh && o.geometry?.type === "SphereGeometry" && o.parent?.isGroup) {
        const p = o.parent.quaternion;
        q = [p.x, p.y, p.z, p.w];
      }
    });
    return q;
  });
  await page.keyboard.down("w");
  await page.waitForTimeout(1500);
  const quatAfter = await page.evaluate(() => {
    let q = null;
    window.__x1dbg.scene.traverse((o) => {
      if (!q && o.isMesh && o.geometry?.type === "SphereGeometry" && o.parent?.isGroup) {
        const p = o.parent.quaternion;
        q = [p.x, p.y, p.z, p.w];
      }
    });
    return q;
  });
  if (!quatBefore || !quatAfter) fail("planet group not found for movement probe");
  else {
    const delta = quatBefore.reduce((s, v, i) => s + Math.abs(v - quatAfter[i]), 0);
    if (delta < 1e-4) fail(`W does not move the world (quat delta ${delta})`);
    else pass(`movement works (quat delta ${delta.toFixed(4)})`);
  }

  // gait: if a rigged hero exists (skinned mesh), bones must move while running
  const gait = await page.evaluate(async () => {
    let sm = null;
    window.__x1dbg.scene.traverse((o) => {
      if (o.isSkinnedMesh && !sm) sm = o;
    });
    if (!sm) return { skinned: false };
    const bone =
      sm.skeleton.bones.find((b) => /Foot|LowerLeg/i.test(b.name)) ?? sm.skeleton.bones[0];
    const samples = [];
    for (let i = 0; i < 6; i++) {
      samples.push(bone.rotation.x);
      await new Promise((r) => setTimeout(r, 140));
    }
    return { skinned: true, spread: Math.max(...samples) - Math.min(...samples) };
  });
  if (!gait.skinned) {
    // selecting Jack means a skinned rig MUST be in the scene — its absence
    // is itself a regression (model failed to load / branch removed the rig)
    if (jackSelected) fail("Jack selected but no skinned rig in scene");
    else note("no rigged hero in scene — gait probe skipped");
  } else if (gait.spread < 0.05)
    fail(`rigged hero legs frozen while running (spread ${gait.spread})`);
  else pass(`rigged gait animates (bone spread ${gait.spread.toFixed(2)} rad)`);
  await page.keyboard.up("w");

  // crowds render through InstancedMesh batches — once mobs are alive, at
  // least one batch must be drawing instances
  const batched = await page
    .waitForFunction(
      () => {
        let live = 0;
        window.__x1dbg.scene.traverse((o) => {
          if (o.isInstancedMesh && o.visible && o.count > 0) live = Math.max(live, o.count);
        });
        return live || null;
      },
      undefined,
      { timeout: 30_000, polling: 500 },
    )
    .then((h) => h.jsonValue())
    .catch(() => 0);
  if (!batched) fail("no instanced batch drew anything after 30s of play");
  else pass(`instanced batches draw (${batched} instances in the busiest batch)`);

  // Lost keyup events and key-repeat must not unpause a player into danger.
  await page.keyboard.down("w");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.getByRole("heading", { name: "Paused", exact: true }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", repeat: true })));
  if (!(await page.getByRole("heading", { name: "Paused", exact: true }).isVisible())) fail("repeated Escape unpaused the run");
  else pass("focus loss pauses and repeated Escape stays paused");
  await page.getByText("Evolution recipes", { exact: true }).click();
  if (!(await page.getByText("Chain Reaction", { exact: true }).isVisible())) fail("evolution recipes did not open");
  else pass("evolution recipes are readable from pause");
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page.waitForTimeout(500);
  if (await page.evaluate(() => window.__x1_move.inputActive)) fail("movement key stayed held after losing focus");
  else pass("lost keyup does not cause stuck movement on resume");
  await page.keyboard.up("w");

  // Mobile contract: the primary action is visible immediately, the default
  // Ninja does not fetch other heroes, and active play owns the full viewport.
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const mobileErrors = [];
  mobile.on("pageerror", (e) => mobileErrors.push(String(e)));
  mobile.on("console", (m) => {
    if (m.type() === "error") mobileErrors.push(m.text());
  });
  await mobile.goto(URL, { waitUntil: "networkidle", timeout: 30_000 });
  await mobile.locator('a[href="/one-more-block"]').waitFor({ state: "visible" });
  pass("mobile game menu links to One More Block");
  const mobileMenu = await mobile.evaluate(() => {
    const start = [...document.querySelectorAll("button")].find(
      (b) => /^\s*play\s*$/i.test(b.textContent) && b.getBoundingClientRect().height > 0,
    );
    const rect = start?.getBoundingClientRect();
    const resources = performance.getEntriesByType("resource");
    return {
      startBottom: rect?.bottom ?? Infinity,
      viewport: window.innerHeight,
      bytes: resources.reduce((sum, r) => sum + r.transferSize, 0),
      models: resources.filter((r) => r.name.endsWith(".glb")).map((r) => r.name),
      fullProjectImages: resources.filter((r) => /\/projects\/[^/]+\.(png|svg)$/.test(r.name))
        .length,
    };
  });
  if (mobileMenu.startBottom > mobileMenu.viewport)
    fail(`mobile start action is below the fold (${mobileMenu.startBottom}px)`);
  else pass("mobile start action is visible");
  const unusedHero = mobileMenu.models.find((url) =>
    /\/(capybara|cryptobro|jack_anim)\.glb$/.test(url),
  );
  if (unusedHero) fail(`default Ninja fetched an unused hero model (${unusedHero})`);
  else pass("mobile loads only selected-character assets");
  if (mobileMenu.fullProjectImages > 0)
    fail(`mobile fetched ${mobileMenu.fullProjectImages} full project screenshots`);
  else pass("mobile directory uses thumbnails");
  if (mobileMenu.bytes > 2 * 1024 * 1024)
    fail(`mobile startup transfer exceeds 2 MiB (${(mobileMenu.bytes / 1024 / 1024).toFixed(2)} MiB)`);
  else pass(`mobile startup transfer ${(mobileMenu.bytes / 1024 / 1024).toFixed(2)} MiB`);

  for (const name of ["Hero", "Difficulty"]) {
    const group = mobile.getByRole("radiogroup", { name });
    const selected = group.locator('[aria-checked="true"]');
    const initial = await selected.textContent();
    await selected.press("ArrowRight");
    if ((await selected.textContent()) === initial || await group.locator('[tabindex="0"]:focus').count() !== 1)
      fail(name + " arrow navigation did not move selection and focus together");
    await selected.press("ArrowLeft");
    if ((await selected.textContent()) !== initial) fail(name + " arrow navigation failed to restore selection");
    else pass(name + " supports keyboard navigation");
  }

  const mobileStarted = await mobile.evaluate(() => {
    const start = [...document.querySelectorAll("button")].find(
      (b) => /^\s*play\s*$/i.test(b.textContent) && b.getBoundingClientRect().height > 0,
    );
    start?.click();
    return !!start;
  });
  if (!mobileStarted) fail("mobile start action could not be activated");
  await mobile.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas")?.getBoundingClientRect();
      return (canvas?.height ?? 0) >= window.innerHeight * 0.95;
    },
    undefined,
    { timeout: 12_000 },
  );
  const mobilePlay = await mobile.evaluate(() => {
    const canvas = document.querySelector("canvas")?.getBoundingClientRect();
    const pause = document.querySelector('button[aria-label="pause"]')?.getBoundingClientRect();
    const sidePanel = document.querySelector("aside");
    return {
      canvasHeight: canvas?.height ?? 0,
      viewport: window.innerHeight,
      overflowLocked:
        document.documentElement.style.overflow === "hidden" &&
        document.body.style.overflow === "hidden",
      pauseSize: Math.min(pause?.width ?? 0, pause?.height ?? 0),
      sidePanelVisible: !!sidePanel?.getClientRects().length,
    };
  });
  if (mobilePlay.canvasHeight < mobilePlay.viewport * 0.95)
    fail(`mobile canvas is not full-height (${mobilePlay.canvasHeight}/${mobilePlay.viewport}px)`);
  else pass("mobile play is full-height");
  if (!mobilePlay.overflowLocked) fail("mobile page scrolling remains enabled during play");
  else pass("mobile page scrolling locks during play");
  if (mobilePlay.pauseSize < 44) fail(`mobile pause target is only ${mobilePlay.pauseSize}px`);
  else pass("mobile pause target is 44px");
  if (mobilePlay.sidePanelVisible) fail("desktop side panel remains visible during mobile play");
  else pass("mobile play hides the below-game side panel");
  for (const [width, height] of [[844, 390], [768, 1024], [1024, 768], [390, 844]]) {
    await mobile.setViewportSize({ width, height });
    for (const selector of ['[data-game-stick]', 'button[aria-label="dash"]']) {
      await mobile.locator(selector).tap({ trial: true, timeout: 5000 });
    }
    pass('touch controls reachable at ' + width + 'x' + height);
  }
  if (mobileErrors.length) fail(`mobile page errors:\n    ${mobileErrors.slice(0, 5).join("\n    ")}`);
  else pass("zero mobile page errors");
  await mobile.close();

  // CAPY's GLB embeds its skin as a blob-backed texture. CSP must allow the
  // ImageBitmapLoader blob fetch or the character silently renders white.
  const capyPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const capyErrors = [];
  capyPage.on("pageerror", (e) => capyErrors.push(String(e)));
  capyPage.on("console", (m) => {
    if (m.type() === "error") capyErrors.push(m.text());
  });
  await capyPage.goto(URL, { waitUntil: "networkidle", timeout: 30_000 });
  // pick Jack first so CAPY isn't already selected (re-clicking a selected
  // roster card is a no-op and skips the model fetch the probe watches for)
  await capyPage.evaluate(() => {
    const jack = [...document.querySelectorAll("button")].find((b) => /Jack Levin/i.test(b.textContent));
    jack?.click();
  });
  await capyPage.waitForTimeout(400);
  const capySelected = await capyPage.evaluate(() => {
    const card = [...document.querySelectorAll("button")].find((b) =>
      /CAPY\s*$/.test(b.textContent),
    );
    card?.click();
    return !!card;
  });
  if (!capySelected) fail("CAPY roster card not found");
  await capyPage.waitForFunction(
    () =>
      performance.getEntriesByType("resource").some((r) => r.name.endsWith("/models/capybara.glb")),
    undefined,
    { timeout: 10_000 },
  );
  const capyLoaded = await capyPage.evaluate(() =>
    performance.getEntriesByType("resource").some((r) => r.name.endsWith("/models/capybara.glb")),
  );
  if (!capyLoaded) fail("CAPY model was not requested after selection");
  else pass("CAPY model loads on selection");
  if (capyErrors.length) fail(`CAPY texture errors:\n    ${capyErrors.slice(0, 5).join("\n    ")}`);
  else pass("CAPY embedded texture loads without errors");
  await capyPage.close();

  // Privacy settings / full storage must not break boot or starting a run.
  const privatePage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const privateErrors = [];
  privatePage.on("pageerror", (e) => privateErrors.push(String(e)));
  await privatePage.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Storage blocked", "SecurityError"); } });
  });
  await privatePage.goto(URL, { waitUntil: "networkidle", timeout: 30_000 });
  await privatePage.getByRole("button", { name: "Play", exact: true }).click();
  await privatePage.getByRole("button", { name: "pause", exact: true }).waitFor();
  await privatePage.getByRole("button", { name: "pause", exact: true }).click();
  await privatePage.getByRole("heading", { name: "Paused", exact: true }).waitFor();
  if (privateErrors.length) fail(`blocked storage caused page errors: ${privateErrors.join("; ")}`);
  else pass("game starts and pauses with browser storage blocked");
  await privatePage.close();

  // Recover two separate worlds and render a persisted, character-specific
  // recap. Fixtures only seed browser storage; they never claim a score.
  const recovery = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  recovery.on("pageerror", e => pageErrors.push(String(e)));
  await recovery.addInitScript(() => {
    if (sessionStorage.getItem("smoke-seeded")) return;
    for (const world of ["big", "classic"]) sessionStorage.setItem(`x1world_pending_run_v2_${world}`, JSON.stringify({
      world, score: world === "big" ? 451 : 123, diff: "normal", proof: null,
      stats: { t: 90, kills: 23, damage: 400, captured: 1, win: false },
      recap: { character: "jack", upgrades: { multishot: 3, firerate: 3 }, siteBonuses: { dmg: 0.1 }, deathCause: "rug", ending: "dead", previousBest: 400 },
    }));
    sessionStorage.setItem("smoke-seeded", "1");
  });
  await recovery.goto(ORIGIN, { waitUntil: "networkidle" });
  await recovery.getByRole("button", { name: "Review run", exact: true }).click();
  await recovery.getByRole("heading", { name: "Nearest evolution", exact: true }).waitFor();
  const recapLayout = await recovery.getByRole("dialog").evaluate(el => ({
    overflows: el.scrollWidth > el.clientWidth + 1,
    pageLocked: document.documentElement.style.overflow === "hidden" && document.body.style.overflow === "hidden",
  }));
  if (recapLayout.overflows || !recapLayout.pageLocked) fail("mobile results overflow horizontally or leave the page scrolling behind the dialog");
  else pass("mobile recap has one scroll area and no horizontal overflow");
  if (!(await recovery.getByText("XEN Detonation", { exact: true }).isVisible())) fail("recap lost the saved character's evolution names");
  else pass("saved recap shows build, death cause and nearest evolution on mobile");
  if (!(await recovery.getByRole("heading", { name: "Rug pulled", exact: true }).isVisible())) fail("saved death cause was lost");
  await recovery.getByRole("button", { name: "Menu", exact: true }).click();
  await recovery.getByRole("link", { name: "play the original small planet" }).click();
  await recovery.getByText("Last run:", { exact: false }).waitFor();
  if (!(await recovery.getByText("Last run:", { exact: false }).innerText()).includes("123")) fail("classic displayed the big world's saved score");
  await recovery.getByRole("link", { name: "play the big world" }).click();
  await recovery.getByText("Last run:", { exact: false }).waitFor();
  if (!(await recovery.getByText("Last run:", { exact: false }).innerText()).includes("451")) fail("world switching lost the big world's saved score");
  else pass("world switching restores each world's own unclaimed score");

  // A normal scored run must collect a visible beacon while the player is
  // still moving. Practice alone did not cover the reported failure.
  const contactPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await contactPage.goto(ORIGIN);
  await contactPage.getByRole("button", { name: "Play", exact: true }).click();
  const contact = await collectNearestBeacon(contactPage);
  if (contact.before !== 0 || contact.after !== 1) fail("normal run did not collect exactly one beacon on contact");
  else pass("normal scored run collects a rendered beacon while moving, without stopping or holding");
  await contactPage.close();

  let practiceTokens = 0;
  recovery.on("request", req => { if (req.url().endsWith("/api/leaderboard/run")) practiceTokens++; });
  await recovery.getByRole("button", { name: "Practice controls · safe & unranked", exact: true }).click();
  const lesson = recovery.getByRole("region", { name: "Practice instructions" });
  await lesson.waitFor();
  await recovery.keyboard.down("w");
  await recovery.waitForFunction(() => document.querySelector('[aria-label="Practice instructions"]')?.textContent.includes("2 / 5"), null, { timeout: 12000 });
  await recovery.keyboard.up("w");
  await recovery.waitForFunction(() => document.querySelector('[aria-label="Practice instructions"]')?.textContent.includes("3 / 5"), null, { timeout: 15000 });
  // Move toward the drop until collected, then give the explanation time to finish.
  await recovery.keyboard.down("w");
  await recovery.waitForFunction(() => /Coin collected|4 \/ 5/.test(document.querySelector('[aria-label="Practice instructions"]')?.textContent ?? ""), null, { timeout: 10000 });
  await recovery.keyboard.up("w");
  await recovery.getByRole("heading", { name: "4 / 5 · Try a dash", exact: true }).waitFor();
  // Mobile uses the actual button, desktop uses Space/Shift.
  await recovery.getByRole("button", { name: "dash", exact: true }).click();
  await recovery.getByRole("heading", { name: "5 / 5 · Run through the gold ring", exact: true }).waitFor();
  await recovery.keyboard.down("w");
  await recovery.getByRole("heading", { name: "Ready for the horde", exact: true }).waitFor({ timeout: 12000 });
  await recovery.keyboard.up("w");
  if (practiceTokens !== 0) fail("practice requested a ranked run token");
  const savedPractice = await recovery.evaluate(() => JSON.parse(sessionStorage.getItem("x1world_pending_run_v2_big")));
  if (savedPractice.score !== 451) fail("practice replaced the unclaimed score");
  else pass("guided practice completes through real movement, auto-attacks, pickup, mobile dash and contact collection without ranking or losing scores");
  await recovery.getByRole("button", { name: "Start a real run", exact: true }).click();
  await recovery.getByLabel("time left", { exact: true }).waitFor();
  if (practiceTokens !== 1) fail("normal run after practice did not get exactly one ranked token");
  else pass("practice transitions into a normal scored run");
  await recovery.close();

  for (const path of ["/api/leaderboard", "/api/leaderboard/run", "/api/inscribe/send"]) {
    const invalid = await fetch(ORIGIN + path, { method: "POST", body: "null" });
    const oversized = await fetch(ORIGIN + path, { method: "POST", body: JSON.stringify({ x: "a".repeat(9000) }) });
    if (invalid.status !== 400 || oversized.status !== 413) fail(`${path} body validation returned ${invalid.status}/${oversized.status}`);
    else pass(`${path} rejects malformed and oversized bodies`);
  }

  // page errors are always fatal
  if (pageErrors.length) fail(`page errors:\n    ${pageErrors.slice(0, 5).join("\n    ")}`);
  else pass("zero page errors");
} catch (e) {
  fail(`smoke crashed: ${e}`);
} finally {
  await browser.close();
  killServer();
}

if (failures.length) {
  console.error(`\nsmoke: FAIL (${failures.length})`);
  process.exit(1);
}
console.log("\nsmoke: PASS");
process.exit(0);
