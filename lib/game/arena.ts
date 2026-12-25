import * as THREE from "three";
import type { EnemyTypeId } from "@/lib/gameStore";
import { INITIAL_ACTIVE_SITES, SITE_RESPAWN_SECONDS } from "@/lib/scoreFormula";

/**
 * The spherical arena's shared vocabulary: sizes, pool capacities, entity
 * shapes and the great-circle math every system uses. Every entity is a unit
 * direction in planet-local space; "moving" means rotating that direction.
 */

import { R, arc } from "@/lib/game/scale";
export { R };
export const UP = new THREE.Vector3(0, 1, 0);

/** Fixed simulation step. The renderer runs at display rate; the sim always
 *  advances in these slices so behavior is identical at 30, 60 or 144 Hz. */
export const STEP = 1 / 120;
/** Most sim steps one frame may run (0.05s) — a hitch slows the run down
 *  rather than teleporting the horde. */
export const MAX_STEPS = 6;

// pools
export const MAX_ENEMIES = 56;
export const MAX_SHURIKENS = 40;
export const MAX_GEMS = 90;
export const MAX_KATANAS = 4;
export const MAX_WAKE = 16;
export const MAX_PARTS = 96;
export const MAX_PENDING = 40;
export const MAX_DMG_NUMS = 10;
export const MAX_CAPTURE_FX = 3;
export const MAX_BOOMS = 6;
export const MAX_GLOBS = 24;

export const CONTACT_BASE = arc(0.055); // player's angular "radius"
export const SHURIKEN_SPEED = arc(1.7); // rad/s
export const SHURIKEN_TTL = 1.1;
export const GEM_PICKUP = arc(0.055);
export const CAPTURE_ANGLE = arc(0.12); // must actually step onto the pad (arc ≈ 0.29 wu)
export const ACTIVE_SITES = INITIAL_ACTIVE_SITES;
export const SITE_RESPAWN = SITE_RESPAWN_SECONDS;

// The enemy pool is partitioned into fixed per-type slot ranges so each mob
// type can render as one instanced batch.
export const TYPE_RANGES: Record<EnemyTypeId, [number, number]> = {
  goblin: [0, 26],
  gremlin: [26, 42],
  rug: [42, 52],
  boss: [52, 56],
};
export function typeForSlot(i: number): EnemyTypeId {
  if (i < 26) return "goblin";
  if (i < 42) return "gremlin";
  if (i < 52) return "rug";
  return "boss";
}

export type Enemy = {
  alive: boolean;
  type: EnemyTypeId;
  dir: THREE.Vector3;
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  dmg: number;
  xp: number;
  gemSplit: number;
  t: number;
  biteAt: number; // next time this enemy may bite (discrete attacks, not dps)
  recoilUntil: number; // after a bite it backs off briefly
  hitFlashUntil: number; // white flash when struck by a discrete hit
  bossKind: "whale" | "nemesis";
  markedUntil: number; // THEO scan mark: +50% damage taken, +50% xp
  lungeAt: number; // bosses/rugs: next telegraphed charge
  windupUntil: number; // bosses/rugs: rearing back before the charge
  aim: THREE.Vector3; // big-world rug charge: the fixed great-circle axis it charges along
};
/** Big-world spitter projectile: a slow glob along a fixed great circle. */
export type Glob = { alive: boolean; pos: THREE.Vector3; axis: THREE.Vector3; ttl: number; dmg: number };
export type Shuriken = {
  alive: boolean;
  pos: THREE.Vector3;
  axis: THREE.Vector3;
  ttl: number;
  dmg: number;
  spin: number;
  kind: string;
  pierce: number;
  hit: Set<Enemy>;
  evo: boolean;
};
export type PendingSpawn = { active: boolean; type: EnemyTypeId; dir: THREE.Vector3; at: number };
/** Mid-run / finale boss telegraph — same ring language as mob pending, own pool. */
export type BossPending = { active: boolean; dir: THREE.Vector3; at: number; finale: boolean };
export type DmgNum = { alive: boolean; dir: THREE.Vector3; t0: number; val: number; crit: boolean };
export type CaptureFx = { active: boolean; dir: THREE.Vector3; t0: number };
export type Gem = { alive: boolean; dir: THREE.Vector3; xp: number; t: number };
export type Wake = { alive: boolean; dir: THREE.Vector3; life: number; kind: "gold" | "cyan" };
export type Boom = { alive: boolean; dir: THREE.Vector3; t0: number };
export type Part = {
  alive: boolean;
  dir: THREE.Vector3;
  axis: THREE.Vector3;
  speed: number;
  life: number;
  color: THREE.Color;
};
export type Katana = { on: boolean; pos: THREE.Vector3; phi: number };

const _q = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _r = new THREE.Vector3();

/** Angle between two UNIT vectors (skips angleTo's length normalization). */
export function ang(a: THREE.Vector3, b: THREE.Vector3) {
  const d = a.x * b.x + a.y * b.y + a.z * b.z;
  return Math.acos(d > 1 ? 1 : d < -1 ? -1 : d);
}

/** Unit tangent at `from` pointing along the great circle toward `to`. */
export function tangentToward(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Vector3) {
  out.copy(to).addScaledVector(from, -from.dot(to));
  const len = out.length();
  if (len < 1e-6) return null;
  return out.multiplyScalar(1 / len);
}

/** Rotate `dir` toward `target` by at most `maxAngle` (negative = away). */
export function rotateToward(dir: THREE.Vector3, target: THREE.Vector3, maxAngle: number) {
  const full = ang(dir, target);
  if (full < 1e-5) return;
  _axis.crossVectors(dir, target);
  if (_axis.lengthSq() < 1e-10) return;
  _axis.normalize();
  dir.applyQuaternion(_q.setFromAxisAngle(_axis, Math.min(maxAngle, full))).normalize();
}

/** A random direction `minAng..maxAng` radians from `center`, written to `out`. */
export function randomDirNear(center: THREE.Vector3, minAng: number, maxAng: number, out: THREE.Vector3) {
  _r.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
  _axis.crossVectors(center, _r);
  if (_axis.lengthSq() < 1e-6) _axis.set(1, 0, 0);
  _axis.normalize();
  const a = minAng + Math.random() * (maxAng - minAng);
  out.copy(center).applyQuaternion(_q.setFromAxisAngle(_axis, a));
  // random swing around the center so spawns surround the player
  out.applyQuaternion(_q.setFromAxisAngle(center, Math.random() * Math.PI * 2));
  return out.normalize();
}
