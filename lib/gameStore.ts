"use client";

import { create } from "zustand";
import { readLocal, writeLocal, readBest } from "@/lib/storage";
import { sfx } from "@/lib/sound";
import { preloadCharacterModel } from "@/lib/preloadCharacter";
import { CHARACTERS, type CharacterId } from "@/lib/characters";
import { beginRun, claimRun, type RunProof } from "@/lib/leaderboard";
import { BIG, SITE_GOAL, WORLD } from "@/lib/game/scale";
import { useProfile } from "@/lib/profile";
import { moveState } from "@/lib/gameState";
import { loadPending, savePending, type PendingRun } from "@/lib/pendingRun";
import { readMilestones, saveMilestones, type MilestoneId } from "@/lib/milestones";
export type { PendingRun } from "@/lib/pendingRun";
import {
  RUN_SECONDS,
  activeMutator,
  baseScoreOf,
  computeRunScore,
  type DifficultyId,
  type Mutator,
  type RunStats,
} from "@/lib/scoreFormula";

export { RUN_SECONDS, activeMutator };

const TOTAL_SITES = SITE_GOAL;
export type { DifficultyId, Mutator };

/**
 * X1 Ninja Survivors — game state. Authoritative per-frame numbers live in the
 * mutable `run` object (60fps hot path, no React); the zustand store mirrors a
 * snapshot ~4x/s for the DOM HUD, plus mode/choices/sites which change rarely.
 */

export type GameMode = "explore" | "menu" | "play" | "paused" | "levelup" | "dead" | "won" | "timeup";

export type TutorialPhase = "move" | "capture" | "capture-wait" | "levelup" | "done";
export type PracticePhase = "move" | "attack" | "pickup" | "dash" | "capture" | "done";

// The run is a TIME ATTACK: every player gets the same clock, and the
// leaderboard is the best score inside it. Beat the map (all sites + final
// boss) before the bell for the win + conquest bonus; otherwise the bell
// ends the run where you stand. This is what stops "avoid the bosses and
// farm the horde forever" — score is bounded by the window, not by how long
// you can survive. scoreOf() caps its time term at this same value so the
// two can never drift.

export const DIFFICULTIES = {
  normal: {
    name: "Normal",
    desc: BIG ? `Run through ${TOTAL_SITES} project beacons and defeat the final boss.` : "Capture every project and defeat the final boss.",
    scoreMult: 1,
    enemyMult: 1,
    statMult: 1,
    blockSeconds: 30,
  },
  hard: {
    name: "Hard",
    desc: "20-second blocks, denser horde. Faster, juicier.",
    scoreMult: 1.5,
    enemyMult: 1.3,
    statMult: 1,
    blockSeconds: 20,
  },
  cursed: {
    name: "Cursed",
    desc: "Start 30% weaker. Endure. Double score.",
    scoreMult: 2,
    enemyMult: 1,
    statMult: 0.7,
    blockSeconds: 30,
  },
} as const;

// ---- daily seed + weekly mutator (client-side meta) ----

/** Deterministic integer hash for today's UTC date. Everyone on earth sees the
 *  same site order and upgrade offers on a given day. */
export function dailySeed(d = new Date()): number {
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  const da = d.getUTCDate();
  return (y * 10000 + mo * 100 + da) ^ 0x9e3779b9;
}

/** Mulberry32 — tiny, decent seeded PRNG. */
function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Current run clock, including any weekly time mutator. */
export function effectiveRunSeconds(r = run): number {
  return RUN_SECONDS * (r.timeMult ?? 1);
}

// ---- registries (ported from the original X1 Ninja Survivors) ----

export type EnemyTypeId = "goblin" | "gremlin" | "rug" | "boss";

export const ENEMY_TYPES: Record<
  EnemyTypeId,
  {
    hp: number;
    speed: number; // rad/s along the surface
    radius: number; // world units (mesh scale)
    dmg: number; // hp/s on contact
    xp: number;
    gemSplit: number;
    color: string;
    weight: (block: number) => number;
  }
> = {
  goblin: { hp: 22, speed: 0.26, radius: 0.055, dmg: 13, xp: 2, gemSplit: 1, color: "#e0563f", weight: () => 10 },
  gremlin: { hp: 10, speed: 0.42, radius: 0.04, dmg: 9, xp: 1, gemSplit: 1, color: "#fb923c", weight: (b) => (b >= 1 ? 8 : 0) },
  // the heavy mob IS the rug on screen (RugMob) — name and color now match
  rug: { hp: 90, speed: 0.13, radius: 0.09, dmg: 24, xp: 8, gemSplit: 4, color: "#d4a03b", weight: (b) => (b >= 2 ? 4 : 0) },
  boss: { hp: 1100, speed: 0.19, radius: 0.18, dmg: 75, xp: 64, gemSplit: 10, color: "#f0c75e", weight: () => 0 },
};

export type UpgradeDef = {
  id: string;
  name: string;
  desc: (lv: number) => string;
  maxLevel: number;
  weight: number;
  /** evolution: requires both listed upgrades at max level; offered as a golden card */
  requires?: [string, string];
};

export const UPGRADES: UpgradeDef[] = [
  { id: "damage", name: "Poison Blades", desc: (l) => `+${6 * l} shuriken damage`, maxLevel: 5, weight: 8 },
  { id: "firerate", name: "Quick Hands", desc: (l) => `${12 * l}% faster throws`, maxLevel: 4, weight: 8 },
  { id: "multishot", name: "Fan of Blades", desc: (l) => `throw ${1 + l} shurikens`, maxLevel: 3, weight: 5 },
  { id: "speed", name: "Swift Tabi", desc: (l) => `+${10 * l}% run speed`, maxLevel: 3, weight: 8 },
  { id: "magnet", name: "Coin Magnet", desc: (l) => `+${60 * l}% pickup range`, maxLevel: 3, weight: 7 },
  { id: "vitality", name: "Iron Gi", desc: (l) => `+${25 * l} max hp & heal`, maxLevel: 3, weight: 6 },
  { id: "katana", name: "Orbiting Katana", desc: (l) => `${l} spinning katana${l > 1 ? "s" : ""}`, maxLevel: 2, weight: 4 },
  // ---- wave-1 weapons: change how you position, not just numbers ----
  { id: "arcnode", name: "Arc Node", desc: (l) => `lightning chains through ${1 + l} enemies — herd them`, maxLevel: 4, weight: 6 },
  { id: "halo", name: "Ion Halo", desc: (l) => `burning aura around you, ${(0.16 + 0.03 * l).toFixed(2)} rad wide`, maxLevel: 4, weight: 6 },
  // ---- wave-1 passives: the health-tension kit ----
  { id: "armor", name: "Validator Plating", desc: (l) => `−${8 * l}% contact damage`, maxLevel: 3, weight: 7 },
  { id: "lifesteal", name: "Crimson Protocol", desc: (l) => `heal ${3 * l}% of damage you deal`, maxLevel: 3, weight: 5 },
  { id: "regen", name: "Uptime", desc: (l) => `+${(0.8 * l).toFixed(1)} hp/s regeneration`, maxLevel: 3, weight: 6 },
  { id: "crit", name: "MEV Strike", desc: (l) => `${8 * l}% chance to hit for double`, maxLevel: 3, weight: 5 },
  // ---- evolutions (weight 0: never rolled — injected when ingredients max) ----
  { id: "bladestorm", name: "Blade Storm", desc: () => "every 3s: a 360° nova of 12 shurikens", maxLevel: 1, weight: 0, requires: ["multishot", "firerate"] },
  { id: "tempest", name: "Crimson Tempest", desc: () => "4 burning katanas · double blade damage", maxLevel: 1, weight: 0, requires: ["damage", "katana"] },
  { id: "whirlwind", name: "Golden Whirlwind", desc: () => "your sprint leaves a damaging golden wake", maxLevel: 1, weight: 0, requires: ["speed", "magnet"] },
  { id: "chainreaction", name: "Chain Reaction", desc: () => "lightning chains through EVERYTHING and always crits", maxLevel: 1, weight: 0, requires: ["arcnode", "crit"] },
  { id: "meltdown", name: "Core Meltdown", desc: () => "huge halo · enemies inside slowed to a crawl", maxLevel: 1, weight: 0, requires: ["halo", "armor"] },
];

// Same mechanic, different fantasy: per-character names/copy for shared
// upgrade IDs, so CAPY is never offered "throw more shurikens".
const UPGRADE_FLAVOR: Partial<
  Record<string, Partial<Record<CharacterId, { name?: string; desc?: (l: number) => string }>>>
> = {
  damage: {
    jack: { name: "Loaded XEN Coins", desc: (l) => `+${6 * l} coin damage` },
    theo: { name: "Prompt Tuning", desc: (l) => `+${6 * l} pulse damage` },
    capy: { name: "Sharpened Slash", desc: (l) => `+${6 * l} slash damage` },
  },
  firerate: {
    jack: { name: "Rapid Mint", desc: (l) => `${12 * l}% faster coin throws` },
    theo: { name: "Token Streaming", desc: (l) => `${12 * l}% faster pulses` },
    capy: { name: "Frenzied Cleave", desc: (l) => `${12 * l}% faster swings` },
  },
  multishot: {
    jack: { name: "Coin Fan", desc: (l) => `throw ${1 + l} coins` },
    theo: { name: "Parallel Prompts", desc: (l) => `fire ${1 + l} pulses` },
    capy: { name: "Wider Cleave", desc: (l) => `+${30 * l}% slash arc & reach` },
  },
  bladestorm: {
    jack: { name: "XEN Detonation", desc: () => "every 3s: a ring of 12 exploding coins" },
    theo: { name: "Prompt Cascade", desc: () => "every 3s: a radial burst of chaining pulses" },
    capy: { name: "Validator Sweep", desc: () => "every 3s: a full-circle cleave" },
  },
};

/** Display name/desc for an upgrade as THIS character experiences it. */
export function upgradeView(id: string, character: CharacterId = run.character) {
  const def = UPGRADES.find((u) => u.id === id);
  const f = UPGRADE_FLAVOR[id]?.[character];
  return {
    name: f?.name ?? def?.name ?? id,
    desc: f?.desc ?? def?.desc ?? (() => ""),
  };
}

// ---- per-run mutable state (game loop writes, never re-renders React) ----

export const run = {
  id: 0,
  practice: false,
  t: 0,
  hp: 100,
  maxHp: 100,
  xp: 0,
  xpNext: 8,
  level: 1,
  block: 0,
  kills: 0,
  captured: 0,
  upgrades: {} as Record<string, number>,
  // effect expiry timestamp (compared against run.t) — only the shield is
  // timed; permanent site buffs live in `perm`
  fx: { shield: 0 },
  // PERMANENT stacks from captured sites — the ninja grows all run
  perm: { speed: 0, dmg: 0, rate: 0, xp: 0, magnet: 0 },
  // additive fractional bonuses from sites (e.g. 0.05 = +5%), with random
  // variance and diminishing returns for repeated same-kind captures
  permAdd: { speed: 0, dmg: 0, rate: 0, xp: 0, magnet: 0 },
  kindCaptures: {} as Record<string, number>,
  speedMult: 1, // consumed by the planet movement controller
  lastHitAt: -10,
  // big world: dash (Space/Shift). dashAt = start of the last dash, i-frames
  // run past the burst so a dodge through a crowd is safe
  dashAt: -10,
  dashReadyAt: 0,
  iframesUntil: 0,
  // big world: camera kick (charger hits, captures). kickX/kickZ = world-space
  // shove direction on the ground plane; Rig reads these
  kickAt: -10,
  kickAmp: 0,
  kickX: 0,
  kickZ: 0,
  killedBy: "", // flavor id of the last thing that bit us
  finalBossAlive: false,
  /** any block boss (whale/nemesis) currently on the field */
  bossAlive: false,
  character: "ninja" as CharacterId,
  damage: 0, // total damage dealt (feeds the score formula)
  difficulty: "normal" as DifficultyId,
  // client-side weekly mutator + deterministic daily seed
  mutator: activeMutator(),
  timeMult: 1,
  scoreMult: 1,
  rng: mulberry32(dailySeed()),
};

export function charDef() {
  return CHARACTERS[run.character];
}

export function resetRun(diff?: DifficultyId, character?: CharacterId) {
  run.id++;
  run.practice = false;
  if (diff) run.difficulty = diff;
  const statMult = DIFFICULTIES[run.difficulty].statMult;
  run.t = 0;
  run.character = character ?? run.character;
  run.maxHp = Math.round(100 * statMult * charDef().hp);
  run.hp = run.maxHp;
  run.xp = 0;
  run.xpNext = 8;
  run.level = 1;
  run.block = 0;
  run.kills = 0;
  run.captured = 0;
  run.upgrades = {};
  run.fx = { shield: 0 };
  run.perm = { speed: 0, dmg: 0, rate: 0, xp: 0, magnet: 0 };
  run.permAdd = { speed: 0, dmg: 0, rate: 0, xp: 0, magnet: 0 };
  run.kindCaptures = {};
  run.speedMult = 1;
  run.lastHitAt = -10;
  run.dashAt = -10;
  run.dashReadyAt = 0;
  run.iframesUntil = 0;
  run.kickAt = -10;
  run.kickAmp = 0;
  run.killedBy = "";
  run.finalBossAlive = false;
  run.bossAlive = false;
  run.damage = 0;
  run.mutator = activeMutator();
  run.timeMult = run.mutator.timeMult;
  run.scoreMult = run.mutator.scoreMult;
  run.rng = mulberry32(dailySeed());

  // weekly mutator: bonus starting levels
  const bonusLevels = run.difficulty === "cursed" ? (run.mutator.startLevel ?? 0) : 0;
  if (bonusLevels > 0) {
    run.level += bonusLevels;
    // each level roughly doubles the next threshold
    run.xpNext = Math.round(run.xpNext * Math.pow(2, bonusLevels));
  }
}

/** Base score before the weekly mutator multiplier is applied. */
export function scoreOf() {
  return baseScoreOf({
    t: run.t,
    kills: run.kills,
    damage: run.damage,
    captured: run.captured,
    win: false,
    difficulty: run.difficulty,
    mutatorScoreMult: run.scoreMult,
    timeMult: run.timeMult,
    world: WORLD,
  });
}

/** Final score for the current run, including mutator multipliers. */
export function runScore(win = false): number {
  return computeRunScore({
    t: run.t,
    kills: run.kills,
    damage: run.damage,
    captured: run.captured,
    win,
    difficulty: run.difficulty,
    mutatorScoreMult: run.scoreMult,
    timeMult: run.timeMult,
    world: WORLD,
  });
}

function snapshotStats(win: boolean): RunStats {
  return {
    t: run.t,
    kills: run.kills,
    damage: run.damage,
    captured: run.captured,
    win,
  };
}

export type ClaimState = { k: "idle" | "busy" | "done" | "error"; msg?: string };

/** Token for the run in progress, requested the moment it starts. */
let proofPromise: Promise<RunProof | null> = Promise.resolve(null);

// derived combat numbers (upgrades + timed powerups)
export function shurikenDamage() {
  // The Ninja previously spent both pierce hits on the first enemy. Keep
  // that per-throw damage now that each enemy can only be hit once; piercing
  // through a second enemy must not come with a silent damage reduction.
  const piercingDamage = charDef().weapon.kind === "shuriken" ? 2 : 1;
  // Cursed's statMult (0.7) now weakens outgoing damage too — the mode is
  // meant to make you 30% weaker, not just squishier. Normal/Hard = ×1.
  return (
    (10 + 6 * (run.upgrades.damage ?? 0)) *
    (1 + Math.min(1.5, run.permAdd.dmg)) *
    charDef().dmg *
    piercingDamage *
    DIFFICULTIES[run.difficulty].statMult
  );
}
export function fireCooldown() {
  // permAdd.rate is the total fractional fire-rate bonus (mean ~6% per stack).
  // Convert back to equivalent stacks so the curve stays the same shape.
  const rateStacks = run.permAdd.rate / 0.06;
  return Math.max(
    0.15,
    0.55 * charDef().cooldown * Math.pow(0.88, run.upgrades.firerate ?? 0) * Math.pow(0.94, rateStacks),
  );
}
export function magnetAngle() {
  // capped: a fully-stacked magnet used to vacuum more than the visible planet
  return Math.min(
    1.1,
    0.75 * 0.2 * (1 + 0.6 * (run.upgrades.magnet ?? 0)) * (1 + run.permAdd.magnet / 0.08),
  );
}
export function currentSpeedMult() {
  const finalStand = run.hp < run.maxHp * 0.2 ? 1.3 : 1;
  return (
    (1 + 0.1 * (run.upgrades.speed ?? 0)) *
    (1 + Math.min(0.45, run.permAdd.speed)) *
    DIFFICULTIES[run.difficulty].statMult *
    charDef().speed *
    finalStand
  );
}
export function xpMult() {
  return (1 + run.permAdd.xp) * charDef().xp;
}
export function armorMult() {
  return Math.max(0.15, 1 - 0.08 * (run.upgrades.armor ?? 0) - charDef().armor);
}
export function lifestealPct() {
  return 0.03 * (run.upgrades.lifesteal ?? 0);
}
export function regenRate() {
  return 0.8 * (run.upgrades.regen ?? 0);
}
export function critChance() {
  return 0.08 * (run.upgrades.crit ?? 0);
}
export function haloAngle() {
  const lv = run.upgrades.halo ?? 0;
  if (lv === 0) return 0;
  return (0.16 + 0.03 * lv) * (run.upgrades.meltdown ? 1.6 : 1);
}

// ---- React-facing store ----

type Hud = {
  hp: number;
  maxHp: number;
  xp: number;
  xpNext: number;
  level: number;
  block: number;
  time: number;
  kills: number;
  captured: number;
  upgrades: Record<string, number>;
  shield: boolean;
  finalBoss: boolean;
  hit: boolean;
  diff: DifficultyId;
};

type GameStore = {
  practicePhase: PracticePhase | null;
  startPractice: () => void;
  milestones: MilestoneId[];
  earnedMilestones: MilestoneId[];
  unlockMilestone: (id: MilestoneId) => void;
  mode: GameMode;
  hud: Hud;
  choices: string[];
  rerolls: number;
  reroll: () => void;
  activeSites: string[];
  best: number;
  pb: number; // personal best for the currently selected character + difficulty
  /** true if the just-ended run set a new per-character/difficulty PB */
  newPb: boolean;
  character: CharacterId;
  setCharacter: (c: CharacterId) => void;
  /** score of the run that just ended (0 = none) */
  finalScore: number;
  /** boss entrance nameplate — set by the game loop, shown ~3s by the HUD */
  bossCard: string;
  bossCardAt: number;
  /** the last finished run, until claimed or replaced by a new run */
  pending: PendingRun | null;
  reviewPending: () => void;
  claimState: ClaimState;
  /** post the pending run to the leaderboard — one wallet prompt */
  claim: (paid?: boolean) => Promise<void>;
  start: (diff?: DifficultyId) => void;
  openMenu: () => void;
  pause: () => void;
  resume: () => void;
  quit: () => void;
  deathCause: string;
  endRun: (kind: "dead" | "timeup" | "won") => void;
  die: () => void;
  timeUp: () => void;
  win: () => void;
  syncHud: () => void;
  offerLevelUp: (choices: string[]) => void;
  pick: (id: string) => void;
  setActiveSites: (ids: string[]) => void;
  capturedIds: string[];
  /** transient id of a site whose arrow the player just tapped to flash */
  flashSiteId: string | null;
  tutorialPhase: TutorialPhase;
  tutorialCompleted: boolean;
  setTutorialPhase: (p: TutorialPhase) => void;
};

const emptyHud = (): Hud => ({
  hp: run.hp,
  maxHp: run.maxHp,
  xp: run.xp,
  xpNext: run.xpNext,
  level: run.level,
  block: run.block,
  time: run.t,
  kills: run.kills,
  captured: run.captured,
  upgrades: { ...run.upgrades },
  shield: run.t < run.fx.shield,
  finalBoss: run.finalBossAlive,
  hit: run.t - run.lastHitAt < 0.35,
  diff: run.difficulty,
});

// big and classic runs score on different scales — keep their bests apart
// (classic keeps the original keys so existing bests carry over)
const WORLD_SUFFIX = BIG ? "_big" : "";
const BEST_KEY = `x1world_best_score${WORLD_SUFFIX}`;
const TUTORIAL_KEY = "x1world_tutorial_v1";

const pbKey = (char: CharacterId, diff: DifficultyId) => `x1world_pb_${char}_${diff}${WORLD_SUFFIX}`;
function readPb(char: CharacterId, diff: DifficultyId) {
  if (typeof window === "undefined") return 0;
  return readBest(pbKey(char, diff));
}
export function getPb(char: CharacterId, diff: DifficultyId) {
  return readPb(char, diff);
}
function writePb(char: CharacterId, diff: DifficultyId, score: number) {
  if (typeof window === "undefined") return;
  const key = pbKey(char, diff);
  const prev = readBest(key);
  writeLocal(key, String(Math.max(prev, score)));
}

function readTutorialCompleted(): boolean {
  if (typeof window === "undefined") return false;
  return readLocal(TUTORIAL_KEY) === "1";
}

/** Only trust localStorage if it names a real, unlocked character. */
function readSavedCharacter(): CharacterId {
  if (typeof window === "undefined") return "ninja";
  const c = readLocal("x1world_char") as CharacterId | null;
  return c && CHARACTERS[c]?.unlocked ? c : "ninja";
}

export const useGame = create<GameStore>((set, get) => ({
  practicePhase: null,
  milestones: readMilestones(),
  earnedMilestones: [],
  unlockMilestone: (id) => {
    if (run.practice || get().milestones.includes(id)) return;
    const milestones = [...get().milestones, id];
    saveMilestones(milestones);
    set({ milestones, earnedMilestones: [...get().earnedMilestones, id] });
  },
  startPractice: () => {
    if (!BIG) return; // Classic links to the big-world training arena.
    resetRun("normal", get().character);
    run.practice = true;
    run.fx.shield = Infinity;
    run.level = 1;
    run.xpNext = Infinity;
    set({ mode: "play", practicePhase: "move", hud: emptyHud(), choices: [],
      activeSites: [], capturedIds: [], bossCard: "", bossCardAt: 0,
      tutorialPhase: "done", earnedMilestones: [] });
  },
  mode: "menu", // the game IS the landing experience; explore is the side quest
  hud: emptyHud(),
  character: readSavedCharacter(),
  choices: [],
  rerolls: 1,
  activeSites: [],
  capturedIds: [],
  flashSiteId: null,
  tutorialPhase: readTutorialCompleted() ? "done" : "move",
  tutorialCompleted: readTutorialCompleted(),
  best: 0,
  pb: readPb(readSavedCharacter(), run.difficulty),
  newPb: false,
  finalScore: 0,
  bossCard: "",
  bossCardAt: 0,
  pending: loadPending(WORLD),
  reviewPending: () => {
    const p = get().pending;
    if (!p) return;
    set({ mode: p.recap?.ending ?? (p.stats.win ? "won" : "timeup"), finalScore: p.score,
      deathCause: p.recap?.deathCause ?? "", practicePhase: null,
      pb: p.recap ? readPb(p.recap.character, p.diff) : get().pb,
      newPb: p.recap ? p.score > p.recap.previousBest : false });
  },
  claimState: { k: "idle" },
  deathCause: "",
  start: (diff) => {
    resetRun(diff ?? run.difficulty, get().character);
    const difficulty = diff ?? run.difficulty;
    // every run gets a server token up front, so the player can connect a
    // wallet at the end and still claim (a token minted at claim time would
    // fail the server's wall-clock check)
    proofPromise = beginRun(difficulty, WORLD).then((proof) => (proof && proof.difficulty === difficulty ? proof : null));
    const best =
      typeof window !== "undefined" ? readBest(BEST_KEY) : 0;
    const completed = get().tutorialCompleted || readTutorialCompleted();
    const char = get().character;
    // a new run supersedes the previous unclaimed score
    savePending(WORLD, null);
    set({
      mode: "play",
      practicePhase: null,
      earnedMilestones: [],
      hud: emptyHud(),
      choices: [],
      rerolls: 1,
      activeSites: [],
      capturedIds: [],
      best,
      pb: readPb(char, difficulty),
      finalScore: 0,
      pending: null,
      claimState: { k: "idle" },
      newPb: false,
      tutorialPhase: completed ? "done" : "move",
      tutorialCompleted: completed,
    });
  },
  openMenu: () => {
    resetRun();
    const best =
      typeof window !== "undefined" ? readBest(BEST_KEY) : 0;
    const char = get().character;
    set({ mode: "menu", practicePhase: null, hud: emptyHud(), choices: [], activeSites: [], capturedIds: [], best, pb: readPb(char, run.difficulty), newPb: false, bossCard: "", bossCardAt: 0 });
  },
  pause: () => {
    if (get().mode === "play") {
      moveState.pushVX = 0;
      moveState.pushVZ = 0;
      set({ mode: "paused", hud: emptyHud() });
    }
  },
  resume: () => {
    if (get().mode === "paused" && get().practicePhase !== "done") set({ mode: "play" });
  },
  quit: () => set({ mode: "explore", activeSites: [], capturedIds: [], bossCard: "", bossCardAt: 0 }),
  endRun: (kind) => {
    if (run.practice) {
      set({ mode: "paused", practicePhase: "done" });
      return;
    }
    if (kind === "won") get().unlockMilestone("victory");
    const win = kind === "won";
    const score = runScore(win);
    const stats = snapshotStats(win);
    const diff = run.difficulty;
    const prevPb = typeof window !== "undefined" ? readPb(run.character, diff) : 0;
    let best = 0;
    if (typeof window !== "undefined") {
      best = Math.max(score, readBest(BEST_KEY));
      writeLocal(BEST_KEY, String(best));
      writePb(run.character, diff, score);
    }
    if (kind === "dead") sfx.death();
    else sfx.win(); // the bell is the EXPECTED end — a flourish, not a sting
    const pending: PendingRun = { world: WORLD, score, diff, stats, proof: null,
      recap: { character: run.character, upgrades: { ...run.upgrades }, siteBonuses: { ...run.permAdd },
        deathCause: kind === "dead" ? run.killedBy : "", ending: kind, previousBest: prevPb } };
    savePending(WORLD, pending);
    set({
      mode: kind,
      finalScore: score,
      best,
      pb: readPb(run.character, diff),
      newPb: score > prevPb,
      deathCause: kind === "dead" ? run.killedBy : "",
      pending,
      claimState: { k: "idle" },
      hud: emptyHud(),
    });
    void proofPromise.then((proof) => {
      const cur = get().pending;
      if (!proof || !cur || cur !== pending) return;
      const next = { ...cur, proof };
      savePending(WORLD, next);
      set({ pending: next });
    });
  },
  die: () => get().endRun("dead"),
  timeUp: () => get().endRun("timeup"),
  win: () => get().endRun("won"),
  claim: async (paid = false) => {
    const p = get().pending;
    if (!p || p.claimed || get().claimState.k === "busy") return;
    const name = useProfile.getState().name.trim();
    if (!name) {
      set({ claimState: { k: "error", msg: "pick a name first" } });
      return;
    }
    set({ claimState: { k: "busy" } });
    const proof = p.proof ?? (await proofPromise);
    if (!proof) {
      set({ claimState: { k: "error", msg: "this run wasn't registered with the server — play another to rank" } });
      return;
    }
    const r = await claimRun({
      name,
      score: p.score,
      diff: p.diff,
      stats: p.stats,
      proof,
      totalSites: TOTAL_SITES,
      txSig: p.txSig,
    }, paid).catch(() => ({ ok: false as const, error: "Posting interrupted. Check receipts before retrying.", txSig: p.txSig }));
    // a new run may have started while the wallet prompt was open
    if (get().pending !== p && get().pending?.proof?.rid !== proof.rid) return;
    const next: PendingRun = r.ok
      ? { ...p, proof, claimed: { verified: r.verified, txSig: r.txSig } }
      : { ...p, proof, txSig: r.txSig ?? p.txSig };
    savePending(WORLD, next);
    set({
      pending: next,
      claimState: r.ok ? { k: "done" } : { k: "error", msg: r.error },
    });
  },
  syncHud: () => set({ hud: emptyHud() }),
  offerLevelUp: (choices) => {
    if (get().tutorialPhase === "capture-wait") {
      set({ mode: "levelup", choices, hud: emptyHud(), tutorialPhase: "levelup" });
    } else {
      set({ mode: "levelup", choices, hud: emptyHud() });
    }
  },
  pick: (id) => {
    // only apply an upgrade that was actually offered this level-up
    if (get().mode !== "levelup" || !get().choices.includes(id)) return;
    const def = UPGRADES.find((u) => u.id === id);
    if (def?.requires) sfx.evolve();
    else sfx.ui();
    run.upgrades[id] = (run.upgrades[id] ?? 0) + 1;
    if (def?.requires) get().unlockMilestone("evolution");
    if (id === "vitality") {
      // incremental — preserves Cursed's stat penalty AND fort capture bonuses
      run.maxHp += 25;
      run.hp = Math.min(run.maxHp, run.hp + 25);
    }
    const tutorialDone = get().tutorialPhase === "levelup";
    if (tutorialDone && typeof window !== "undefined") {
      writeLocal(TUTORIAL_KEY, "1");
    }
    set({
      mode: "play",
      choices: [],
      hud: emptyHud(),
      tutorialPhase: tutorialDone ? "done" : get().tutorialPhase,
      tutorialCompleted: tutorialDone || get().tutorialCompleted,
    });
  },
  reroll: () => {
    const { mode, rerolls, choices } = get();
    if (mode !== "levelup" || rerolls <= 0) return;
    const alternative = UPGRADES.some((u) => u.weight > 0 &&
      (run.upgrades[u.id] ?? 0) < u.maxLevel && !choices.includes(u.id));
    if (!alternative) return;
    sfx.ui();
    set({ choices: rollChoices(choices), rerolls: rerolls - 1 });
  },
  setActiveSites: (ids) => set({ activeSites: ids }),
  setCharacter: (c) => {
    if (typeof window !== "undefined") writeLocal("x1world_char", c);
    preloadCharacterModel(c);
    set({ character: c, pb: readPb(c, run.difficulty) });
    sfx.ui();
  },
  setTutorialPhase: (p) => {
    if (get().tutorialCompleted) return;
    if (p === "done") writeLocal(TUTORIAL_KEY, "1");
    set({ tutorialPhase: p, tutorialCompleted: p === "done" });
  },
}));

/** Roll 3 distinct upgrade choices weighted like the original game. */
export function rollChoices(previous: readonly string[] = []): string[] {
  // EVERY ready evolution jumps the queue as a guaranteed card — a second
  // ready evo must not stay hidden until the next level-up
  const evos = UPGRADES.filter(
    (u) =>
      u.requires &&
      !(run.upgrades[u.id] ?? 0) &&
      u.requires.every((r) => (run.upgrades[r] ?? 0) >= (UPGRADES.find((x) => x.id === r)?.maxLevel ?? 99)),
  );
  const pool = UPGRADES.filter((u) => u.weight > 0 && (run.upgrades[u.id] ?? 0) < u.maxLevel);
  const out: string[] = evos.map((e) => e.id);
  const candidates = pool.filter((u) => !previous.includes(u.id));
  const fallback = pool.filter((u) => previous.includes(u.id));
  const want = charDef().choices ?? 3; // THEO's AI surfaces an extra option
  while (out.length < want && (candidates.length > 0 || fallback.length > 0)) {
    if (!candidates.length) candidates.push(...fallback.splice(0));
    const total = candidates.reduce((s, u) => s + u.weight, 0);
    const rng = run.rng ?? Math.random;
    let r = rng() * total;
    let idx = 0;
    for (let i = 0; i < candidates.length; i++) {
      r -= candidates[i].weight;
      if (r <= 0) {
        idx = i;
        break;
      }
    }
    out.push(candidates[idx].id);
    candidates.splice(idx, 1);
  }
  return out;
}
