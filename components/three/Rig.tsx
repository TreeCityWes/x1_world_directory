"use client";

import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import { moveState } from "@/lib/gameState";
import { run, useGame } from "@/lib/gameStore";
import { prefersReducedMotion } from "@/lib/motion";
import { LOW_GPU } from "@/lib/quality";
import { touchDrag, touchStick } from "@/lib/touchInput";
import { BIG, FOG_COLOR, FOG_COLOR_FINALE, K, R } from "@/lib/game/scale";

/**
 * Two cameras in one:
 * - EXPLORE: the classic marketing shot — whole globe framed, front view.
 * - PLAY: an N64-style chase cam (Mario Galaxy framing): close behind and
 *   above the ninja, looking PAST him so the surface ahead fills the frame.
 *   Lakitu rule: the camera follows forward/lateral running but NEVER flips
 *   when you walk toward it — no wild swings on "down".
 */
const EXPLORE_LOOK = new THREE.Vector3(0, 0.5 * K, 0);
// big world: the horizon is close, so haze the ground out before it curves away
// (always attached in big mode — toggling scene.fog on/off would need every
// material recompiled; explore just pushes it out of the way)
// tinted with the atmosphere's blue so the far ground fades INTO the horizon
// glow rather than into a black wall; it bleeds crimson while the finale boss lives
const BIG_FOG = new THREE.Fog(FOG_COLOR, 4, 14);
const FOG_SKY = new THREE.Color(FOG_COLOR);
const FOG_FINALE = new THREE.Color(FOG_COLOR_FINALE);
const _look = new THREE.Vector3();
const _shake = new THREE.Vector3();
const _kick = new THREE.Vector3();

const wrapPI = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export default function Rig() {
  const baseFov = useRef(50);
  const shakeDecay = useRef(0);
  const lastHit = useRef(0);
  const fogMix = useRef(0);
  const lastKick = useRef(-10);
  const kickDecay = useRef(0);
  const kickOff = useRef(new THREE.Vector3());
  useFrame((state, dt) => {
    const cam = state.camera as THREE.Camera;
    const aspect = state.size.width / Math.max(1, state.size.height);
    const perspective = cam instanceof THREE.PerspectiveCamera ? cam : null;
    const mode = useGame.getState().mode;
    const playing = mode !== "explore";

    if (BIG) {
      if (state.scene.fog !== BIG_FOG) state.scene.fog = BIG_FOG;
      BIG_FOG.near = playing ? 4 : 1e4;
      BIG_FOG.far = playing ? 14 : 2e4;
      const finale = playing && run.finalBossAlive ? 1 : 0;
      fogMix.current = THREE.MathUtils.damp(fogMix.current, finale, 1.5, dt);
      BIG_FOG.color.copy(FOG_SKY).lerp(FOG_FINALE, fogMix.current);
    }

    if (playing) {
      cam.position.sub(kickOff.current); // undo last frame's kick before the follow damps
      kickOff.current.set(0, 0, 0);
      // follow azimuth — only for DELIBERATE movement (keys held, not
      // knockback shoves) that is away-ish/lateral (≤ ~105°)
      const touchSteer = LOW_GPU && touchStick.active;
      if (moveState.inputActive && moveState.speed > 0.25) {
        const mAz = moveState.inputAz; // intent, not velocity — no mid-reversal sweep
        const delta = wrapPI(mAz - moveState.camAz);
        if (Math.abs(delta) < 1.85) {
          if (touchSteer) {
            // mobile stick: lock the chase cam to thumb intent — no lag/swoop
            moveState.camAz = mAz;
          } else {
            const follow = LOW_GPU ? 1.1 : 2.6;
            moveState.camAz += delta * (1 - Math.exp(-follow * dt));
          }
        }
      }
      // pointer parallax is desktop-only; on touch it tracks stray drags and
      // fights the virtual stick
      const ptrX = LOW_GPU || touchStick.active ? 0 : state.pointer.x;
      const ptrY = LOW_GPU || touchStick.active ? 0 : state.pointer.y;
      const az = moveState.camAz + ptrX * 0.05;
      // NEAR TOP-DOWN (Vampire Survivors legibility on a sphere): high above
      // the ninja, tilted slightly behind his facing. From up here the visible
      // cap covers ~55° ahead / ~80° behind — the whole action bubble.
      // BIG world: a 3/4 chase cam instead — low enough to see the horizon,
      // high enough that the horde around you stays readable
      const portrait = Math.max(1, 0.9 / aspect);
      const dh = BIG ? 3.6 * portrait : 1.7;
      const px = Math.sin(az) * dh;
      const pz = Math.cos(az) * dh;
      const py = BIG ? R + 3.3 * portrait - ptrY * 0.3 : 6.6 * portrait - ptrY * 0.3;
      // look almost at the ninja (slight ahead bias) so the view splits evenly
      // — running backwards you can see behind you too
      const ahead = BIG ? 1.3 : 0.25;
      _look.set(-Math.sin(az) * ahead, BIG ? R + 0.15 : 2.3, -Math.cos(az) * ahead);
      cam.position.x = THREE.MathUtils.damp(cam.position.x, px, 3.2, dt);
      cam.position.y = THREE.MathUtils.damp(cam.position.y, py, 3.2, dt);
      cam.position.z = THREE.MathUtils.damp(cam.position.z, pz, 3.2, dt);
      cam.lookAt(_look);

      // ---- camera juice ----
      // only while actually playing: a pause / level-up / results screen
      // freezes run.t, so the old "recently hit" test kept shaking forever
      if (mode === "play" && !prefersReducedMotion.current) {
        // damage shake + FOV punch: kicked once per bite, decays in real time
        if (run.lastHitAt !== lastHit.current) {
          // (a new run resets lastHitAt to -10 — that is not a hit)
          if (run.lastHitAt > lastHit.current) shakeDecay.current = 1;
          lastHit.current = run.lastHitAt;
        }
        if (shakeDecay.current > 0.01) {
          // smooth sum-of-sines wobble instead of per-frame white noise, so
          // the shake reads as a jolt rather than frame-rate jitter
          const t = state.clock.elapsedTime * 38;
          const intensity = shakeDecay.current * 0.018;
          _shake.set(Math.sin(t) * intensity, Math.sin(t * 1.31 + 1.7) * intensity, Math.sin(t * 0.87 + 4.1) * intensity);
          cam.position.add(_shake);
          shakeDecay.current *= Math.pow(0.02, dt);
        } else {
          shakeDecay.current = 0;
        }

        // big world: a camera KICK — the frame is shoved along the hit
        // (charger rams) or punched straight down (captures), then springs back
        if (run.kickAt !== lastKick.current) {
          if (run.kickAt > lastKick.current) {
            kickDecay.current = run.kickAmp;
            _kick.set(run.kickX, 0, run.kickZ);
            if (_kick.lengthSq() > 1e-6) _kick.normalize().multiplyScalar(0.55);
            _kick.y = -0.35;
            shakeDecay.current = Math.max(shakeDecay.current, run.kickAmp);
          }
          lastKick.current = run.kickAt;
        }
        if (kickDecay.current > 0.01) {
          // a tracked offset (removed again next frame) so the damped follow
          // can't integrate it into a drift; squared envelope = sharp snap
          kickOff.current.copy(_kick).multiplyScalar(kickDecay.current * kickDecay.current);
          cam.position.add(kickOff.current);
          kickDecay.current *= Math.pow(0.004, dt);
        } else {
          kickDecay.current = 0;
        }

        // final boss / threat presence: subtle FOV widen + camera dip
        const threat = run.finalBossAlive ? 1 : run.bossAlive ? 0.5 : 0;
        const targetFov =
          baseFov.current + threat * 2.5 + shakeDecay.current * 2 + kickDecay.current * 6;
        if (perspective) {
          perspective.fov = THREE.MathUtils.damp(perspective.fov, targetFov, 4, dt);
          perspective.updateProjectionMatrix();
        }
      }
      return;
    }

    // explore: ease the follow angle home, classic front view
    moveState.camAz += wrapPI(0 - moveState.camAz) * (1 - Math.exp(-2.2 * dt));
    const exploreParallaxOff = LOW_GPU || touchStick.active || touchDrag.globe;
    const az = moveState.camAz + (exploreParallaxOff ? 0 : state.pointer.x * 0.12);
    const dist = Math.max(9.2, 8.6 / aspect) * K;
    const ty = (3.2 - (exploreParallaxOff ? 0 : state.pointer.y * 0.55)) * K;
    cam.position.x = THREE.MathUtils.damp(cam.position.x, Math.sin(az) * dist, 2.5, dt);
    cam.position.y = THREE.MathUtils.damp(cam.position.y, ty, 2.5, dt);
    cam.position.z = THREE.MathUtils.damp(cam.position.z, Math.cos(az) * dist, 2.5, dt);
    cam.lookAt(EXPLORE_LOOK);
    if (perspective) {
      perspective.fov = THREE.MathUtils.damp(perspective.fov, baseFov.current, 3, dt);
      perspective.updateProjectionMatrix();
    }
  });
  return null;
}
