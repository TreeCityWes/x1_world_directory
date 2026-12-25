import * as THREE from "three";
import { HEX } from "@/lib/theme";
import { regions } from "@/lib/regions";
import {
  finaleDmgMult,
  finaleHpMult,
  finalePower,
  finaleSpeedMult,
  shouldRequestFinale,
} from "@/lib/finale";
import { DEX_GATE_DMG_BASE, DEX_GATE_DMG_SPREAD, siteKindDim } from "@/lib/siteCapture";
import { BOSS_SPAWN_TELEGRAPH, MOB_SPAWN_TELEGRAPH } from "@/lib/bossTelegraph";
import { sfx, duckMusic } from "@/lib/sound";
import { moveState } from "@/lib/gameState";
import {
  charDef,
  DIFFICULTIES,
  ENEMY_TYPES,
  armorMult,
  critChance,
  currentSpeedMult,
  effectiveRunSeconds,
  fireCooldown,
  haloAngle,
  lifestealPct,
  magnetAngle,
  regenRate,
  rollChoices,
  run,
  shurikenDamage,
  useGame,
  xpMult,
  type EnemyTypeId,
} from "@/lib/gameStore";
import {
  ACTIVE_SITES,
  CAPTURE_ANGLE,
  CONTACT_BASE,
  GEM_PICKUP,
  MAX_ENEMIES,
  MAX_KATANAS,
  R,
  SHURIKEN_SPEED,
  SHURIKEN_TTL,
  SITE_RESPAWN,
  TYPE_RANGES,
  UP,
  ang,
  randomDirNear,
  rotateToward,
  tangentToward,
  type Enemy,
} from "@/lib/game/arena";
import { resetWorld, world } from "@/lib/game/world";
import {
  BIG,
  CHARGE_SPEED,
  CHARGE_TIME,
  GLOB_SPEED,
  K,
  SITE_GOAL,
  ZONE_RADIUS,
  arc,
} from "@/lib/game/scale";
import { clearSiteDirs, setSiteDir, siteDir } from "@/lib/game/sitePos";

/**
 * X1 Ninja Survivors — the simulation. Pure game logic over the `world`
 * pools: no meshes, no React. GameLayer calls `beginWorld` when a run
 * starts, `orient` once per rendered frame, then `step(STEP)` as many times
 * as the fixed-timestep accumulator allows.
 *
 * The ninja never moves (he's at the world-space pole); "chasing" means
 * rotating an enemy's direction toward whichever local point is under him.
 */

const _q = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _t = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _site = new THREE.Vector3();
const REGION_BY_ID = new Map(regions.map((r) => [r.id, r]));
const ENEMY_IDS = Object.keys(ENEMY_TYPES) as EnemyTypeId[];
const _weights = ENEMY_IDS.map(() => 0);
const _arcHit: Enemy[] = [];

// ---------------------------------------------------------------- helpers

function spawnBurst(at: THREE.Vector3, color: string, n: number) {
  for (const p of world.parts) {
    if (n <= 0) return;
    if (p.alive) continue;
    n--;
    p.alive = true;
    p.dir.copy(at);
    _v2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    p.axis.crossVectors(at, _v2).normalize();
    p.speed = arc(0.7 + Math.random() * 0.9);
    p.life = 0.45;
    p.color.set(color);
  }
}

function spawnEnemy(type: EnemyTypeId, dir: THREE.Vector3) {
  const [lo, hi] = TYPE_RANGES[type];
  let e: Enemy | undefined;
  for (let i = lo; i < hi; i++) {
    if (!world.enemies[i].alive) {
      e = world.enemies[i];
      break;
    }
  }
  if (!e) return;
  // This slot now represents a new enemy, eligible for any surviving shot.
  for (const shot of world.shurikens) shot.hit.delete(e);
  const T = ENEMY_TYPES[type];
  const scale = 1 + run.block * 0.1;
  e.alive = true;
  e.type = type;
  e.dir.copy(dir);
  e.maxHp = e.hp = T.hp * scale;
  e.speed = arc(T.speed) * Math.min(1.6, 1 + run.block * 0.02);
  e.radius = T.radius;
  e.dmg = T.dmg;
  e.xp = T.xp;
  e.gemSplit = T.gemSplit;
  e.t = Math.random() * 10;
  e.biteAt = 0;
  e.recoilUntil = 0;
  e.hitFlashUntil = 0;
  e.markedUntil = 0; // pool slot reuse must not inherit THEO's scan mark
  e.lungeAt =
    type === "boss"
      ? run.t + 4
      : type === "rug"
        ? run.t + 2.5 + Math.random() * 2 // rugs pull on a staggered clock
        : BIG && type === "gremlin"
          ? run.t + 1.2 + Math.random() * 1.5 // big world: gremlins spit
          : Number.POSITIVE_INFINITY;
  e.windupUntil = 0;
  // boss ladder: THE WHALE first, then your dark mirror — alternating after
  if (type === "boss") e.bossKind = world.bossCount++ % 2 === 0 ? "whale" : "nemesis";
  return e;
}

/** A discrete hit (projectile, slash, arc, blast): crit roll, flash, recoil
 *  and — for crits and boss hits — a floating number. */
function dealDamage(e: Enemy, base: number, alwaysCrit = false) {
  if (e.markedUntil > run.t) base *= 1.5; // THEO scan mark
  const crit = alwaysCrit || Math.random() < critChance();
  const dmg = base * (crit ? 2 : 1);
  const applied = Math.max(0, Math.min(e.hp, dmg));
  e.hp -= dmg;
  e.hitFlashUntil = run.t + (e.type === "boss" ? 0.14 : 0.09);
  if (e.type !== "boss") e.recoilUntil = Math.max(e.recoilUntil, run.t + 0.1);
  tally(applied);
  if ((crit || e.type === "boss") && applied > 0) {
    const d = world.dmgNums.find((x) => !x.alive);
    if (d) {
      d.alive = true;
      d.dir.copy(e.dir);
      d.t0 = run.t;
      d.val = Math.round(dmg);
      d.crit = crit;
    }
  }
}

/** Damage over time (halo, katanas, golden wake): the quiet path. No flash,
 *  recoil or numbers — those fired every frame and made touched enemies
 *  strobe and stall. Crits apply as their expected value so DPS is unchanged. */
function burn(e: Enemy, base: number) {
  if (e.markedUntil > run.t) base *= 1.5;
  const dmg = base * (1 + critChance());
  const applied = Math.max(0, Math.min(e.hp, dmg));
  e.hp -= dmg;
  tally(applied);
}

// score + lifesteal only count damage that actually landed (no overkill)
function tally(applied: number) {
  run.damage += applied;
  const steal = lifestealPct();
  if (steal > 0 && applied > 0 && run.hp > 0) run.hp = Math.min(run.maxHp, run.hp + applied * steal);
}

// Jack Levin: the X coin detonates — area damage around the blast point
function explodeXCoin(at: THREE.Vector3, dmg: number) {
  sfx.kill();
  const b = world.booms.find((x) => !x.alive) ?? world.booms[0];
  b.alive = true;
  b.dir.copy(at);
  b.t0 = run.t;
  for (const e of world.enemies) {
    if (e.alive && ang(at, e.dir) < arc(0.26)) dealDamage(e, dmg);
  }
}

function dropGems(at: THREE.Vector3, xp: number, split: number) {
  const per = Math.max(1, Math.round(xp / split));
  let n = split;
  for (const g of world.gems) {
    if (n <= 0) return;
    if (g.alive) continue;
    n--;
    g.alive = true;
    if (split > 1) randomDirNear(at, arc(0.01), arc(0.06), g.dir);
    else g.dir.copy(at);
    g.xp = per;
    g.t = 0;
  }
}

function pickSites(count: number, exclude: string[]) {
  // never spawn a powerup under the ninja's feet (free instant capture)
  const pool = regions.filter(
    (r) =>
      !exclude.includes(r.id) &&
      !world.captured.has(r.id) &&
      ang(_v.set(...r.dir), world.pLocal) > CAPTURE_ANGLE + arc(0.2),
  );
  const out: string[] = [];
  const rng = run.rng ?? Math.random;
  if (BIG) {
    // big world: a region's fixed spot could be a minute's walk away, so drop
    // each new site 3–6.5 wu from the ninja, kept 2.5 wu clear of the others
    const taken = exclude.map((id) => REGION_BY_ID.get(id)).filter((r) => r !== undefined).map((r) => new THREE.Vector3(...siteDir(r)));
    while (out.length < count && pool.length > 0) {
      const r = pool.splice(Math.floor(rng() * pool.length), 1)[0];
      for (let tries = 0; tries < 12; tries++) {
        randomDirNear(world.pLocal, 3 / R, 6.5 / R, _v);
        if (taken.every((t) => ang(t, _v) * R >= 2.5)) break;
      }
      taken.push(_v.clone());
      setSiteDir(r.id, [_v.x, _v.y, _v.z]);
      out.push(r.id);
    }
    return out;
  }
  while (out.length < count && pool.length > 0) {
    const i = Math.floor(rng() * pool.length);
    out.push(pool[i].id);
    pool.splice(i, 1);
  }
  return out;
}

function clearNear() {
  for (const e of world.enemies) {
    if (e.alive && e.type !== "boss" && ang(e.dir, world.pLocal) < arc(0.55)) e.hp = 0;
  }
}

function applySitePower(id: string) {
  const region = REGION_BY_ID.get(id);
  if (!region) return;
  const rng = run.rng ?? Math.random;
  const count = (run.kindCaptures[region.kind] ?? 0) + 1;
  run.kindCaptures[region.kind] = count;
  // same-kind DR: 0.72^(n-1); dexGate dmg: 8–10.5% × dim
  const dim = siteKindDim(count);
  switch (region.kind) {
    case "validatorTower":
      run.perm.speed++;
      run.permAdd.speed += (0.045 + rng() * 0.015) * dim;
      break;
    case "chartBeacon":
      run.perm.rate++;
      run.permAdd.rate += (0.04 + rng() * 0.02) * dim;
      break;
    case "dexGate":
      run.perm.dmg++;
      run.permAdd.dmg += (DEX_GATE_DMG_BASE + rng() * DEX_GATE_DMG_SPREAD) * dim;
      break;
    case "explorerFort":
      run.maxHp += 15;
      run.hp = Math.min(run.maxHp, run.hp + 15);
      // never SHORTEN an active shield (CAPY's cycle shares this slot)
      run.fx.shield = Math.max(run.fx.shield, run.t + 8);
      break;
    case "socialBeacon":
      run.hp = Math.min(run.maxHp, run.hp + 35);
      break;
    case "gameArcade":
      run.perm.xp++;
      run.permAdd.xp += (0.09 + rng() * 0.03) * dim;
      break;
    case "oracleShrine":
      run.perm.magnet++;
      run.permAdd.magnet += (0.06 + rng() * 0.04) * dim;
      for (const g of world.gems) if (g.alive) g.t = -1; // flag: full magnet
      break;
    case "bridgePortal":
      clearNear();
      break;
  }
  // weekly mutator: every site capture also clears the screen like a bridge portal
  if (run.mutator.bridgeSurge && region.kind !== "bridgePortal") clearNear();
}

function weightedType(): EnemyTypeId {
  let total = 0;
  for (let i = 0; i < ENEMY_IDS.length; i++) {
    _weights[i] = Math.max(0, ENEMY_TYPES[ENEMY_IDS[i]].weight(run.block));
    total += _weights[i];
  }
  let r = Math.random() * total;
  for (let i = 0; i < ENEMY_IDS.length; i++) {
    if (_weights[i] <= 0) continue;
    r -= _weights[i];
    if (r <= 0) return ENEMY_IDS[i];
  }
  return "goblin";
}

function fireShurikens(count: number, aim: THREE.Vector3, spreadStep: number, kind: string, evo: boolean) {
  let i = 0;
  for (const s of world.shurikens) {
    if (i >= count) return;
    if (s.alive) continue;
    const spread = spreadStep === 0 ? 0 : evo ? i * spreadStep : (i - (count - 1) / 2) * spreadStep;
    _v2.copy(aim).applyQuaternion(_q.setFromAxisAngle(world.pLocal, spread));
    s.alive = true;
    s.pos.copy(world.pLocal);
    s.axis.crossVectors(world.pLocal, _v2).normalize();
    // pool slots are reused — ALWAYS restamp kind/pierce/ttl
    s.kind = kind;
    s.pierce = charDef().weapon.pierce ?? 1;
    s.hit.clear();
    s.ttl = kind === "xcoin" ? 0.85 : SHURIKEN_TTL;
    s.dmg = shurikenDamage();
    s.spin = 0;
    s.evo = evo;
    i++;
  }
}

/** Claim a site: its power, the FX, the win check, and a replacement timer.
 *  Returns false when the capture ended the run. */
function captureSite(id: string, at: THREE.Vector3) {
  const store = useGame.getState();
  applySitePower(id);
  sfx.capture();
  const cfx = world.captureFx.find((x) => !x.active) ?? world.captureFx[0];
  cfx.active = true;
  cfx.dir.copy(at);
  cfx.t0 = run.t;
  world.hitstop = BIG ? 0.14 : 0.09; // a short real-time freeze sells the claim
  spawnBurst(at, HEX.siteLabel, BIG ? 30 : 10);
  if (BIG) {
    spawnBurst(at, HEX.coin, 18);
    kick(0.55, 0, 0);
  }
  world.captured.add(id);
  useGame.setState((s) => ({ capturedIds: [...s.capturedIds, id] }));
  run.captured = world.captured.size;
  store.syncHud();
  store.unlockMilestone("capture");
  if (run.practice) {
    store.setTutorialPhase("done");
    world.siteIds = [];
    store.setActiveSites([]);
    useGame.setState({ practicePhase: "done", mode: "paused" });
    store.syncHud();
    return false;
  }
  if (store.tutorialPhase === "move") store.setTutorialPhase("levelup");
  // request the FINAL BOSS near the end; spawn retries above so it can
  // NEVER be skipped, and victory is gated on it having spawned
  const target = SITE_GOAL;
  if (shouldRequestFinale({ remaining: target - world.captured.size, level: run.level, totalSites: target })) {
    world.finalWanted = true;
  }
  if (world.captured.size >= target && world.finalSpawned && !run.finalBossAlive) {
    store.setActiveSites([]);
    store.win();
    return false;
  }
  world.siteIds = world.siteIds.filter((x) => x !== id);
  world.siteRespawnAt = run.t + SITE_RESPAWN;
  store.setActiveSites(world.siteIds);
  return true;
}

// ---------------------------------------------------------------- big world

/** Camera kick for the big-world chase cam (Rig.tsx reads it). */
function kick(amp: number, x: number, z: number) {
  run.kickAt = run.t;
  run.kickAmp = amp;
  run.kickX = x;
  run.kickZ = z;
}

/** Telegraph `n` mobs in a ring around `center` (zone waves). */
function queueWave(center: THREE.Vector3, n: number) {
  if (run.practice) return;
  for (const slot of world.pending) {
    if (n <= 0) break;
    if (slot.active) continue;
    n--;
    slot.active = true;
    slot.type = weightedType();
    randomDirNear(center, 2.2 / R, 3.4 / R, slot.dir);
    slot.at = run.t + MOB_SPAWN_TELEGRAPH;
  }
}

/** Collect a beacon as soon as the player enters its visible ground ring. */
function stepZones(p: THREE.Vector3) {
  for (const id of [...world.siteIds]) {
    const region = REGION_BY_ID.get(id);
    if (!region) continue;
    _site.set(...siteDir(region));
    if (ang(_site, p) * R >= ZONE_RADIUS) continue;
    queueWave(_site, Math.min(4 + Math.floor(run.block / 2), 9));
    if (!captureSite(id, _site)) return false;
  }
  return true;
}

/** Big-world gremlin: hangs back at ~2–2.7 wu and lobs a slow glob. */
function spitterStep(e: Enemy, p: THREE.Vector3, toPlayer: number, slow: number, dt: number) {
  const dist = toPlayer * R;
  if (dist < 1.9) rotateToward(e.dir, p, -e.speed * slow * dt);
  else if (dist > 2.7) rotateToward(e.dir, p, e.speed * slow * dt);
  if (run.t >= e.lungeAt - 0.45 && e.windupUntil < run.t) e.windupUntil = e.lungeAt; // rear back
  if (run.t < e.lungeAt) return;
  e.lungeAt = run.t + 2.4 + Math.random() * 1.2;
  if (dist > 4.5) return; // off screen — don't snipe from the fog
  const g = world.globs.find((x) => !x.alive);
  if (!g) return;
  _axis.crossVectors(e.dir, p);
  if (_axis.lengthSq() < 1e-10) return;
  g.alive = true;
  g.pos.copy(e.dir);
  g.axis.copy(_axis).normalize();
  g.ttl = 2.6;
  g.dmg = e.dmg * 1.4;
}

/** Big-world rug: rears up, then charges in a STRAIGHT line at where you
 *  were — readable, and dodgeable with a sidestep or a dash. */
function chargerStep(e: Enemy, p: THREE.Vector3, toPlayer: number, slow: number, dt: number) {
  if (run.t >= e.lungeAt && toPlayer * R < 4.2) {
    e.windupUntil = run.t + 0.7;
    e.lungeAt = run.t + 4.5 + Math.random() * 2;
    _axis.crossVectors(e.dir, p);
    if (_axis.lengthSq() > 1e-10) e.aim.copy(_axis).normalize();
  }
  if (run.t < e.windupUntil) return; // planted, rearing
  if (run.t < e.windupUntil + CHARGE_TIME) {
    e.dir.applyQuaternion(_q.setFromAxisAngle(e.aim, (CHARGE_SPEED / R) * slow * dt)).normalize();
    return;
  }
  if (run.t < e.recoilUntil) rotateToward(e.dir, p, -e.speed * 0.7 * dt);
  else rotateToward(e.dir, p, e.speed * slow * dt);
}

function stepGlobs(p: THREE.Vector3, shielded: boolean, dt: number) {
  for (const g of world.globs) {
    if (!g.alive) continue;
    g.ttl -= dt;
    if (g.ttl <= 0) {
      g.alive = false;
      continue;
    }
    g.pos.applyQuaternion(_q.setFromAxisAngle(g.axis, (GLOB_SPEED / R) * dt)).normalize();
    if (ang(g.pos, p) * R > 0.17) continue;
    g.alive = false;
    spawnBurst(g.pos, ENEMY_TYPES.gremlin.color, 4);
    if (shielded || run.t < run.iframesUntil || run.t - run.lastHitAt < 0.4) continue;
    run.hp -= g.dmg * armorMult();
    run.lastHitAt = run.t;
    run.killedBy = "gremlin";
    sfx.bite();
  }
}

// ---------------------------------------------------------------- lifecycle

/** A run just started: wipe the pools and pick the first capture targets. */
export function beginWorld() {
  resetWorld();
  clearSiteDirs();
  world.started = true;
  world.runId = run.id;
  world.practiceMoved = 0;
  world.practicePhaseAt = 0;
  world.practiceLast.set(0, 0, 0);
  world.siteIds = run.practice ? [] : pickSites(ACTIVE_SITES, []);
  useGame.getState().setActiveSites(world.siteIds);
}

/** The run ended (or the player left): clear entities so nothing lingers. */
export function endWorld() {
  world.started = false;
  for (const e of world.enemies) e.alive = false;
  for (const s of world.shurikens) s.alive = false;
  for (const g of world.gems) g.alive = false;
  for (const p of world.parts) p.alive = false;
  for (const k of world.katanas) k.on = false;
  // arrows/banners/halos key off siteIds + captured — clear before the last sync
  world.siteIds = [];
  world.captured.clear();
}

/** Once per rendered frame: where the ninja stands and faces, planet-local. */
export function orient(planetQuat: THREE.Quaternion) {
  _qInv.copy(planetQuat).invert();
  world.pLocal.copy(UP).applyQuaternion(_qInv).normalize();
  if (moveState.speed > 0.1) world.facingWorld.set(moveState.vx, 0, moveState.vz).normalize();
  const f = world.facingLocal.copy(world.facingWorld).applyQuaternion(_qInv);
  f.addScaledVector(world.pLocal, -world.pLocal.dot(f));
  if (f.lengthSq() > 1e-8) f.normalize();
}

// ---------------------------------------------------------------- step

function stepPractice(dt: number) {
  const phase = useGame.getState().practicePhase;
  const p = world.pLocal;
  if (phase === "move") {
    if (world.practiceLast.lengthSq() > 0 && moveState.inputActive) {
      world.practiceMoved += Math.min(ang(p, world.practiceLast) * R, 9 * dt);
    }
    world.practiceLast.copy(p);
    if (world.practiceMoved >= 2) {
      world.practicePhaseAt = run.t;
      useGame.setState({ practicePhase: "attack" });
      const slot = world.pending[0];
      slot.active = true;
      slot.type = "goblin";
      slot.dir.copy(p).multiplyScalar(Math.cos(arc(0.3))).addScaledVector(world.facingLocal, Math.sin(arc(0.3))).normalize();
      slot.at = run.t + 1.5;
      sfx.telegraph();
    }
  } else if (phase === "attack" && run.kills > 0 && run.t - world.practicePhaseAt >= 3) {
    world.practicePhaseAt = run.t;
    useGame.setState({ practicePhase: "pickup" });
  } else if (phase === "pickup" && run.xp > 0 && run.t - world.practicePhaseAt >= 3) {
    world.practiceDashAfter = run.t;
    useGame.setState({ practicePhase: "dash" });
  } else if (phase === "dash" && run.dashAt >= world.practiceDashAfter) {
    const id = regions[0].id;
    // One visible target just beyond the dash landing point.
    _site.copy(p).multiplyScalar(Math.cos(3.6 / R)).addScaledVector(world.facingLocal, Math.sin(3.6 / R)).normalize();
    setSiteDir(id, [_site.x, _site.y, _site.z]);
    world.siteIds = [id];
    useGame.getState().setActiveSites([id]);
    useGame.setState({ practicePhase: "capture" });
  }
}

/**
 * Advance the run by `dt` seconds. Returns false once the run is no longer
 * in play (level-up offered, died, won, time up) so the caller stops
 * stepping this frame. `planetQuat` converts knockback to world space.
 */
export function step(dt: number, planetQuat: THREE.Quaternion): boolean {
  const store = useGame.getState();
  if (store.mode !== "play") return false;

  run.t = run.practice ? run.t + dt : Math.min(run.t + dt, effectiveRunSeconds());
  // The bell ends the run before another attack/capture can grant a late win.
  if (!run.practice && run.t >= effectiveRunSeconds()) {
    store.timeUp();
    return false;
  }
  run.speedMult = currentSpeedMult();
  const D = DIFFICULTIES[run.difficulty];
  run.block = run.practice ? 0 : Math.floor(run.t / D.blockSeconds);
  if (run.practice) stepPractice(dt);
  const p = world.pLocal;
  const f = world.facingLocal;
  const facing = f.lengthSq() > 0.5;

  // ---- spawner: every mob is telegraphed by a ground ring first ----
  const interval = Math.max(0.25, (1.25 * Math.pow(0.9, run.block)) / D.enemyMult);
  if (!run.practice && run.t >= world.spawnAt) {
    world.spawnAt = run.t + interval;
    // never flood all telegraph slots in one tick — late-game bursts stay
    // warned instead of falling through to silent instant spawns
    let n = Math.min(1 + Math.floor(run.block / 3), 10);
    for (const slot of world.pending) {
      if (n <= 0) break;
      if (slot.active) continue;
      n--;
      slot.active = true;
      slot.type = weightedType();
      randomDirNear(p, arc(0.9), arc(1.8), slot.dir);
      slot.at = run.t + MOB_SPAWN_TELEGRAPH;
    }
  }
  // telegraphed spawns hatch — keep the ring until a pool slot frees; never
  // clear a telegraph with no payoff
  for (const slot of world.pending) {
    if (slot.active && run.t >= slot.at && spawnEnemy(slot.type, slot.dir)) slot.active = false;
  }
  // block boss every 5 blocks — claim the block only once a telegraph slot is
  // reserved; if none is free, retry next step
  if (run.block > 0 && run.block % 5 === 0 && world.bossAtBlock !== run.block) {
    const slot = world.bossPending.find((x) => !x.active);
    if (slot) {
      slot.active = true;
      slot.finale = false;
      randomDirNear(p, arc(0.9), arc(1.8), slot.dir);
      slot.at = run.t + BOSS_SPAWN_TELEGRAPH;
      world.bossAtBlock = run.block;
      sfx.telegraph();
    }
  }
  // THE FINAL NEMESIS must always appear — telegraph, then retry the hatch
  // until a boss slot frees. Victory is gated on world.finalSpawned.
  if (world.finalWanted && !world.finalSpawned && !world.bossPending.some((x) => x.active && x.finale)) {
    const slot = world.bossPending.find((x) => !x.active);
    if (slot) {
      slot.active = true;
      slot.finale = true;
      randomDirNear(p, arc(0.9), arc(1.8), slot.dir);
      slot.at = run.t + BOSS_SPAWN_TELEGRAPH;
      sfx.telegraph();
    }
  }
  for (const bp of world.bossPending) {
    if (!bp.active || run.t < bp.at) continue;
    const boss = spawnEnemy("boss", bp.dir);
    if (!boss) continue;
    bp.active = false;
    if (bp.finale) {
      boss.bossKind = "nemesis";
      // scale the finale to the player's POWER (lib/finale.ts), not a flat 2.5×
      const power = finalePower({
        level: run.level,
        permDmg: run.permAdd.dmg,
        damageUpgrades: run.upgrades.damage ?? 0,
        multishotUpgrades: run.upgrades.multishot ?? 0,
        firerateUpgrades: run.upgrades.firerate ?? 0,
        enemyMult: D.enemyMult,
      });
      boss.maxHp = boss.hp = Math.round(boss.maxHp * finaleHpMult(power));
      boss.dmg = Math.round(boss.dmg * finaleDmgMult(power));
      boss.speed *= finaleSpeedMult(power);
      world.finalIdx = world.enemies.indexOf(boss);
      world.finalSpawned = true;
      run.finalBossAlive = true;
      useGame.setState({ bossCard: "THE FINAL NEMESIS AWAKENS", bossCardAt: run.t });
    } else {
      useGame.setState({
        bossCard: boss.bossKind === "whale" ? "THE WHALE SURFACES" : "YOUR SHADOW ARRIVES",
        bossCardAt: run.t,
      });
    }
    sfx.boss();
  }

  // regeneration (Uptime) ticks continuously
  const regen = regenRate();
  if (regen > 0) run.hp = Math.min(run.maxHp, run.hp + regen * dt);

  // big-world dash: a burst of sparks where the dodge started
  if (run.dashAt > world.dashFxAt) {
    world.dashFxAt = run.dashAt;
    spawnBurst(p, HEX.cyan, 8);
    sfx.throw();
  }

  // ---- enemies: chase + contact bites ----
  const shielded = run.t < run.fx.shield;
  const halo = arc(haloAngle());
  const haloDps = 5 + 2 * (run.upgrades.halo ?? 0);
  const meltdown = !!run.upgrades.meltdown;
  for (const e of world.enemies) {
    if (!e.alive) continue;
    e.t += dt;
    const toPlayer = ang(e.dir, p);
    const lunge = e.type === "gremlin" ? 1 + 0.6 * Math.sin(e.t * 5) : 1;
    const inHalo = halo > 0 && toPlayer < halo + e.radius / R;
    const slow = inHalo && meltdown ? 0.45 : 1; // Core Meltdown: the halo is a tar pit
    // telegraphed charges: bosses rear back 0.8s then CHARGE; rugs do a quick
    // 0.35s rear-up then a short snap-forward — the pull
    let chargeMult = 1;
    if (e.type === "boss" || (e.type === "rug" && !BIG)) {
      const rug = e.type === "rug";
      if (run.t >= e.lungeAt) {
        e.windupUntil = run.t + (rug ? 0.35 : 0.8);
        e.lungeAt = run.t + (rug ? 4.5 : 6.5) + Math.random() * 2;
        if (!rug) spawnBurst(e.dir, HEX.crimson, 6);
      }
      if (run.t < e.windupUntil) chargeMult = rug ? 0.05 : 0.12;
      else if (run.t < e.windupUntil + (rug ? 0.45 : 1.1)) chargeMult = rug ? 3.2 : 2.5;
    }
    // after biting, an enemy backs off briefly instead of gluing to you
    if (BIG && e.type === "gremlin") spitterStep(e, p, toPlayer, slow, dt);
    else if (BIG && e.type === "rug") chargerStep(e, p, toPlayer, slow, dt);
    else if (run.t < e.recoilUntil) rotateToward(e.dir, p, -e.speed * 0.7 * dt);
    else rotateToward(e.dir, p, e.speed * lunge * slow * chargeMult * dt);
    if (inHalo) burn(e, haloDps * dt);
    if (e.hp <= 0) continue; // an enemy killed by the aura cannot bite back
    if (toPlayer < (CONTACT_BASE * R + e.radius) / R) {
      moveState.contactSlow = true;
      // discrete BITE with a cooldown, plus a global 0.4s i-frame after any
      // bite so a fresh wave can't dump a dozen bites in one frame
      if (!shielded && run.t >= run.iframesUntil && run.t >= e.biteAt && run.t - run.lastHitAt >= 0.4) {
        e.biteAt = run.t + 1.0;
        e.recoilUntil = run.t + 0.45;
        run.hp -= e.dmg * 0.8 * armorMult();
        run.lastHitAt = run.t;
        run.killedBy = e.type === "boss" ? "boss:" + e.bossKind : e.type;
        sfx.bite();
        // big world: a CHARGING rug hits like a truck — harder shove + camera kick
        const rammed = BIG && e.type === "rug" && run.t >= e.windupUntil && run.t < e.windupUntil + CHARGE_TIME + 0.1;
        // knockback: shove the ninja away from the enemy (world-space tangent)
        if (run.t >= world.knockAt || rammed) {
          world.knockAt = run.t + 0.3;
          const t = tangentToward(p, e.dir, _t);
          if (t) {
            _v.copy(t).multiplyScalar(-1).applyQuaternion(planetQuat);
            const shove = arc(rammed ? 1.1 : 0.35);
            moveState.pushVX += -_v.z * shove; // ω_x moves the ninja along -Z
            moveState.pushVZ += _v.x * shove; // ω_z moves the ninja along +X
            if (rammed) kick(1, _v.x, _v.z);
          }
        }
      }
    }
  }
  if (BIG) stepGlobs(p, shielded, dt);
  // A lethal hit must resolve before lifesteal, pickups or captures can heal
  // the player later in this same tick (or even award a posthumous victory).
  if (run.hp <= 0) {
    run.hp = 0;
    store.die();
    return false;
  }

  // separation (O(n²) — pools are small)
  for (let i = 0; i < MAX_ENEMIES; i++) {
    const a = world.enemies[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < MAX_ENEMIES; j++) {
      const b = world.enemies[j];
      if (!b.alive) continue;
      if (ang(a.dir, b.dir) < (a.radius + b.radius) / R) {
        _axis.crossVectors(b.dir, a.dir);
        if (_axis.lengthSq() > 1e-10) {
          _axis.normalize();
          a.dir.applyQuaternion(_q.setFromAxisAngle(_axis, arc(0.5) * dt));
          b.dir.applyQuaternion(_q.setFromAxisAngle(_axis, -arc(0.5) * dt));
        }
      }
    }
  }

  // ---- main weapon: auto-fire with frontal aim assist ----
  const weaponKind = charDef().weapon.kind;
  if (run.t >= world.fireAt) {
    world.fireAt = run.t + fireCooldown();
    const aim = facing ? _v.copy(f) : _v.set(1, 0, 0);
    let bestScore = -1;
    // ±53° on the move (multishot never launches behind the shoulder), wider
    // standing still; THEO's pulses lock on anywhere — that's his kit
    const coneMin = moveState.speed > 0.15 ? 0.6 : 0.2;
    for (const e of world.enemies) {
      if (!e.alive) continue;
      const a = ang(e.dir, p);
      if (a > arc(1.4)) continue;
      const t = tangentToward(p, e.dir, _v2);
      if (!t) continue;
      const facingDot = facing ? t.dot(f) : 1;
      if (facingDot < coneMin && weaponKind !== "pulse") continue;
      const score = facingDot * 2 - a * K;
      if (score > bestScore) {
        bestScore = score;
        aim.copy(t);
      }
    }
    sfx.throw();
    if (weaponKind === "slash") {
      // CAPY: Bad Block Slash — a wide cleave; multishot widens and extends it
      const ms = run.upgrades.multishot ?? 0;
      if (facing) {
        world.slashDir.copy(f);
      } else {
        // idle: cleave toward the nearest enemy instead of a stale heading
        let best = Infinity;
        for (const e of world.enemies) {
          if (!e.alive) continue;
          const a = ang(p, e.dir);
          if (a < best && tangentToward(p, e.dir, _v2)) {
            best = a;
            world.slashDir.copy(_v2);
          }
        }
      }
      world.slashFxAt = run.t;
      world.slashFull = false;
      for (const e of world.enemies) {
        if (!e.alive || ang(p, e.dir) > arc(0.32 * (1 + 0.3 * ms))) continue;
        const t2 = tangentToward(p, e.dir, _v2);
        if (t2 && t2.dot(world.slashDir) < -0.2 - 0.25 * ms) continue;
        dealDamage(e, shurikenDamage() * 2.2);
        e.recoilUntil = Math.max(e.recoilUntil, run.t + 0.25);
      }
    } else {
      fireShurikens(1 + (run.upgrades.multishot ?? 0), aim, 0.18, weaponKind, false);
    }
  }
  for (const s of world.shurikens) {
    if (!s.alive) continue;
    s.ttl -= dt;
    // ~1.4 rev/s: fast enough to feel thrown, slow enough that the star reads
    s.spin += dt * 9;
    if (s.ttl <= 0) {
      if (s.kind === "xcoin") explodeXCoin(s.pos, s.dmg);
      s.alive = false;
      continue;
    }
    const speed = s.kind === "xcoin" ? arc(1.15) : s.kind === "pulse" ? arc(2.2) : SHURIKEN_SPEED;
    s.pos.applyQuaternion(_q.setFromAxisAngle(s.axis, speed * dt)).normalize();
    for (const e of world.enemies) {
      if (!e.alive || e.hp <= 0 || s.hit.has(e)) continue;
      if (ang(s.pos, e.dir) >= (e.radius + 0.05) / R + arc(0.02)) continue;
      s.hit.add(e);
      if (s.kind === "xcoin") {
        explodeXCoin(s.pos, s.dmg);
        s.alive = false;
        break;
      }
      dealDamage(e, s.dmg);
      if (s.kind === "pulse") {
        e.recoilUntil = run.t + 0.7; // debugged: glitches backwards
        // AI chaining — the pulse forks to the nearest other enemy
        let chained: Enemy | null = null;
        let bestAng = arc(0.45);
        for (const c of world.enemies) {
          if (!c.alive || c === e) continue;
          const a = ang(c.dir, e.dir);
          if (a < bestAng) {
            bestAng = a;
            chained = c;
          }
        }
        if (chained) {
          dealDamage(chained, s.dmg * 0.5);
          chained.recoilUntil = run.t + 0.4;
        }
      }
      if (--s.pierce <= 0) {
        s.alive = false;
        break;
      }
    }
  }

  // ---- CAPY signature: Validator Shield cycles on a visible clock ----
  if (weaponKind === "slash" && run.t >= world.capyShieldAt) {
    world.capyShieldAt = run.t + 10;
    run.fx.shield = Math.max(run.fx.shield, run.t + 2.5);
  }

  // ---- THEO signature: FTS5 Scan — mark everything nearby ----
  if (weaponKind === "pulse" && run.t >= world.scanAt) {
    world.scanAt = run.t + 8;
    world.scanFxAt = run.t;
    let found = 0;
    for (const e of world.enemies) {
      if (!e.alive || ang(e.dir, p) > arc(1.2)) continue;
      e.markedUntil = run.t + 3;
      found++;
    }
    if (found > 0) sfx.capture();
  }

  // ---- Arc Node: lightning that chains through the herd ----
  const arcLv = run.upgrades.arcnode ?? 0;
  if (arcLv > 0 && run.t >= world.arcAt) {
    world.arcAt = run.t + 2.2;
    const chainReaction = !!run.upgrades.chainreaction;
    const maxTargets = chainReaction ? 99 : 1 + arcLv;
    const jumpRange = arc(chainReaction ? 0.5 : 0.4);
    _arcHit.length = 0;
    let from = p;
    for (let hop = 0; hop < maxTargets; hop++) {
      let best: Enemy | null = null;
      let bestAng = hop === 0 ? arc(0.85) : jumpRange;
      for (const e of world.enemies) {
        if (!e.alive || _arcHit.includes(e)) continue;
        const a = ang(from, e.dir);
        if (a < bestAng) {
          bestAng = a;
          best = e;
        }
      }
      if (!best) break;
      _arcHit.push(best);
      from = best.dir;
    }
    if (_arcHit.length > 0) {
      world.arcFlash = run.t + 0.2;
      world.arcDirty = true;
      world.arcPoints = [p.clone().multiplyScalar(R + 0.12), ..._arcHit.map((e) => e.dir.clone().multiplyScalar(R + 0.1))];
      for (const e of _arcHit) dealDamage(e, 16 + 7 * arcLv, chainReaction);
    }
  }

  // ---- Blade Storm evolution: periodic 360° nova in each hero's language ----
  if (run.upgrades.bladestorm && run.t >= world.novaAt) {
    world.novaAt = run.t + 3;
    if (weaponKind === "slash") {
      // CAPY — Validator Sweep
      world.slashFxAt = run.t;
      world.slashFull = true;
      for (const e of world.enemies) {
        if (!e.alive || ang(p, e.dir) > arc(0.42)) continue;
        dealDamage(e, shurikenDamage() * 2.2);
        e.recoilUntil = Math.max(e.recoilUntil, run.t + 0.35);
      }
    } else {
      _v2.set(1, 0, 0).addScaledVector(p, -p.dot(_v2)).normalize();
      fireShurikens(12, _t.copy(_v2), (Math.PI * 2) / 12, weaponKind, true);
    }
  }

  // ---- Golden Whirlwind evolution: the sprint itself wounds ----
  if (run.upgrades.whirlwind && moveState.speed > 0.7 && run.t >= world.wakeAt) {
    world.wakeAt = run.t + 0.16;
    const w = world.wake.find((x) => !x.alive);
    if (w) {
      w.alive = true;
      w.dir.copy(p);
      w.life = 1.1;
      w.kind = "gold";
    }
  }
  // ---- Whale boss: cyan ocean wake as it swims ----
  if (run.t >= world.whaleWakeAt) {
    const whale = world.enemies.find((e) => e.alive && e.type === "boss" && e.bossKind === "whale");
    if (whale) {
      world.whaleWakeAt = run.t + 0.13;
      const w = world.wake.find((x) => !x.alive);
      if (w) {
        w.alive = true;
        w.dir.copy(whale.dir);
        w.life = 0.95;
        w.kind = "cyan";
      }
    }
  }
  for (const w of world.wake) {
    if (!w.alive) continue;
    w.life -= dt;
    if (w.life <= 0) {
      w.alive = false;
      continue;
    }
    if (w.kind !== "gold") continue;
    for (const e of world.enemies) {
      if (e.alive && ang(w.dir, e.dir) < (e.radius + 0.08) / R + arc(0.02)) burn(e, 45 * dt);
    }
  }

  // ---- sparks ----
  for (const s of world.parts) {
    if (!s.alive) continue;
    s.life -= dt;
    if (s.life <= 0) {
      s.alive = false;
      continue;
    }
    s.speed *= Math.max(0.35, 1 - dt * 1.8); // drag so sparks settle instead of streaking
    s.dir.applyQuaternion(_q.setFromAxisAngle(s.axis, s.speed * dt)).normalize();
  }

  // ---- orbiting katanas (Crimson Tempest: 4 burning blades, 2× dps) ----
  const tempest = !!run.upgrades.tempest;
  const kCount = tempest ? 4 : (run.upgrades.katana ?? 0);
  const kdps = tempest ? 150 : 70;
  for (let i = 0; i < MAX_KATANAS; i++) {
    const k = world.katanas[i];
    k.on = i < kCount;
    if (!k.on) continue;
    k.phi = run.t * 2.4 + (i * Math.PI * 2) / Math.max(1, kCount);
    _v2.set(1, 0, 0).addScaledVector(p, -p.dot(_v2)).normalize();
    _v2.applyQuaternion(_q.setFromAxisAngle(p, k.phi));
    _axis.crossVectors(p, _v2).normalize();
    k.pos.copy(p).applyQuaternion(_q.setFromAxisAngle(_axis, arc(tempest ? 0.2 : 0.16)));
    for (const e of world.enemies) {
      if (e.alive && ang(k.pos, e.dir) < (e.radius + 0.06) / R + arc(0.02)) burn(e, kdps * dt);
    }
  }

  // ---- deaths ----
  for (const e of world.enemies) {
    if (!e.alive || e.hp > 0) continue;
    e.alive = false;
    run.kills++;
    sfx.kill();
    spawnBurst(e.dir, ENEMY_TYPES[e.type].color, e.type === "boss" ? 14 : 5);
    dropGems(e.dir, e.markedUntil > run.t ? Math.round(e.xp * 1.25) : e.xp, e.gemSplit);
    if (world.finalIdx >= 0 && world.enemies[world.finalIdx] === e) {
      world.finalIdx = -1;
      run.finalBossAlive = false;
      if (world.captured.size >= SITE_GOAL) {
        store.setActiveSites([]);
        store.win();
        return false;
      }
    }
  }

  // ---- gems: magnet + pickup + level-ups ----
  const magnet = arc(magnetAngle());
  for (const gm of world.gems) {
    if (!gm.alive) continue;
    if (run.practice && useGame.getState().practicePhase === "attack") continue;
    const a = ang(gm.dir, p);
    if (gm.t === -1 || a < magnet) rotateToward(gm.dir, p, arc(gm.t === -1 ? 4 : 2.2) * dt);
    if (a < GEM_PICKUP) {
      gm.alive = false;
      sfx.coin();
      const lucky = Math.random() < (charDef().luck - 1) * 0.45;
      run.xp += gm.xp * xpMult() * (lucky ? 2 : 1);
    }
  }
  if (run.xp >= run.xpNext) {
    run.xp -= run.xpNext;
    run.level++;
    run.xpNext = 8 + (run.level - 1) * 7;
    const choices = rollChoices();
    if (choices.length > 0) {
      sfx.levelup();
      store.offerLevelUp(choices);
    } else {
      // everything maxed — the level still pays out (heal + burst of glory)
      run.hp = Math.min(run.maxHp, run.hp + 30);
      spawnBurst(p, HEX.coin, 10);
      store.syncHud();
    }
  }

  // ---- capture sites ----
  // Touch the classic pad or enter the big world's visible beacon ring.
  if (BIG) {
    if (!stepZones(p)) return false;
  } else {
    for (let i = world.siteIds.length - 1; i >= 0; i--) {
      const id = world.siteIds[i];
      const region = REGION_BY_ID.get(id);
      if (!region) continue;
      _site.set(...siteDir(region));
      if (ang(_site, p) >= CAPTURE_ANGLE) continue;
      if (!captureSite(id, _site)) return false;
    }
  }
  if (!run.practice && world.siteIds.length < ACTIVE_SITES && run.t >= world.siteRespawnAt) {
    world.siteIds = [...world.siteIds, ...pickSites(1, world.siteIds)];
    world.siteRespawnAt = run.t + SITE_RESPAWN;
    store.setActiveSites(world.siteIds);
  }

  // ---- music duck: crowded screen or a boss on the field ----
  let active = 0;
  let bossAlive = false;
  for (const e of world.enemies) {
    if (!e.alive) continue;
    active++;
    if (e.type === "boss") bossAlive = true;
  }
  const density = active / MAX_ENEMIES;
  duckMusic(bossAlive ? 0.2 : density > 0.45 ? 0.45 : 1 - density * 0.5);
  run.bossAlive = bossAlive;

  // ---- end of run / HUD sync ----
  if (run.hp <= 0) {
    run.hp = 0;
    store.die();
    return false;
  }
  if (run.t >= world.syncAt || (run.t - run.lastHitAt < 0.1 && run.t >= world.syncAt - 0.2)) {
    world.syncAt = run.t + 0.25;
    store.syncHud();
  }
  return true;
}
