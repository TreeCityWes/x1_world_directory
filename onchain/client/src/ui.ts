/** All the DOM: menu, fight overlay, card draft, results. */
import type { Audio } from "./audio.ts";
import type { Board, Entry } from "./chain.ts";
import { SESSION_BUDGET, xnt, type openingReview } from "./fees.ts";
import type { Rush } from "./net.ts";
import { KIND, ST, PHASE, type Sim } from "./sim.ts";

const p = (d: string, extra = "") => `<path d="${d}" ${extra}/>`;
const icon = (body: string) =>
  `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const F = 'fill="currentColor" stroke="none"',
  R = 'stroke="#c8322a"',
  RF = 'fill="#c8322a" stroke="none"';
/** name, what one level does, icon. Order matches omb_core::up. */
export const CARDS: [string, (lv: number) => string, string][] = [
  [
    "Keen Edge",
    (l) => `Dash damage rises to ${16 + 6 * l}`,
    icon(p("M10 54C26 44 44 26 54 8 50 30 36 48 18 56z", F) + p("M8 46l12 12", R)),
  ],
  [
    "Long Step",
    (l) => `Dash ${(l + 1) * 20}% farther than base`,
    icon(p("M8 32h38M34 16l18 16-18 16") + p("M8 18h12M8 46h12", R)),
  ],
  [
    "Second Wind",
    (l) => `Hold up to ${3 + l} dash charges`,
    icon(p("M8 24h30a9 9 0 1 0-9-9M8 36h42a8 8 0 1 1-8 8") + p("M8 48h20", R)),
  ],
  [
    "Deep Breath",
    (l) => `Refill a dash every ${([36, 29, 23][l] / 30).toFixed(2)}s`,
    icon(p("M50 20A22 22 0 1 0 54 34") + p("M52 8v14H38") + `<circle cx="32" cy="33" r="7" ${RF}/>`),
  ],
  [
    "Wide Arc",
    (l) => `Slash radius +${Math.round(290 * (l + 1) / 1380 * 100)}% over base`,
    icon(p("M8 44C14 18 44 8 58 26 42 20 24 26 20 50z", F) + p("M30 54c4-10 12-15 22-15", R)),
  ],
  [
    "Steel Fan",
    (l) => `Throw ${2 + l} stars at a time`,
    icon(
      p("M32 54L10 22M32 54V14M32 54l22-32") +
        `<circle cx="10" cy="18" r="5" ${RF}/><circle cx="32" cy="10" r="5" ${RF}/><circle cx="54" cy="18" r="5" ${RF}/>`,
    ),
  ],
  [
    "Quick Hands",
    (l) => `Throw stars every ${([28, 22, 17][l] / 30).toFixed(2)}s`,
    icon(
      p("M38 32l6-20 6 20 14 0-12 9 4 17-12-10-12 10 4-17-12-9z", `transform="translate(-6 0) scale(.94)" ${F}`) +
        p("M4 20h16M2 32h12M4 44h16", R),
    ),
  ],
  [
    "Skipping Steel",
    (l) => `Stars hit ${2 + l} foes for ${8 + 3 * l} damage`,
    icon(
      p("M6 46L22 18l14 28 14-28 8 16") +
        `<circle cx="22" cy="18" r="6" ${RF}/><circle cx="50" cy="18" r="6" ${RF}/>`,
    ),
  ],
  [
    "Storm Cut",
    (l) => `Dash kills zap up to ${l + 1} nearby ${l ? "foes" : "foe"} for 9 each`,
    icon(p("M36 4L14 36h16l-6 24 26-34H33z", F) + p("M50 8l6 6M54 24h6", R)),
  ],
  [
    "Ember Step",
    (l) => `End each dash with a ${7 * (l + 1)} damage blast`,
    icon(
      p("M32 6c4 12 18 17 18 33a18 18 0 0 1-36 0c0-9 6-12 8-19 4 3 6 6 6 10 5-6 6-14 4-24z", F) +
        p("M32 54a8 8 0 0 1-8-9c0-6 8-8 8-15 5 6 8 10 8 15a8 8 0 0 1-8 9z", RF),
    ),
  ],
  [
    "Silent Tabi",
    (l) => `Run ${Math.round(((24 * (1 + l)) / 225) * 100)}% faster than base`,
    icon(p("M22 8v26c-8 5-14 9-14 15 0 5 4 7 10 7h26c8 0 12-4 12-10 0-7-10-8-14-12V8z", F) + p("M22 18h20", R)),
  ],
  [
    "Iron Thread",
    (l) => `Gain health and hold ${5 + l} hearts`,
    icon(p("M32 56C4 38 8 12 22 12c6 0 9 4 10 8 1-4 4-8 10-8 14 0 18 26-10 44z") + p("M32 26v16M24 34h16", R)),
  ],
  [
    "Red Thirst",
    (l) => `Heal at ${[36, 28, 20][l]} dash kills, once per wave`,
    icon(
      p("M32 6c12 17 18 25 18 34a18 18 0 0 1-36 0C14 31 20 23 32 6z", RF) +
        p("M24 40a8 8 0 0 0 8 8", 'stroke="#f8f0dd"'),
    ),
  ],
  [
    "Still Mind",
    (l) => `Keep combos for ${((100 + 25 * l) / 30).toFixed(1)}s`,
    icon(p("M46 14A24 24 0 1 0 56 32", 'stroke-width="7"') + `<circle cx="32" cy="32" r="5" ${RF}/>`),
  ],
  [
    "Rice Ball",
    () => "Heal two hearts",
    icon(
      p("M32 8c6 0 9 5 14 15s10 17 10 23c0 6-4 10-10 10H18C12 56 8 52 8 46c0-6 5-13 10-23S26 8 32 8z") +
        p("M22 40h20v16H22z", F),
    ),
  ],
  [
    "Steel Moon",
    (l) => `Orbiting blades hit for ${3 * (l + 1)} every third of a second`,
    icon(
      `<circle cx="32" cy="32" r="22" stroke-dasharray="26 20"/>` +
        `<circle cx="32" cy="32" r="7" ${F}/>` +
        p("M32 2l5 8-5 8-5-8zM58 47l-9 2-4-8 9-2zM6 47l3-9 9 3-4 8z", RF),
    ),
  ],
  [
    "Moon Ward",
    () => "Block the first hit next wave",
    icon(p("M32 5L55 14V29Q54 49 32 59Q10 49 9 29V14Z") + p("M21 31L29 39L44 21", R)),
  ],
  [
    "Sun Blade",
    () => "Dash cuts deal 12 extra damage next wave",
    icon(p("M10 53L36 13L55 6L48 25Z", F) + p("M9 41L23 55", R)),
  ],
  [
    "High Stakes",
    () => "Triple the next wave’s clear bonus",
    icon(p("M32 6L55 32L32 58L9 32Z") + p("M32 19L43 32L32 45L21 32Z", RF)),
  ],
];
// Group techniques by the action they reward, independent of rarity.
const styles = ["Blade", "Blade", "Flow", "Flow", "Blade", "Stars", "Stars", "Stars",
  "Storm", "Flame", "Flow", "Guard", "Guard", "Flow", "Heal", "Moon", "Guard", "Flame", "Risk"];
// These describe complementary effects. Pairing does not grant extra stats.
const pairs = [[0, 4], [0, 8], [1, 4], [2, 9], [3, 9], [5, 7], [5, 6], [6, 7], [4, 12], [8, 12], [10, 15]];
function partner(id: number, ups: Uint8Array) {
  for (const [a, b] of pairs) {
    if (id === a && ups[b]) return CARDS[b][0];
    if (id === b && ups[a]) return CARDS[a][0];
  }
}
const HEART =
  '<svg viewBox="0 0 34 32"><path d="M17 30C-2 18 1 2 10 2c4 0 6 3 7 6 1-3 3-6 7-6 9 0 12 16-7 28z" fill="#ff5a48" stroke="#fff" stroke-opacity=".85" stroke-width="1.6"/></svg>';
export const NAMES = [
  "an oni imp",
  "a fox",
  "an archer",
  "an oni brute",
  "a lantern",
  "the shadow",
  "the block clock",
];
const TIPS = [
  "Aim through the center of a pack. A dash that kills gives its charge back.",
  "Foxes crouch before they leap. Dash into them while they crouch for double points.",
  "Archers hold still to aim. That is your moment.",
  "Step out of the brute's circle, then cut while it recovers.",
  "Lanterns blow up other enemies too. Hit one from the middle of its friends, then leave.",
  "After its last lunge the shadow stops to breathe. Cuts do double damage then.",
  "Reconnect before the timer expires.",
];
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

export class UI {
  private readonly root = $("#ui");
  constructor(private readonly audio: Audio) {
    this.root.addEventListener("click", (event) => {
      const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>("[data-sound]");
      if (!button) return;
      this.toggleSound();
      // A pointer click must not turn the next Space dash into another mute.
      if (event.detail && button.id === "mute") button.blur();
    });
  }
  private soundButton(hud = false) {
    return `<button type="button" ${hud ? 'id="mute"' : ""} data-sound aria-keyshortcuts="M"></button>`;
  }
  toggleSound() {
    this.audio.mute(!this.audio.muted);
    if (!this.audio.muted) this.audio.wake();
    this.paintSound();
  }
  private paintSound() {
    const off = this.audio.muted;
    const speaker = icon(p("M8 24h10l14-12v40L18 40H8z", F) +
      p(off ? "M42 23l17 18M59 23L42 41" : "M42 22c5 6 5 14 0 20M50 14c10 11 10 25 0 36"));
    for (const b of this.root.querySelectorAll<HTMLButtonElement>("[data-sound]")) {
      b.title = (off ? "Unmute" : "Mute") + " (M)";
      b.setAttribute("aria-label", off ? "Unmute sound" : "Mute sound");
      b.classList.toggle("silent", off);
      b.innerHTML = speaker + `<span>${off ? "Sound off" : "Sound on"}</span>`;
    }
  }
  private controls(touch: boolean) {
    const rows = touch
      ? [["Move", "Drag on the left"], ["Dash", "Swipe on the right"], ["Pick a card", "Tap a card"], ["Pause", "Tap Controls"]]
      : [["Move", "WASD / Arrows"], ["Aim & dash", "Click"], ["Dash forward", "Space / J"],
         ["Pick a card", "1 / 2 / 3"], ["Pause", "Esc / P"], ["Sound", "M"]];
    return `<dl class="controls">${rows.map(([action, key]) =>
      `<div><dt>${action}</dt><dd>${key}</dd></div>`).join("")}</dl>`;
  }
  private last: Record<string, unknown> = {};
  private shown = 0;
  private hud = false;
  private set(k: string, v: unknown, f: () => void) {
    if (this.last[k] !== v) {
      this.last[k] = v;
      f();
    }
  }
  private screen(html: string) {
    this.unveil();
    for (const id of ["menu", "draft", "end"]) document.getElementById(id)?.remove();
    this.root.insertAdjacentHTML("beforeend", html);
    this.paintSound();
  }
  clear() {
    this.screen("");
  }

  menu(
    o: { network: string; recoverOnly: boolean; best: number; dailyBest: number; rushBest: number; board: Board | null; me?: string },
    play: (live: boolean, recover?: boolean) => void,
    watch: (e: Entry) => void,
    challenge: (variant: "daily" | "rush") => void,
    touch: boolean,
  ) {
    this.showHud(false);
    const champ = o.board?.top[0];
    const testnet = o.network === "testnet", mainnet = o.network === "mainnet";
    const network = mainnet ? "Mainnet" : "Testnet";
    const note = o.board
      ? o.recoverOnly ? "Mainnet runs paused · Recovery open"
        : mainnet || testnet ? `${mainnet ? "Real XNT" : "Testnet only"} · ${xnt(SESSION_BUDGET)} ${testnet ? "test " : ""}XNT budget + rent and opening fee`
        : "Local validator · Test funds only"
      : mainnet || testnet ? `${network} unavailable · Free practice` : "Free practice · No wallet needed";
    this.screen(`<div id="menu"><section class="intro">
      <div class="eyebrow"><svg aria-hidden="true" viewBox="0 0 48 48"><path fill="currentColor" d="M24 0L29 17L47 24L29 29L24 48L19 30L0 24L18 18Z"/><circle cx="24" cy="24" r="4.8" fill="#11162c"/></svg> X1 WORLD <i></i> SURVIVAL</div>
      <h1 class="dela"><span>One</span> <span>More</span> <span>Block</span></h1>
      <p>Each killing dash recharges your blade. Bank between waves or risk half your score.</p>
      <div class="row"><button class="btn gold" id="go">${testnet || mainnet ? "Practice" : "Play"}${touch ? "" : " <kbd>Enter</kbd>"}</button>${o.board && !o.recoverOnly ? `<button class="btn" id="live">${testnet || mainnet ? "X1 " + network : "Play on X1"}</button>` : ""}
      <button id="guide" class="textbtn">Controls</button>${this.soundButton()}</div>
      <div class="trials"><button id="rush">${icon(p("M26 6h12M32 6v8M46 19l6-6M32 36l9-12") + '<circle cx="32" cy="36" r="21"/>')}<strong>Blade Rush</strong><span>${o.rushBest ? "Best " + fmt(o.rushBest) : "30s · Earn time"}</span></button>
      <button id="daily">${icon(p("M32 4v8m0 40v8M4 32h8m40 0h8M12 12l6 6m28 28 6 6M12 52l6-6m28-28 6-6") + '<circle cx="32" cy="32" r="13" fill="currentColor"/>')}<strong>Daily Challenge</strong><span>${o.dailyBest ? "Best " + fmt(o.dailyBest) : "Same start for all"}</span></button></div>
      <div class="small">${o.best ? `Personal best <b>${fmt(o.best)}</b> · ` : ""}${note}${o.board ? ' · <button class="textbtn" id="recover">Recover run</button>' : ""}${mainnet || testnet ? ` · <a class="textbtn" href="${import.meta.env.BASE_URL}recover.html?net=${o.network}">Recovery without graphics</a>` : ""}${mainnet ? ' · <a class="textbtn" href="?net=testnet">Testnet</a>' : ""}</div>
      ${champ ? '<button class="btn boardToggle" id="scores">Leaderboard</button>' : ""}
      </section></div>`);
    if (champ && o.board) {
      $("#menu").insertAdjacentHTML("beforeend", this.board(o.board, o.me));
      this.root.querySelectorAll<HTMLElement>("#board button[data-i]").forEach((b) => {
        b.onclick = () => watch(o.board!.top[+b.dataset.i!]);
      });
      $("#scores").onclick = () => {
        $("#board").classList.add("open");
        $("#boardClose").focus();
      };
      $("#boardClose").onclick = () => {
        $("#board").classList.remove("open");
        $("#scores").focus();
      };
    }
    $("#guide").onclick = () =>
      void this.veil(
        "Controls",
        "A killing dash restores a charge. Strike during its wind-up for double points. Gold cards grant two levels. Every fifth wave brings a Shadow.",
        "Got it", undefined, false, touch,
      );
    $("#go").onclick = () => play(false);
    $("#daily").onclick = () => challenge("daily");
    $("#rush").onclick = () => challenge("rush");
    if (o.board) {
      if (!o.recoverOnly) $("#live").onclick = () => play(true);
      $("#recover").onclick = () => play(true, true);
    }
  }
  private board(b: Board, me?: string) {
    return `<div id="board"><button class="boardToggle textbtn" id="boardClose">Close</button><h2>Leaderboard</h2><table>${b.top
      .slice(0, 10)
      .map(
        (e, i) =>
          `<tr class="${e.player === me ? "me" : ""}"><td>${i + 1}</td><td>${short(e.player)}</td><td class="num">${fmt(e.score)}</td><td>wave ${e.wave}</td><td><button data-i="${i}" aria-label="Watch rank ${i + 1}" title="Watch this run"><svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z" fill="currentColor"/></svg></button></td></tr>`,
      )
      .join("")}</table>
      <div class="foot">${b.top[0].shadowKills ? `${short(b.top[0].player)}'s shadow has beaten ${b.top[0].shadowKills} player${b.top[0].shadowKills > 1 ? "s" : ""}. ` : ""}Press ▸ to check and replay a run while X1 history is available.</div></div>`;
  }
  showHud(on: boolean, live = false, rush = false) {
    document.getElementById("film")?.remove();
    this.hud = on;
    this.last = {};
    document.getElementById("hud")?.remove();
    document.body.classList.toggle("fight", on);
    if (!on) return;
    this.shown = 0;
    this.root.insertAdjacentHTML(
      "afterbegin",
      `<div id="hud"><div id="vitals"><div id="hearts"></div><div id="energy"><b>Dash</b><div id="cells" role="img"></div></div><div id="thirst"></div></div><div id="wave">${rush ? '<div id="clock"><span>30s</span><em>+1s</em><small></small></div>' : ""}<b></b><div class="bar"><i></i></div></div><div id="score"><b class="num">0</b><span id="mult">×1</span><div class="bar"><i></i></div><span id="combo"></span></div>
      <div id="icons"><button id="pause" aria-label="Pause and show controls" title="Pause & controls (Esc / P)">${icon(p("M20 10v44M44 10v44", 'stroke-width="9"'))}<span>Controls</span></button>${this.soundButton(true)}</div>
      <div id="chain" class="${live ? "" : "hide"}"><i></i><span></span></div><div id="build"></div><div id="say"></div></div>`,
    );
    this.paintSound();
  }
  timeBonus() {
    const gain = $("#clock em");
    if (!gain) return;
    gain.getAnimations().forEach((a) => a.cancel());
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    gain.animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0, transform: calm ? "none" : "translateY(-10px)" }], 700);
  }
  private refundUntil = 0;
  cut(kills: number, counters: number) {
    const meter = $("#energy");
    if (!meter) return;
    meter.classList.toggle("perfect", counters > 0 || kills >= 3);
    meter.querySelector("b")!.textContent = "+1";
    this.refundUntil = performance.now() + 600;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      meter.animate([{ filter: "brightness(2)", transform: "scale(1.09)" }, { filter: "none", transform: "none" }],
        { duration: 330, easing: "ease-out" });
  }
  private energy(g: Sim) {
    const max = g.maxCharges, ready = g.charges;
    this.set("capacity", max, () => {
      $("#cells").innerHTML = "<i><span></span></i>".repeat(max);
    });
    if (this.refundUntil && performance.now() >= this.refundUntil) {
      $("#energy b").textContent = "Dash";
      $("#energy").classList.remove("perfect");
      this.refundUntil = 0;
    }
    this.set("energy", (max * 10 + ready) * 100 + g.recharge, () => {
      const refill = 1 - g.recharge / [45, 36, 29, 23][g.ups[3]];
      const cells = $("#cells");
      cells.setAttribute("aria-label", `${ready} of ${max} dashes ready`);
      cells.querySelectorAll("span").forEach((cell, i) => {
        cell.classList.toggle("ready", i < ready);
        cell.style.transform = `scaleX(${i < ready ? 1 : i === ready ? refill : 0})`;
      });
    });
  }
  tick(
    g: Sim,
    stats: { live: boolean; proven: number; sent: number; slot: number; state: string },
    bossName: string,
    dt: number,
    rush?: Rush,
  ) {
    if (!this.hud) return;
    if (rush) {
      this.set("seconds", rush.seconds, () => {
        $("#clock span").textContent = rush.seconds + "s";
        $("#clock").classList.toggle("urgent", rush.seconds <= 5);
      });
      this.set("target", rush.target, () => {
        $("#clock small").textContent = rush.target ? `Cut ${rush.target} for +1s` : "Time maxed";
      });
    }
    this.energy(g);
    this.set("h", g.hearts * 100 + g.maxHearts, () => {
      const old = $("#hearts").childElementCount ? (this.last.hp as number) : g.hearts;
      $("#hearts").innerHTML = Array.from({ length: g.maxHearts }, (_, i) =>
        HEART.replace(
          "<svg",
          `<svg class="${i >= g.hearts ? "off" : ""} ${(i === g.hearts && old > g.hearts) || (i === g.hearts - 1 && old < g.hearts) ? "pop" : ""}"`,
        ),
      ).join("");
      this.last.hp = g.hearts;
    });
    this.set("thirst", g.ups[12] * 65536 + g.blood, () => {
      const level = g.ups[12],
        used = g.blood === 65535;
      const marker = $("#thirst");
      marker.textContent = level
        ? used
          ? "Red Thirst · spent"
          : `Red Thirst · ${g.blood}/${[0, 36, 28, 20][level]}`
        : "";
      marker.classList.toggle("spent", used);
    });
    let boss = -1,
      hp = 0;
    if (g.bossUp === 2)
      for (let i = 0; i < g.hi; i++) {
        const e = g.enemy(i);
        if (e.kind === KIND.SHADOW && e.hp > 0) {
          boss = i;
          hp = e.hp;
        }
      }
    this.set("boss", boss >= 0, () => {
      $("#wave").classList.toggle("boss", boss >= 0);
      this.last.bossMax = hp;
    });
    const opening = boss >= 0 && g.enemy(boss).st === ST.REST;
    const winding = boss >= 0 && g.enemy(boss).st === ST.WIND;
    this.set("w", `${g.wave}${boss >= 0}${opening}${winding}`, () => {
      document.body.classList.toggle("drawn", g.wave > 0);
      $("#wave").classList.toggle("opening", opening);
      $("#wave b").textContent = opening
        ? "Strike now · 2× damage"
        : winding ? "Sidestep the charge"
        : boss >= 0
          ? `The shadow of ${bossName}`
          : `Wave ${g.wave}`;
    });
    const total = 12 + 7 * Math.min(24, g.wave),
      f = boss >= 0 ? hp / Math.max(1, this.last.bossMax as number) : (g.left + g.alive) / total;
    this.set("wb", Math.round(f * 200), () => {
      $("#wave .bar i").style.transform = `scaleX(${Math.min(1, f)})`;
    });
    this.shown += (g.score - this.shown) * Math.min(1, dt * 14);
    if (g.score - this.shown < 1) this.shown = g.score;
    this.set("s", Math.round(this.shown), () => {
      $("#score b").textContent = fmt(this.shown);
    });
    const m = 1 + Math.floor(Math.min(140, g.combo) / 2) / 10;
    this.set("m", Math.floor(m * 10), () => {
      const el = $("#mult");
      el.textContent = `×${m.toFixed(1)}`;
      el.className = m >= 8 ? "max" : m >= 4 ? "hot" : "";
      if (g.combo) el.animate([{ transform: "scale(1.32)" }, { transform: "none" }], { duration: 160 });
    });
    this.set("cb", Math.round((g.comboT / (75 + 25 * g.ups[13])) * 50), () => {
      $("#score .bar i").style.transform = `scaleX(${g.comboT / (75 + 25 * g.ups[13])})`;
      $("#score .bar").style.color = m >= 8 ? "var(--red)" : m >= 4 ? "var(--gold)" : "var(--cyan)";
    });
    this.set("c", g.combo, () => {
      $("#combo").textContent = g.combo > 4 ? `${g.combo} in a row` : "";
    });
    this.set("guard", g.guard, () => {
      document.querySelector('[data-up="16"]')?.classList.toggle("spent", !g.guard);
    });
    if (stats.live) {
      this.set("p", stats.proven, () => {
        const d = $("#chain i");
        d.classList.remove("hit");
        void d.offsetWidth;
        d.classList.add("hit");
      });
      this.set("cs", stats.state, () => {
        $("#chain").className = stats.state === "ok" ? "" : stats.state;
      });
      this.set("ct", `${stats.proven}/${stats.sent}/${stats.slot}`, () => {
        $("#chain span").textContent =
          stats.state === "lost"
            ? "X1 is not answering"
            : `Block ${fmt(stats.slot)}: ${fmt(stats.proven)} of ${fmt(stats.sent)} moves replayed`;
      });
    }
  }
  film(who: string, txs: number, leave: () => void, fast: () => number) {
    this.root.insertAdjacentHTML(
      "beforeend",
      `<div id="film"><span>Watching <b>${who}</b>, rebuilt from ${txs} X1 transactions</span><button class="btn" id="fast">Speed ×1</button><button class="btn" id="leave">Leave</button></div>`,
    );
    $("#leave").onclick = leave;
    $("#fast").onclick = () => {
      $("#fast").textContent = `Speed ×${fast()}`;
    };
  }
  build(ups: Uint8Array, technique = 0) {
    const el = document.getElementById("build");
    if (el)
      el.innerHTML = [...ups, ...[16, 17, 18].map((i) => +(i === technique))]
        .map((n, i) => (n ? `<span title="${CARDS[i][0]}" data-up="${i}">${CARDS[i][2]}<em>${n}</em></span>` : ""))
        .join("");
  }
  say(big: string, small = "") {
    const el = document.getElementById("say");
    if (!el) return;
    el.innerHTML = "";
    el.append(big);
    if (small) {
      const s = document.createElement("small");
      s.textContent = small;
      el.append(s);
    }
    el.classList.remove("go");
    void el.offsetWidth;
    el.classList.add("go");
  }
  float(text: string, x: number, y: number, cls: string, size = 26) {
    if (text.endsWith("in one") || text.startsWith("Counter"))
      this.root.querySelectorAll(".float.tally").forEach((f) => f.remove());
    const all = this.root.querySelectorAll(".float");
    if (all.length > 14) all[0].remove();
    const d = document.createElement("div");
    d.className = `float ${cls}${text.endsWith("in one") || text.startsWith("Counter") ? " tally" : ""}`;
    d.textContent = text;
    d.style.transform = `translate(calc(${x}px - 50%), ${y}px)`;
    d.style.fontSize = `${size}px`;
    d.onanimationend = () => d.remove();
    $("#hud")?.append(d);
  }
  hint(html: string | null) {
    this.set("hint", html, () => {
      this.root.querySelector(".hint")?.remove();
      if (html) $("#hud")?.insertAdjacentHTML("beforeend", `<div class="hint">${html}</div>`);
    });
  }
  stick(s: { x0: number; y0: number; dx: number; dy: number } | null) {
    let el = document.getElementById("stick");
    if (!s) {
      el?.remove();
      return;
    }
    if (!el) {
      $("#hud")?.insertAdjacentHTML("beforeend", '<div id="stick"><i></i></div>');
      el = document.getElementById("stick");
    }
    if (el) {
      el.style.left = `${s.x0}px`;
      el.style.top = `${s.y0}px`;
      (el.firstChild as HTMLElement).style.transform = `translate(${s.dx}px, ${s.dy}px)`;
    }
  }

  draft(
    g: Sim,
    o: {
      day?: number;
      rush?: Rush;
      gained: number;
      flawless: boolean;
      next: string | null;
      auto?: number;
      signal?: AbortSignal;
      low?: boolean;
      boss?: string;
      balance?: string;
    },
    hover: () => void,
  ): Promise<number> {
    const boss = (g.wave + 1) % 5 === 0,
      title =
        g.wave === 0
          ? (o.rush ? "Blade Rush" : o.day !== undefined ? "Daily Challenge" : "Take a card")
          : o.flawless
            ? `Flawless · wave ${g.wave}`
            : g.alive || g.left || g.bossUp
              ? `Wave ${g.wave} survived`
              : `Wave ${g.wave} cleared`;
    this
      .screen(`<div id="draft"><h2 aria-live="polite">${title}${this.soundButton()}<small>${o.rush ? (g.wave ? `${o.rush.seconds}s left · Clock paused · ${o.rush.target ? `Cut ${o.rush.target} in one dash for +1s` : "Time bonus full"}` : "30s · Dash kills earn time. The target rises every 8s earned.") : g.wave === 0 ? (o.day !== undefined ? "Same opening hand all day · Local best · Resets at 00:00 UTC" : "Pick your first technique. Gold grants two levels.") : `+${fmt(o.gained)} points · Pick a card for wave ${g.wave + 1}`}${o.balance ? `<span class="fuel">Fee budget · ${o.balance}</span>` : ""}</small></h2><div class="cards">${g.cards
      .map((c, i) => {
        const id = c & 127,
          gold = c & 128,
          lv = g.ups[id] ?? 0,
          add = gold ? 2 : 1,
          pair = partner(id, g.ups),
          rice = id === 14 || id >= 16;
        return `<button ${o.low ? "disabled" : ""} class="card ${gold ? "gold" : ""}" data-style="${styles[id]}" data-card="${c}" data-i="${i}" style="animation-delay:${0.08 + i * 0.08}s"><span class="key">${i + 1}</span>${gold ? '<span class="twice">×2</span>' : ""}${CARDS[id][2]}<strong>${CARDS[id][0]}</strong><p>${CARDS[id][1](lv + add - 1)}</p><span class="pips"><em>${rice ? (id === 14 ? "Instant" : "Next wave") : pair ? `<span class="pair">Pairs with ${pair}</span>` : styles[id]}</em>${rice ? "" : [0, 1, 2].map((n) => `<i class="${n < lv ? "had" : n < lv + add ? "new" : ""}"></i>`).join("")}</span></button>`;
      })
      .join("")}</div>
      ${o.rush ? `<div class="rush-rule">${g.wave ? o.next || `Wave ${g.wave + 1} · +${o.rush.bonus}s earned` : "Up to 60s total · Fall and lose half your score"}</div>` : ""}
      ${!o.rush && g.wave && o.auto === undefined ? `<div id="risk"><button class="btn" id="bank">Bank ${fmt(g.score)} and leave</button><span>${boss ? (o.boss ?? "The shadow is next. ") : ""}${o.low ? "Low balance. Bank now to keep your score and reclaim the rest." : `Fall in wave ${g.wave + 1} and lose half your score.`}${o.next ? ` ${o.next}` : ""}</span></div>` : ""}</div>`);
    return new Promise((done) => {
      let key: ((e: KeyboardEvent) => void) | null = null;
      let chosen = false;
      const t0 = performance.now(),
        end = (i: number) => {
          if (chosen || performance.now() - t0 < 320 || (o.low && i < 3) || o.signal?.aborted) return;
          chosen = true;
          if (key) removeEventListener("keydown", key);
          if (i < 3) {
            $(".cards").classList.add("picked");
            this.root.querySelectorAll(".card")[i]?.classList.add("took");
          }
          $("#risk")?.classList.add("hide");
          done(i);
        };
      o.signal?.addEventListener(
        "abort",
        () => {
          if (key) removeEventListener("keydown", key);
          done(-1);
        },
        { once: true },
      );
      if (o.auto !== undefined) {
        setTimeout(() => end(o.auto!), 1500);
        $("#draft").style.pointerEvents = "none";
        return;
      }
      key = (e: KeyboardEvent) => {
        if (!e.repeat && ["Digit1", "Digit2", "Digit3"].includes(e.code)) end(+e.code[5] - 1);
      };
      addEventListener("keydown", key);
      this.root.querySelectorAll<HTMLElement>(".card").forEach((b, i) => {
        b.onclick = () => end(i);
        b.onpointerenter = hover;
      });
      const b = document.getElementById("bank");
      if (b) b.onclick = () => end(3);
    });
  }
  end(
    g: Sim,
    o: { day?: number; rush?: Rush; banked: boolean; bestCut: number; counters: number; best: number; prev: number; live: boolean; why?: string; watch?: string },
    again: () => void,
    menu: () => void,
  ) {
    this.showHud(false);
    const timedOut = o.rush && g.phase !== PHASE.DEAD;
    const nb = !o.watch && g.score > o.prev && g.score > 0,
      gap = o.prev - g.score;
    const why =
      o.why ??
      (timedOut ? "You kept every point." : o.banked
        ? "You walked away with all of it."
        : `${NAMES[g.killer][0].toUpperCase()}${NAMES[g.killer].slice(1)} got you. ${TIPS[g.killer]}`);
    this
      .screen(`<div id="end">${o.rush ? `<div class="daily-result">Blade Rush · +${o.rush.bonus}s earned</div>` : ""}${o.day === undefined ? "" : `<div class="daily-result">Daily Challenge · ${new Date(o.day * 86400000).toISOString().slice(0,10)} UTC</div>`}<h2>${o.watch ? `${o.watch} ` : ""}${timedOut ? "Time’s up" : o.banked ? (o.watch ? "banked" : "Banked") : `${o.watch ? "fell" : "Fell"} in wave ${g.wave}`}</h2><div class="big num ${nb ? "best" : ""}">${fmt(g.score)}</div>
      <div class="facts"><div><b class="num">${fmt(g.kills)}</b><span>cut down</span></div><div><b class="num">${fmt(g.bestCombo)}</b><span>longest combo</span></div><div><b class="num">${Math.floor(g.tick / 1800)}:${String(Math.floor(g.tick / 30) % 60).padStart(2, "0")}</b><span>alive</span></div></div>
      ${!o.watch && (o.bestCut > 1 || o.counters) ? `<div class="feats">${[
        o.bestCut > 1 ? `${o.bestCut} in one dash` : "",
        o.counters ? `${o.counters} counter${o.counters === 1 ? "" : "s"}` : "",
      ].filter(Boolean).join(" · ")}</div>` : ""}
      <div class="why">${why}</div><div class="proof" id="proof" role="status">${nb && o.prev ? `Your best yet, by ${fmt(-gap)}.` : nb ? "Your first score to beat." : gap > 0 && !o.watch ? `${fmt(gap)} short of your best.` : ""}</div>
      <div class="row" style="justify-content:center"><button class="btn gold" id="again">${o.watch ? "Beat it" : o.rush ? "Rush again" : o.day !== undefined ? "Retry daily" : "One more"}</button><button class="btn" id="home">Menu</button>${this.soundButton()}</div></div>`);
    $("#again").onclick = again;
    $("#home").onclick = menu;
  }
  proof(s: string) {
    const e = document.getElementById("proof");
    if (e) e.textContent = s;
  }
  async veil(
    title: string,
    text: string | ReturnType<typeof openingReview>,
    button?: string,
    other?: string,
    escapePrimary = false,
    controlsForTouch?: boolean,
  ): Promise<boolean> {
    this.unveil();
    const dialog = document.createElement("dialog");
    dialog.id = "veil";
    dialog.setAttribute("aria-labelledby", "dialog-title");
    dialog.innerHTML = '<h2 id="dialog-title"></h2><p></p><div class="row"></div>';
    dialog.querySelector("h2")!.textContent = title;
    const body = dialog.querySelector("p")!;
    if (typeof text === "string") body.textContent = text;
    else {
      dialog.className = "quote";
      const owner = document.createElement("div"), total = document.createElement("strong");
      owner.textContent = text.owner;
      total.textContent = text.total;
      const list = document.createElement("dl");
      for (const [name, amount] of text.rows) {
        const term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = name;
        value.textContent = amount;
        list.append(term, value);
      }
      body.before(owner, total, list);
      body.textContent = text.note;
    }
    if (controlsForTouch !== undefined) {
      dialog.classList.add("with-controls");
      body.insertAdjacentHTML("afterend", this.controls(controlsForTouch));
      dialog.querySelector("h2")!.insertAdjacentHTML("afterend", this.soundButton());
    }
    this.root.append(dialog);
    this.paintSound();
    return new Promise((resolve) => {
      const add = (label: string, answer: boolean) => {
        const b = document.createElement("button");
        if (answer) b.autofocus = true;
        b.className = answer ? "btn gold" : "btn";
        b.textContent = label;
        b.onclick = () => dialog.close(answer ? "yes" : "no");
        dialog.querySelector(".row")!.append(b);
      };
      if (button) add(button, true);
      if (other) add(other, false);
      dialog.oncancel = (e) => {
        e.preventDefault();
        if (button) dialog.close(other && !escapePrimary ? "no" : "yes");
      };
      dialog.onclose = () => {
        dialog.remove();
        resolve(dialog.returnValue === "yes");
      };
      dialog.showModal();
    });
  }
  veilText(s: string) {
    const e = document.querySelector("#veil p");
    if (e) e.textContent = s;
  }
  unveil() {
    const d = document.querySelector<HTMLDialogElement>("#veil");
    if (d) {
      d.close("dismiss");
      d.remove();
    }
  }
  toast(s: string) {
    document.getElementById("toast")?.remove();
    const d = document.createElement("div");
    d.id = "toast";
    d.setAttribute("role", "alert");
    d.textContent = s;
    this.root.append(d);
    setTimeout(() => d.remove(), 7000);
  }
}
