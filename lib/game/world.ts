import * as THREE from "three";
import { HEX } from "@/lib/theme";
import { BOSS_PENDING_SLOTS } from "@/lib/bossTelegraph";
import {
  MAX_BOOMS,
  MAX_GLOBS,
  MAX_CAPTURE_FX,
  MAX_DMG_NUMS,
  MAX_ENEMIES,
  MAX_GEMS,
  MAX_KATANAS,
  MAX_PARTS,
  MAX_PENDING,
  MAX_SHURIKENS,
  MAX_WAKE,
  type Boom,
  type BossPending,
  type CaptureFx,
  type DmgNum,
  type Enemy,
  type Gem,
  type Glob,
  type Katana,
  type Part,
  type PendingSpawn,
  type Shuriken,
  type Wake,
} from "@/lib/game/arena";

/**
 * The arena's entity pools and timers. A module singleton mutated by the sim
 * (lib/game/sim.ts) and read by the renderers — deliberately outside React
 * state, like lib/gameState.ts, because it changes 120 times a second.
 */
export const world = {
  enemies: Array.from({ length: MAX_ENEMIES }, (): Enemy => ({
    alive: false, type: "goblin", dir: new THREE.Vector3(), hp: 0, maxHp: 0, speed: 0, radius: 0, dmg: 0, xp: 0,
    gemSplit: 1, t: 0, biteAt: 0, recoilUntil: 0, hitFlashUntil: 0, bossKind: "whale", markedUntil: 0, lungeAt: 0,
    windupUntil: 0, aim: new THREE.Vector3(1, 0, 0),
  })),
  globs: Array.from({ length: MAX_GLOBS }, (): Glob => ({
    alive: false, pos: new THREE.Vector3(), axis: new THREE.Vector3(1, 0, 0), ttl: 0, dmg: 0,
  })),
  shurikens: Array.from({ length: MAX_SHURIKENS }, (): Shuriken => ({
    alive: false, pos: new THREE.Vector3(), axis: new THREE.Vector3(), ttl: 0, dmg: 0, spin: 0, kind: "shuriken",
    pierce: 1, evo: false,
  })),
  // sized to outrun the densest burst (1+floor(block/3)) across the ~3 spawn
  // ticks that can be in flight at once → spawns stay telegraphed
  pending: Array.from({ length: MAX_PENDING }, (): PendingSpawn => ({
    active: false, type: "goblin", dir: new THREE.Vector3(), at: 0,
  })),
  // separate from mob pending so a saturated telegraph pool cannot block
  // mid-run bosses or the finale (boss enemy-pool retry still applies on hatch)
  bossPending: Array.from({ length: BOSS_PENDING_SLOTS }, (): BossPending => ({
    active: false, dir: new THREE.Vector3(), at: 0, finale: false,
  })),
  dmgNums: Array.from({ length: MAX_DMG_NUMS }, (): DmgNum => ({
    alive: false, dir: new THREE.Vector3(), t0: 0, val: 0, crit: false,
  })),
  captureFx: Array.from({ length: MAX_CAPTURE_FX }, (): CaptureFx => ({ active: false, dir: new THREE.Vector3(), t0: 0 })),
  gems: Array.from({ length: MAX_GEMS }, (): Gem => ({ alive: false, dir: new THREE.Vector3(), xp: 0, t: 0 })),
  booms: Array.from({ length: MAX_BOOMS }, (): Boom => ({ alive: false, dir: new THREE.Vector3(), t0: 0 })),
  wake: Array.from({ length: MAX_WAKE }, (): Wake => ({ alive: false, dir: new THREE.Vector3(), life: 0, kind: "gold" })),
  parts: Array.from({ length: MAX_PARTS }, (): Part => ({
    alive: false, dir: new THREE.Vector3(), axis: new THREE.Vector3(), speed: 0, life: 0, color: new THREE.Color(HEX.white),
  })),
  katanas: Array.from({ length: MAX_KATANAS }, (): Katana => ({ on: false, pos: new THREE.Vector3(), phi: 0 })),

  // the player, in planet-local space
  pLocal: new THREE.Vector3(0, 1, 0),
  facingLocal: new THREE.Vector3(0, 0, -1),
  facingWorld: new THREE.Vector3(0, 0, -1),

  // timers (run.t clock)
  fireAt: 0,
  spawnAt: 0,
  knockAt: 0,
  novaAt: 0,
  wakeAt: 0,
  whaleWakeAt: 0,
  arcAt: 0,
  scanAt: 0,
  capyShieldAt: 0,
  syncAt: 0,
  siteRespawnAt: 0,

  // bosses
  bossAtBlock: 0,
  bossCount: 0,
  finalWanted: false, // finale requested — spawn may be retried (see lib/finale.ts)
  finalSpawned: false,
  finalIdx: -1,

  // capture sites
  siteIds: [] as string[],
  captured: new Set<string>(),
  // big world: sites are held, not touched — progress 0..1 per offered site
  zoneProgress: new Map<string, number>(),
  zoneId: null as string | null, // the site the ninja is standing in
  zoneWaveAt: 0,
  dashFxAt: -10, // last run.dashAt the sim already burst sparks for

  // character signature FX timestamps (run.t clock)
  slashFxAt: -10,
  slashDir: new THREE.Vector3(1, 0, 0),
  slashFull: false, // Validator Sweep: the blade travels the whole circle
  scanFxAt: -10,
  arcFlash: 0,
  arcPoints: [] as THREE.Vector3[],
  arcDirty: false,

  // frame pacing (real seconds)
  acc: 0, // unsimulated time carried to the next frame
  hitstop: 0, // remaining capture hitstop

  started: false,
};

/** Clear every pool and timer for a fresh run. */
export function resetWorld() {
  for (const e of world.enemies) e.alive = false;
  for (const s of world.shurikens) s.alive = false;
  for (const g of world.gems) g.alive = false;
  for (const p of world.pending) p.active = false;
  for (const b of world.bossPending) b.active = false;
  for (const d of world.dmgNums) d.alive = false;
  for (const c of world.captureFx) c.active = false;
  for (const b of world.booms) b.alive = false;
  for (const w of world.wake) w.alive = false;
  for (const p of world.parts) p.alive = false;
  for (const k of world.katanas) k.on = false;
  world.fireAt = 0;
  world.spawnAt = 0;
  world.knockAt = 0;
  world.novaAt = 0;
  world.wakeAt = 0;
  world.whaleWakeAt = 0;
  world.arcAt = 0;
  world.scanAt = 0;
  world.capyShieldAt = 0;
  world.syncAt = 0;
  world.siteRespawnAt = 0;
  world.bossAtBlock = 0;
  world.bossCount = 0;
  world.finalWanted = false;
  world.finalSpawned = false;
  world.finalIdx = -1;
  world.siteIds = [];
  world.captured.clear();
  for (const g of world.globs) g.alive = false;
  world.zoneProgress.clear();
  world.zoneId = null;
  world.zoneWaveAt = 0;
  world.dashFxAt = -10;
  world.slashFxAt = -10;
  world.slashFull = false;
  world.scanFxAt = -10;
  world.arcFlash = 0;
  world.arcDirty = false;
  world.acc = 0;
  world.hitstop = 0;
}
