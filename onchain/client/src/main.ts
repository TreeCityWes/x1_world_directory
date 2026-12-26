/** Ties it together: one clock, one run at a time, one state machine. */
import { Sim, PHASE, EV, KIND, DASH_BIT, botInput, type GameEvent } from "./sim.ts";
import { View } from "./view.ts";
import { Input } from "./input.ts";
import { Audio } from "./audio.ts";
import { UI, fmt, short } from "./ui.ts";
import { recall, verify } from "./history.ts";
import { Chain, HandChanged, Live, Practice, Rush, Replay, connect, utcDay, type Run, type Wallet } from "./net.ts";
import type { Board, Entry } from "./chain.ts";
import { RELEASE, selectNetwork, sha256, type Deployment } from "./release.ts";
import { reclaim } from "./reclaim.ts";
import { openingReview, xnt } from "./fees.ts";

declare const __LOCAL_PROGRAM__: string | null;
declare const __MAINNET__: Deployment | null;
const Q = new URLSearchParams(location.search);
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const net = selectNetwork(Q.get("net"), loopback, __LOCAL_PROGRAM__, __MAINNET__);
const localHost = loopback && net.name !== "mainnet";
const mainnet = net.name === "mainnet";
const recoverOnlyMode = net.name === "mainnet" && net.mode === "recover";
const chain = net.program ? new Chain(net) : null;
// Load the network state alongside the 3D assets. Practice also works without an RPC.
const openingBoard = chain?.board().catch(() => null);
/** ?bot plays by itself: used for soak tests and screenshots. */
const bot = localHost && Q.has("bot") ? Number(Q.get("bot")) || 1 : 0;
const bankAt = Number(Q.get("bank")) || 99;
const TICK = 1 / 30,
  PAUSE_LIMIT = 12,
  SLOW_LIMIT = 7;

const canvas = document.getElementById("c") as HTMLCanvasElement,
  sfx = new Audio(),
  ui = new UI(sfx),
  view = new View(canvas);
const assets = import.meta.env.BASE_URL;
const rules = await (await fetch(assets + "omb.wasm")).arrayBuffer();
const matchingRules = net.faucet || net.name === "practice" || await sha256(new Uint8Array(rules)).catch(() => null) === RELEASE.wasm;
const g = await Sim.load(rules);
await Promise.all([
  view.load(assets + "cast.glb"),
  document.fonts.load("20px Dela"),
  document.fonts.load("700 20px Chakra"),
]);
let mode: "menu" | "draft" | "fight" | "wait" | "end" = "menu",
  run: Run | null = null,
  wallet: Wallet | null = null,
  board: Board | null = null;
let acc = 0,
  speed = 1,
  wait = 0,
  debt = 0,
  stop = 0,
  slow = 0,
  lag = 0,
  paused = false,
  pauseLeft = PAUSE_LIMIT,
  last = performance.now(),
  ended: (() => void) | null = null,
  busy = false;
const best = {
  get(day?: number, rush = false) {
    try {
      if (day === undefined) return Number(localStorage.getItem(rush ? "omb.rush.v1" : "omb.best") ?? 0);
      const record = JSON.parse(localStorage.getItem("omb.daily.v1") ?? "null");
      return record?.day === day && Number.isSafeInteger(record.score) ? Number(record.score) : 0;
    } catch { return 0; }
  },
  set(score: number, day?: number, rush = false) {
    try {
      if (day === undefined) localStorage.setItem(rush ? "omb.rush.v1" : "omb.best", String(score));
      else if (day === utcDay()) localStorage.setItem("omb.daily.v1", JSON.stringify({day, score}));
    } catch { /* private browsing */ }
  },
};
const expired = () => run instanceof Rush && !run.ticksLeft;
const trialDay = () => run instanceof Practice ? run.day : undefined;
const input = new Input(canvas, view, () => mode === "fight" && !paused);

// ------------------------------------------------------------------- one tick
const freshRun = () => ({ move: 0, dash: 0, cuts: 0, bestCut: 0, counters: 0, tipUntil: 0 });
let seen = freshRun();
function step() {
  view.before(g);
  const tape = run instanceof Replay ? run.next() : 0;
  if (tape === null) {
    const f = ended;
    ended = null;
    mode = "wait";
    f?.();
    return;
  }
  const b = run instanceof Replay ? tape : bot ? botInput(g, bot) : input.sample(g);
  if (b & 63 && !(b & DASH_BIT)) seen.move++;
  const hi = g.hi,
    charges = g.charges,
    evs = g.step(b);
  run!.push(b, Math.max(hi, g.hi));
  const im = view.after(g, evs);
  stop = Math.max(stop, im.stop);
  slow = Math.max(slow, im.slow);
  hear(evs, g.charges > charges);
  if (g.charges > charges && g.dashT === 0) sfx.charge();
}
let counters = 0;
function hear(evs: GameEvent[], gainedCharge: boolean) {
  for (const e of evs)
    switch (e.k) {
      case EV.DASH:
        if (e.a !== 100) {
          counters = 0;
          seen.dash++;
        }
        sfx.dash();
        break;
      case EV.HIT:
        sfx.hit();
        break;
      case EV.COUNTER:
        seen.counters++;
        if (!counters++) sfx.counter();
        break;
      case EV.KILL: {
        const k = e.a & 255;
        sfx.kill(!!((e.a >>> 24) & 1), k === KIND.BRUTE || k === KIND.SHADOW, g.combo);
        if (k === KIND.SHADOW) {
          sfx.gong();
          ui.say("Shadow slain", "All hearts restored");
          sfx.boss = false;
        }
        break;
      }
      case EV.DASH_END:
        if (e.a > 0) {
          if (!seen.cuts && gainedCharge) seen.tipUntil = g.tick + 70;
          seen.cuts++;
          if (run instanceof Rush && run.credit(e.a)) ui.timeBonus();
          seen.bestCut = Math.max(seen.bestCut, e.a);
          if (gainedCharge) ui.cut(e.a, counters);
        }
        if (counters || e.a > 1) {
          const p = view.project(e.x, 2.2, e.y);
          const title = [
            counters ? (counters > 1 ? "Counter ×" + counters : "Counter") : "",
            e.a > 1 ? e.a + " in one" : "",
          ]
            .filter(Boolean)
            .join(" · ");
          ui.float(
            title,
            Math.min(innerWidth - 115, Math.max(115, p.x)),
            Math.max(100, p.y - 48),
            counters || e.a > 4 ? "gold" : "cyan",
            Math.min(innerWidth < 600 ? 17 : 30, 20 + e.a * 2),
          );
          counters = 0;
        }
        break;
      case EV.HURT:
        sfx.hurt();
        break;
      case EV.THROW:
        sfx.star();
        break;
      case EV.ZAP:
        sfx.zap();
        break;
      case EV.BOOM:
        sfx.boom(!!(e.a >> 16));
        break;
      case EV.SLAM:
        sfx.boom(true);
        break;
      case EV.HEAL:
        sfx.heal();
        break;
      case EV.COMBO_LOST:
        if (e.a > 12) sfx.lost();
        break;
      case EV.BOSS:
        sfx.gong();
        sfx.boss = true;
        ui.say("The shadow", `${champion()} is here`);
        break;
      case EV.DEATH:
        sfx.death();
        break;
      case EV.WAVE_CLEAR:
        sfx.clear(e.a === 0);
        break;
    }
}
function champion() {
  if (run instanceof Rush || trialDay() !== undefined) return "the dojo";
  const id =
    run instanceof Replay ? run.tape.champion : run instanceof Live ? run.champion : board?.top[0]?.player;
  return !id || /^1+$/.test(id) ? "a nameless ninja" : short(id);
}

// ------------------------------------------------------------------ the clock
function frame(now: number) {
  requestAnimationFrame(frame);
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  let dt = 0;
  if (mode === "fight" && !paused && (g.phase !== PHASE.FIGHT || run?.stats.state === "lost")) {
    mode = "wait";
    const signal = ended;
    ended = null;
    signal?.();
  }
  if (mode === "fight" && !paused) {
    // the first wave starts when you do; X1's clock is running, so a live run waits less
    if (
      g.wave === 1 &&
      g.waveTick === 0 &&
      !bot &&
      !(run instanceof Replay) &&
      (wait -= real) > 0 &&
      !input.any()
    ) {
      view.aim = input.aim(g);
      ui.stick(input.pad);
      view.frame(g, 1, real, real);
      coach();
      ui.tick(g, { live: run!.live, ...run!.stats }, champion(), real, run instanceof Rush ? run : undefined);
      return;
    }
    let ts = 1;
    if (stop > 0) {
      stop -= real;
      ts = 0;
    } else if (slow > 0) {
      slow -= real;
      ts = 0.3;
    }
    // X1 allows a wave about 30 s of slack; spend only a little of it on drama
    if (ts < 1 && run!.live) {
      lag += real * (1 - ts);
      if (lag > SLOW_LIMIT) ts = 1;
    }
    view.slowmo = ts < 1 && stop <= 0 ? 0.7 : 0;
    if (debt > 0 && ts === 1) {
      ts = 0.88;
      debt -= real * 0.12;
    }
    dt = real * ts * speed;
    acc += dt;
    if (input.urgent && ts > 0.5 && g.charges > 0 && g.dashT === 0 && acc < TICK && acc > TICK * 0.15) {
      debt += TICK - acc;
      acc = TICK;
    } // answer a dash now, repay the time after
    while (acc >= TICK && g.phase === PHASE.FIGHT && mode === "fight" && !expired()) {
      acc -= TICK;
      step();
      if (stop > 0) {
        acc = Math.min(acc, TICK * 0.99);
        break;
      }
    }
    const a = bot || run instanceof Replay ? null : input.aim(g);
    view.aim = a;
    ui.stick(input.pad);
    coach();
    if (g.phase !== PHASE.FIGHT || expired()) {
      const f = ended;
      ended = null;
      mode = "wait";
      f?.();
    }
  } else {
    view.slowmo = mode === "wait" ? 0.2 : 0;
    dt = mode === "wait" || mode === "end" ? real * (slow > 0 ? 0.35 : 1) : real;
    slow = Math.max(0, slow - real);
    if (paused) {
      dt = 0;
      if (run?.live && !resuming) {
        pauseLeft = Math.max(0, (pauseDeadline - Date.now()) / 1000);
        if (!pauseLeft) void resume();
        else ui.veilText(`X1 keeps making blocks. Resuming in ${Math.ceil(pauseLeft)} s.`);
      }
    }
  }
  const k = mode === "fight" ? Math.max(0, Math.min(1, acc / TICK)) : 1;
  view.frame(g, k, dt, real);
  if (run) ui.tick(g, { live: run.live, ...run.stats }, champion(), real, run instanceof Rush ? run : undefined);
  sfx.level =
    mode !== "fight"
      ? 0
      : g.combo > 80 || g.wave > 9
        ? 4
        : g.combo > 30 || g.wave > 5
          ? 3
          : g.wave > 1 || g.combo > 10
            ? 2
            : 1;
}
function coach() {
  if (bot || run instanceof Replay || g.wave !== 1 || best.get() > 3000) {
    ui.hint(null);
    return;
  }
  // Teach through actual outcomes. A press during cooldown isn't a dash.
  const move = input.touch ? "Drag left thumb to move" : "<kbd>WASD</kbd> or arrows to move";
  const dash = input.touch ? "Swipe on the right through a foe" : "<kbd>Click</kbd> past a foe to dash through it";
  const tip = seen.tipUntil > g.tick ? "Dash kill · charge restored"
    : g.waveTick > 540 ? null
    : seen.move < 10 && !seen.dash ? move
    : !seen.dash ? dash
    : !seen.cuts ? "Dash through a foe to earn the charge back"
    : seen.cuts < 3 && g.tick < seen.tipUntil + 110 ? "Line up two enemies for a double cut"
    : null;
  ui.hint(tip);
}
let pauseDeadline = 0,
  resuming = false;
function pause(suspended = false) {
  if (mode !== "fight" || paused || (!suspended && run?.live && pauseLeft <= 0)) return;
  paused = true;
  input.clear();
  pauseDeadline = Date.now() + pauseLeft * 1000;
  const current = run;
  void ui
    .veil(
      "Paused",
      run?.live ? "The block clock is still running." : "Take your time.",
      "Continue",
      run instanceof Replay ? "Leave replay" : run instanceof Rush ? "Leave Rush" : trialDay() !== undefined ? "Leave challenge" : run instanceof Practice ? "Leave practice" : undefined,
      true,
      input.touch,
    )
    .then((ok) => {
      if (!paused || resuming || current !== run) return;
      if (!ok) {
        if (current instanceof Replay) document.getElementById("leave")?.click();
        else if (current instanceof Practice) {
          current.quit = true;
          const signal = ended;
          ended = null;
          signal?.();
        }
        return;
      }
      void resume();
    });
}
async function resume() {
  if (resuming || !paused || document.hidden) return;
  resuming = true;
  try {
    if (run instanceof Live) {
      pauseLeft = Math.max(0, (pauseDeadline - Date.now()) / 1000);
      void ui.veil("Checking the run", "Confirming your last move");
      await run.resume().catch(() => {
        run!.stats.state = "lost";
      });
    }
    ui.unveil();
    paused = false;
    last = performance.now();
    input.clear();
    canvas.focus({ preventScroll: true });
  } finally {
    resuming = false;
  }
}

function shadowPreview() {
  const lunges = 1 + Math.min(Math.floor((g.wave + 1) / 5) - 1, 1 + g.boss[2]);
  return `Shadow · ${lunges} ${g.boss[1] > 1 ? "long " : ""}lunge${lunges === 1 ? "" : "s"} · ${3 + 2 * g.boss[5]} blades. Cut during recovery for double damage. `;
}

let draftAbort: AbortController | undefined;
async function choose(r: Run, film: Replay | null, gained: number, flawless: boolean) {
  if (film?.choice === 3) return 3;
  const low = r instanceof Live && r.needsFuel;
  if (bot && !film && !(r instanceof Rush)) {
    await until(0.9);
    return low || g.wave >= bankAt ? 3 : g.wave % 3;
  }
  const ctrl = (draftAbort = new AbortController());
  let checking = false;
  const timer =
    r instanceof Live
      ? setInterval(async () => {
          if (checking || ctrl.signal.aborted) return;
          checking = true;
          try {
            if ((await r.stale()) && !ctrl.signal.aborted) ctrl.abort();
          } catch {
            /* The program also validates the hand at submission. */
          } finally {
            checking = false;
          }
        }, 3500)
      : 0;
  try {
    return await ui.draft(
      g,
      {
        day: trialDay(),
        rush: r instanceof Rush ? r : undefined,
        gained,
        flawless,
        low,
        signal: ctrl.signal,
        auto: film?.choice,
        next: film ? null : rival(),
        boss: shadowPreview(),
        balance: r instanceof Live && wallet
          ? r.balance + (mainnet ? " XNT" : " test XNT") + " · " + short(wallet.publicKey.toBase58()) : undefined,
      },
      () => sfx.hover(),
    );
  } finally {
    clearInterval(timer);
    draftAbort = undefined;
    ctrl.abort();
  }
}
async function openLive(recoverOnly: boolean) {
  if (!chain || !board || (bot && !net.faucet) || (recoverOnlyMode && !recoverOnly)) throw Error("Live play unavailable");
  void ui.veil("Entering the field", "Connecting");
  if (!wallet?.local) wallet = await connect(net);
  await refresh();
  if (!board) throw Error("Leaderboard unavailable. Try again later.");
  const prior = await chain.reviewRun(wallet.publicKey);
  if (prior) {
    const posted = await reclaim(chain, wallet, prior, async (summary, label) => {
      const ok = await ui.veil("Recover run", summary, label, "Keep for later");
      if (ok) void ui.veil("Recovering", "Checking the score and refund");
      return ok;
    });
    await refresh().catch(() => { board = null; });
    ui.toast(posted ? "Score posted. Run closed and funds returned." : "Run closed and funds returned.");
    return null;
  }
  if (recoverOnly) {
    ui.toast("No pending run visible for this wallet. If you just signed on another device, check again after confirmation.");
    return null;
  }
  void ui.veil("Entering the field", "Opening your run");
  const address = wallet.provider + "\n" + wallet.publicKey.toBase58();
  return Live.start(chain, wallet, g, (s) => ui.veilText(s), async (quote) => {
    const ok = await ui.veil(`Start on X1 ${net.name}?`, openingReview(mainnet, address, quote), "Review in wallet", "Cancel");
    if (ok) {
      void ui.veil("Opening your run", "Confirming the network and fees");
    }
    return ok;
  });
}
async function loadFilm(watch: Entry) {
  const controller = new AbortController();
  void ui.veil("Reading the chain", `Retrieving ${short(watch.player)}’s run`, "Cancel").then((cancel) => {
    if (cancel) controller.abort();
  });
  const tape = await recall(
    chain!.c,
    chain!.p,
    watch,
    (n) => ui.veilText(`${n} transactions read`),
    controller.signal,
  );
  verify(g, tape, watch);
  return new Replay(g, watch, tape);
}

const until = (s: number) => new Promise<void>((r) => setTimeout(r, s * 1000));
async function play(live: boolean, watch?: Entry, recoverOnly = false, variant?: "daily" | "rush") {
  if (busy) return;
  let stopWatching: (() => void) | undefined;
  busy = true;
  paused = false;
  sfx.wake();
  mode = "wait";
  input.clear();
  try {
    run = live
      ? await openLive(recoverOnly)
      : watch
        ? await loadFilm(watch)
        : variant === "rush" ? new Rush(g)
        : new Practice(g, board?.top[0]?.build, variant === "daily" ? utcDay() : undefined);
    if (!run) return menu();
    const r = run,
      film = r instanceof Replay ? r : null;
    view.reset(g);
    view.shot = "draft";
    ui.clear();
    ui.showHud(true, live, r instanceof Rush);
    if (live && wallet && !wallet.local) {
      const owner = short(wallet.publicKey.toBase58());
      const identity = document.createElement("b");
      identity.textContent = owner;
      identity.title = wallet.publicKey.toBase58();
      document.getElementById("chain")?.prepend(identity);
      stopWatching = wallet.watchAccount?.(() => {
        identity.textContent = "Funded by " + owner;
        ui.toast(`Wallet disconnected or changed. This run still spends the session budget for ${owner}. Refunds return there.`);
      });
    }
    if (film)
      ui.film(
        short(film.entry.player),
        film.tape.txs,
        () => {
          film.quit = true;
          draftAbort?.abort();
          const f = ended;
          ended = null;
          f?.();
        },
        () => (speed = speed === 1 ? 3 : 1),
      );
    counters = 0;
    speed = 1;
    const pauseButton = document.getElementById("pause")!;
    pauseButton.onclick = (event) => {
      if (event.detail) pauseButton.blur();
      pause();
    };
    seen = freshRun();
    let before = 0,
      flawless = false;
    if (warp && !film && !live && !variant) await skip();
    for (;;) {
      await r.deal();
      if (film?.quit) return menu();
      mode = "draft";
      view.shot = "draft";
      sfx.boss = false;
      const pick = await choose(r, film, g.score - before, flawless);
      if (film?.quit) return menu();
      if (pick === 3) {
        if (live)
          void ui.veil(
            "Banking",
            `Waiting for confirmation of ${fmt(g.score)} points. Keep this tab open or use Recover run later.`,
          );
        await r.bank();
        sfx.bank();
        break;
      }
      try {
        if (pick < 0) throw new HandChanged();
        const gold = !!(g.cards[pick] & 128);
        await Promise.all([r.pick(pick), until(bot ? 0.1 : 0.4)]);
        sfx.take(gold);
      } catch (e) {
        if (!(e instanceof HandChanged)) throw e;
        ui.toast("The previous hand expired. Choose again from these new cards.");
        continue;
      }
      if (film?.quit) return menu();
      ui.clear();
      ui.build(g.ups, g.technique);
      before = g.score;
      view.reset(g);
      view.shot = "play";
      view.before(g);
      canvas.focus({ preventScroll: true });
      acc = debt = stop = slow = lag = 0;
      pauseLeft = PAUSE_LIMIT;
      wait = live ? 6 : Infinity;
      input.clear();
      mode = "fight";
      ui.say(`Wave ${g.wave}`, g.wave % 5 === 0 ? `The shadow of ${champion()} is coming` : (NEW[g.wave] ?? ""));
      for (;;) {
        await new Promise<void>((resolve) => {
          ended = resolve;
        });
        if (film?.quit || (r instanceof Practice && r.quit)) return menu();
        if (!(r instanceof Live)) break;
        if (r.stats.state !== "lost" && g.phase !== PHASE.FIGHT) {
          try {
            await r.settle();
            break;
          } catch {
            r.stats.state = "lost";
          }
        }
        if (r.stats.state === "lost") {
          if (
            !(await ui.veil(
              "Connection interrupted",
              "Moves are waiting for confirmation. X1’s clock keeps running. You can also recover this run from the menu.",
              "Retry",
              "Menu",
            ))
          )
            return menu();
          void ui.veil("Reconnecting", "Checking your last confirmed move");
          try {
            await r.resume(true);
          } catch {
            r.stats.state = "lost";
          }
          ui.unveil();
          if (r.stats.state === "lost") {
            mode = "fight";
            continue;
          }
        }
        mode = "fight";
        last = performance.now();
        input.clear();
      }
      const fell = g.phase === PHASE.DEAD;
      view.shot = fell ? "dead" : "draft";
      flawless = !fell && g.bytes[56] === 0 && !g.alive && !g.left && !g.bossUp;
      await until(fell ? 1.45 : 0.85);
      if (film?.quit) return menu();
      if (fell || expired()) break;
    }
    const banked = g.phase === PHASE.BANKED,
      prev = best.get(trialDay(), r instanceof Rush),
      score = g.score;
    const mine = wallet?.publicKey.toBase58(),
      old = board?.top.find((e) => e.player === mine)?.score ?? 0;
    view.shot = "dead";
    sfx.boss = false;
    if (!live && !film && !warp && !bot && score > prev) best.set(score, trialDay(), r instanceof Rush);
    let proof = "";
    if (live) {
      mode = "wait";
      void ui.veil("Saving your run", "Checking the score and the remaining session balance");
      await r.finish((text) => ui.veilText(text));
      await refresh().catch(() => {
        board = null;
      });
      const at = board?.top.findIndex((e) => e.player === mine && e.score === score) ?? -1;
      const cost = net.faucet
        ? "on the local validator"
        : Number.isFinite(r.stats.spent)
          ? `with ${xnt(r.stats.spent)} ${mainnet ? "XNT" : "test XNT"} in total fees`
          : `on X1 ${net.name}. Fee total unavailable`;
      const moves =
        r.stats.sent === r.stats.proven && g.killer !== 6
          ? `all ${fmt(r.stats.proven)} of your moves`
          : `${fmt(r.stats.proven)} of ${fmt(r.stats.sent)} moves`;
      proof = `X1 replayed ${moves} ${cost}. Refund confirmed.${at >= 0 ? " Rank " + (at + 1) + "." : ""}`;
    }
    mode = "end";
    ui.end(
      g,
      {
        day: trialDay(),
        rush: r instanceof Rush ? r : undefined,
        banked,
        bestCut: seen.bestCut, counters: seen.counters,
        best: Math.max(prev, score),
        prev: live ? old : prev,
        live,
        why: film
          ? `${film.stats.note}Matched ${film.tape.txs} confirmed transactions from X1 RPC.`
          : r.stats.note || undefined,
        watch: film ? short(film.entry.player) : undefined,
      },
      () => void play(live, undefined, false, variant),
      menu,
    );
    if (proof) ui.proof(proof);
  } catch (e) {
    menu();
    if (!(e instanceof DOMException && e.name === "AbortError"))
      ui.toast(e instanceof Error ? e.message : "Could not complete this run");
    return;
  } finally {
    stopWatching?.();
    busy = false;
  }
  if (bot && !watch && !live) {
    await until(3);
    void play(false);
  }
}

/** ?wave=N: let the bot play unseen up to wave N, to look at late waves without an hour of practice. */
const warp = localHost ? Math.min(15, Number(Q.get("wave")) || 0) : 0;
async function skip() {
  for (let tries = 0; tries < 400 && !run!.live; tries++) {
    g.init(board?.top[0]?.build ?? Uint8Array.of(1, 1, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0));
    while (g.wave < warp - 1 && g.phase !== PHASE.DEAD) {
      await run!.deal();
      await run!.pick(g.wave % 3);
      while (g.phase === PHASE.FIGHT) g.step(botInput(g, 1));
    }
    if (g.phase !== PHASE.DEAD) return;
  }
}
const NEW: Record<number, string> = {
  1: "",
  2: "Foxes leap where they look",
  3: "Lanterns take everyone with them",
  4: "Archers keep their distance",
  6: "Dodge the brute’s slam, then cut",
};
/** The nearest score worth staying for. */
function rival() {
  const above = board?.top.filter((e) => e.score > g.score);
  if (!run?.live) {
    const b = best.get(trialDay(), run instanceof Rush);
    if (run instanceof Rush && b)
      return g.score > b ? `${fmt(g.score - b)} above your Rush best · Stay alive to keep it`
        : `${fmt(b - g.score + 1)} more to beat your Rush best`;
    return b > g.score && b - g.score < g.score ? `${fmt(b - g.score + 1)} more beats your best.` : null;
  }
  if (!above?.length) return board?.top.length ? "You are ahead of everyone." : null;
  const e = above[above.length - 1];
  return `${fmt(e.score - g.score + 1)} more passes ${short(e.player)}.`;
}
async function refresh() {
  if (chain) board = await chain.board();
}
function menu() {
  paused = resuming = false;
  ended = null;
  input.clear();
  mode = "menu";
  run = null;
  view.shot = "menu";
  view.aim = null;
  g.init();
  view.reset(g);
  sfx.boss = false;
  ui.menu(
    { network: net.name, recoverOnly: recoverOnlyMode, best: best.get(), dailyBest: best.get(utcDay()), rushBest: best.get(undefined, true), board, me: wallet?.publicKey.toBase58() },
    (l, recover) => void play(l, undefined, recover),
    (e) => void play(false, e),
    (variant) => void play(false, undefined, false, variant),
    input.touch,
  );
}
input.onDash = () => {
  if (g.charges === 0 && !g.dashT) sfx.empty();
};
input.onKey = (k) => {
  if (k === "KeyM") { ui.toggleSound(); return; }
  sfx.wake();
  if (k === "Escape" || k === "KeyP") {
    if (paused) {
      if (k === "KeyP") void resume();
    } else pause();
  }
  if (k === "Enter" && !busy && (document.activeElement === document.body || !document.activeElement)) {
    if (mode === "menu") void play(false);
    else if (mode === "end") document.getElementById("again")?.click();
  }
  if (k === "KeyR" && mode === "end") document.getElementById("again")?.click();
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden && mode === "fight") pause(true);
  else if (!document.hidden && paused && run?.live && Date.now() >= pauseDeadline) void resume();
});

board = matchingRules ? (await openingBoard) ?? null : null;
document.getElementById("fallback")?.remove();
menu();
view.cut();
requestAnimationFrame(frame);
if (localHost)
  Object.assign(window, {
    omb: {
      g,
      view,
      sfx,
      get mode() {
        return mode;
      },
      get run() {
        return run;
      },
    },
  });
if (bot) void play(Q.has("live") && net.faucet && !!board);
