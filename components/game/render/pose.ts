import * as THREE from "three";
import { run } from "@/lib/gameStore";
import { R, UP, tangentToward, type Enemy } from "@/lib/game/arena";
import { world } from "@/lib/game/world";
import { BIG, CHARGE_TIME } from "@/lib/game/scale";

/**
 * Per-frame render glue shared by the arena's renderers. `renderers` is the
 * list of batch sync functions GameLayer calls after the sim steps, so every
 * batch draws the same sim state as the hand-placed meshes.
 */
export const renderers = new Set<() => void>();

const _t = new THREE.Vector3();
const _f = new THREE.Vector3();
const _x = new THREE.Vector3();
const _lane = new THREE.Vector3();
const _lq = new THREE.Quaternion();

/** Stand `o` on the surface at `dir`, `lift` above the ground. */
export function standOn(o: THREE.Object3D, dir: THREE.Vector3, lift: number) {
  o.position.copy(dir).multiplyScalar(R + lift);
  o.quaternion.setFromUnitVectors(UP, dir);
}

/** Yaw an object standing at `dir` so its +Z faces along the surface toward `target`. */
export function faceToward(o: THREE.Object3D, dir: THREE.Vector3, target: THREE.Vector3) {
  const t = tangentToward(dir, target, _t);
  if (!t) return;
  _f.set(0, 0, 1).applyQuaternion(o.quaternion);
  _f.addScaledVector(dir, -dir.dot(_f)).normalize();
  o.rotateY(Math.atan2(_x.crossVectors(_f, t).dot(dir), _f.dot(t)));
}

/** An enemy's full pose: hover, facing the ninja, and per-type body language. */
export function poseEnemy(o: THREE.Object3D, e: Enemy) {
  const whale = e.type === "boss" && e.bossKind === "whale";
  const hover = whale
    ? 0.12 + Math.sin(e.t * 1.6) * 0.03
    : e.type === "boss"
      ? 0.01 + Math.sin(e.t * 2.5) * 0.015
      : 0.11 + Math.sin(e.t * 4) * 0.03;
  standOn(o, e.dir, hover);
  // big-world charger: locked onto its LANE from the rear-up through the
  // charge, so the body points where it is about to go, not at you
  const charging = BIG && e.type === "rug" && e.windupUntil > 0 && run.t < e.windupUntil + CHARGE_TIME;
  if (charging && e.aim.lengthSq() > 0.5) {
    faceToward(o, e.dir, _lane.copy(e.dir).applyQuaternion(_lq.setFromAxisAngle(e.aim, 0.05)));
  } else {
    faceToward(o, e.dir, world.pLocal);
  }
  if (e.type === "boss") {
    if (whale) {
      o.rotateZ(Math.sin(e.t * 1.6) * 0.14); // vast swim roll
      o.rotateX(Math.sin(e.t * 1.1) * 0.1);
    } else {
      o.rotateX(Math.sin(e.t * 2) * 0.06); // slow menace
    }
  } else {
    o.rotateX(Math.sin(e.t * 6) * 0.14); // chatter
    // the rug PULL: rear up during the windup (the dodgeable tell), then
    // nose-down as it snaps forward
    if (e.type === "rug") {
      if (run.t < e.windupUntil) o.rotateX(-0.55);
      else if (run.t < e.windupUntil + (BIG ? CHARGE_TIME : 0.45)) o.rotateX(0.3);
    }
    // big-world spitter: rocks back before it lobs a glob
    if (e.type === "gremlin" && run.t < e.windupUntil) o.rotateX(-0.45);
  }
  // windup shake: boss coils before its charge, the rug quivers mid-rear
  const windup = run.t < e.windupUntil; // only bosses, rugs and big-world spitters wind up
  const wob = 1 + Math.sin(e.t * 9) * 0.04;
  const shake = windup ? 1 + Math.sin(run.t * 30) * 0.07 : 1;
  const recoil = e.type !== "boss" && e.recoilUntil > run.t ? 0.82 : 1;
  o.scale.set(shake * recoil, wob * (windup ? 1.1 : 1) * recoil, shake * recoil);
}
