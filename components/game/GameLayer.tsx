"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { mergeVertices } from "three-stdlib";
import * as THREE from "three";
import { HEX, THEME } from "@/lib/theme";
import { BOSS_PENDING_SLOTS, BOSS_SPAWN_TELEGRAPH, MOB_SPAWN_TELEGRAPH } from "@/lib/bossTelegraph";
import Nemesis from "@/components/game/Nemesis";
import { BugMob, GasWisp, RugMob } from "@/components/game/Mobs";
import { moveState } from "@/lib/gameState";
import { charDef, haloAngle, run, useGame } from "@/lib/gameStore";
import { regions } from "@/lib/regions";
import {
  MAX_BOOMS,
  MAX_CAPTURE_FX,
  MAX_DMG_NUMS,
  MAX_KATANAS,
  MAX_PENDING,
  MAX_SHURIKENS,
  MAX_STEPS,
  MAX_WAKE,
  R,
  STEP,
  TYPE_RANGES,
  ang,
  tangentToward,
  type Enemy,
} from "@/lib/game/arena";
import { BIG, K, MOB_VIS_SCALE, arc } from "@/lib/game/scale";
import { siteDir } from "@/lib/game/sitePos";
import BigWorldFX from "@/components/game/render/BigWorldFX";
import { world } from "@/lib/game/world";
import { beginWorld, endWorld, orient, step } from "@/lib/game/sim";
import { getDmgTexture, getEnergyRingTexture, getSiteLabel, getWarnTexture, getXCoinTexture } from "@/lib/game/textures";
import { GemBatch, MarkBatch, MobBatch, SparkBatch } from "@/components/game/render/Batches";
import { faceToward, poseEnemy, renderers, standOn } from "@/components/game/render/pose";

/**
 * X1 Ninja Survivors — the spherical arena's renderer. Lives INSIDE the
 * rotating planet group, so every entity is a unit direction in planet-local
 * space. Game logic lives in lib/game/sim.ts and advances on a fixed
 * timestep; this component only owns models, meshes and the frame loop.
 */

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _aPos = new THREE.Vector3();
const _aSite = new THREE.Vector3();
const REGION_BY_ID = new Map(regions.map((r) => [r.id, r]));
const WAKE_CYAN = new THREE.Color(HEX.cyan);
const WAKE_GOLD = new THREE.Color(HEX.coin);
const WARN_EARLY = new THREE.Color(THEME.warnEarly);
const WARN_LATE = new THREE.Color(THEME.warnLate);

const WHALE_GLB = "/models/whale.glb";
const BOSS_SIZE = 1.05; // THE WHALE — unmistakably the biggest thing on the field
const [BOSS_LO, BOSS_HI] = TYPE_RANGES.boss;
const BOSS_SLOTS = BOSS_HI - BOSS_LO;
useGLTF.preload(WHALE_GLB);

// arc lightning: a jagged bright core tube inside a soft glow tube
const ARC_MAT_CORE = new THREE.MeshBasicMaterial({
  color: THEME.arcCore,
  transparent: true,
  toneMapped: false,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const ARC_MAT_GLOW = new THREE.MeshBasicMaterial({
  color: THEME.arcGlow,
  transparent: true,
  opacity: 0.4,
  toneMapped: false,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const ARC_CORE = new THREE.Mesh(new THREE.BufferGeometry(), ARC_MAT_CORE);
const ARC_GLOW = new THREE.Mesh(new THREE.BufferGeometry(), ARC_MAT_GLOW);
ARC_CORE.visible = ARC_GLOW.visible = false;
ARC_CORE.frustumCulled = ARC_GLOW.frustumCulled = false;

const ADDITIVE = {
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
  toneMapped: false,
} as const;

/** Lay a flat ring/disc mesh on the surface at `dir`. */
function layFlat(o: THREE.Object3D, dir: THREE.Vector3, lift: number) {
  standOn(o, dir, lift);
  o.rotateX(Math.PI / 2);
}

export default function GameLayer({ planet }: { planet: React.RefObject<THREE.Group | null> }) {
  // the nemesis wears the selected hero's model
  const character = useGame((s) => s.character);

  const whaleGltf = useGLTF(WHALE_GLB);
  const whaleHatGltf = useGLTF("/models/tophat.glb"); // fat-cat accessory
  // the CC0 shuriken model, flattened into one normalized shared geometry
  const shurikenGltf = useGLTF("/models/shuriken.glb");
  const shurikenGeo = useMemo(() => {
    let src: THREE.Mesh | null = null;
    shurikenGltf.scene.updateMatrixWorld(true);
    shurikenGltf.scene.traverse((o) => {
      if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh;
    });
    if (!src) return null;
    const mesh = src as THREE.Mesh;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    g.center();
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new THREE.Vector3());
    const k = 0.085 / (Math.max(size.x, size.y, size.z) || 1);
    g.scale(k, k, k);
    // the star must lie flat (spin plane = XZ): flatten the thinnest axis to Y
    if (size.y > size.x || size.y > size.z) {
      if (size.x <= size.z) g.rotateZ(Math.PI / 2);
      else g.rotateX(Math.PI / 2);
    }
    return g;
  }, [shurikenGltf]);

  const whaleClones = useMemo(() => {
    return Array.from({ length: BOSS_SLOTS }, () => {
      const clone = whaleGltf.scene.clone(true);
      // normalize: longest dimension → BOSS_SIZE, centered
      const box = new THREE.Box3().setFromObject(clone);
      const size = box.getSize(new THREE.Vector3());
      const k = BOSS_SIZE / (Math.max(size.x, size.y, size.z) || 1);
      const center = box.getCenter(new THREE.Vector3());
      clone.scale.setScalar(k);
      clone.position.set(-center.x * k, -center.y * k, -center.z * k);
      // menace pass: darken the hide, smolder crimson, smooth the facets
      clone.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        if (mesh.geometry) {
          mesh.geometry = mergeVertices(mesh.geometry);
          mesh.geometry.computeVertexNormals();
        }
        const m = (mesh.material as THREE.MeshStandardMaterial).clone();
        m.color?.multiplyScalar(0.72);
        m.emissive?.set(THEME.bossMenace);
        m.emissiveIntensity = 0.4;
        m.flatShading = false;
        m.needsUpdate = true;
        mesh.material = m;
      });
      // fat-cat pass: gold-banded top hat + monocle-and-chain flips the read
      // from "animal" to "whale (investor)"
      const gold = new THREE.MeshStandardMaterial({
        color: THEME.gold,
        metalness: 0.8,
        roughness: 0.3,
        emissive: THEME.goldEmissive,
        emissiveIntensity: 0.35,
      });
      const hat = whaleHatGltf.scene.clone(true);
      hat.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        const m = (mesh.material as THREE.MeshStandardMaterial).clone();
        if (m.name === "F44336" || m.name === "FFCC88") {
          m.color?.set(THEME.gold);
          m.emissive?.set(THEME.goldEmissive);
          m.emissiveIntensity = 0.35;
        }
        mesh.material = m;
      });
      // seated BIG on the back hump (y≈0.164) — a small hat was invisible
      const hbox = new THREE.Box3().setFromObject(hat);
      const hsize = hbox.getSize(new THREE.Vector3());
      const hk = 0.55 / (Math.max(hsize.x, hsize.z) || 1);
      const hcenter = hbox.getCenter(new THREE.Vector3());
      hat.scale.setScalar(hk);
      hat.position.set(-hcenter.x * hk, -hbox.min.y * hk, -hcenter.z * hk);
      const hatSeat = new THREE.Group();
      hatSeat.add(hat);
      hatSeat.position.set(0, 0.15, 0.02);
      hatSeat.rotation.x = 0.1; // tipped toward the nose, jauntily
      clone.add(hatSeat);
      const monocle = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.011, 8, 24), gold);
      monocle.position.set(0.078, 0.055, 0.4);
      monocle.rotation.y = Math.PI / 2;
      clone.add(monocle);
      for (let c = 0; c < 3; c++) {
        const link = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), gold);
        link.position.set(0.085, 0.01 - c * 0.035, 0.37 - c * 0.02);
        clone.add(link);
      }
      clone.name = "whale-boss"; // headless verification finds it by name
      return clone;
    });
  }, [whaleGltf, whaleHatGltf]);

  const bossRefs = useRef<(THREE.Group | null)[]>([]);
  const arrowRefs = useRef<(THREE.Mesh | null)[]>([]);
  const labelRefs = useRef<(THREE.Sprite | null)[]>([]);
  const labelIds = useRef<(string | null)[]>([null, null, null]);
  const shurikenRefs = useRef<(THREE.Mesh | null)[]>([]);
  const coinRefs = useRef<(THREE.Group | null)[]>([]);
  const pulseRefs = useRef<(THREE.Group | null)[]>([]);
  const katanaRefs = useRef<(THREE.Group | null)[]>([]);
  const wakeRefs = useRef<(THREE.Mesh | null)[]>([]);
  const boomRefs = useRef<(THREE.Group | null)[]>([]);
  const warnRefs = useRef<(THREE.Mesh | null)[]>([]);
  const bossWarnRefs = useRef<(THREE.Mesh | null)[]>([]);
  const dmgRefs = useRef<(THREE.Sprite | null)[]>([]);
  const beamRefs = useRef<(THREE.Group | null)[]>([]);
  const haloRef = useRef<THREE.Mesh | null>(null);
  const haloFillRef = useRef<THREE.Mesh | null>(null);
  const slashRef = useRef<THREE.Mesh | null>(null);
  const swordRef = useRef<THREE.Group | null>(null);
  const scanRef = useRef<THREE.Mesh | null>(null);
  const reticleRef = useRef<THREE.Mesh | null>(null);
  const shieldRef = useRef<THREE.Mesh | null>(null);
  const tempestOn = useRef<boolean | null>(null);

  // Boss models never animate internally — freeze their child matrices so
  // three doesn't recompose hundreds of static transforms every frame.
  useEffect(() => {
    for (const g of bossRefs.current) {
      g?.traverse((o) => {
        if (o === g) return;
        o.updateMatrix();
        o.matrixAutoUpdate = false;
      });
    }
  }, []);

  function syncBosses() {
    for (let i = 0; i < BOSS_SLOTS; i++) {
      const grp = bossRefs.current[i];
      const e = world.enemies[BOSS_LO + i];
      if (!grp) continue;
      grp.visible = e.alive;
      if (!e.alive) continue;
      poseEnemy(grp, e);
      grp.children[0].visible = e.bossKind === "whale";
      grp.children[1].visible = e.bossKind === "nemesis";
      // hit flash: a brief emissive pop across the whole body
      const flashing = e.hitFlashUntil > run.t;
      if (flashing || grp.userData.hitState) {
        grp.userData.hitState = flashing;
        grp.traverse((o) => {
          const mesh = o as THREE.Mesh;
          const mat = mesh.isMesh ? (mesh.material as THREE.MeshStandardMaterial | undefined) : undefined;
          if (!mat?.emissive) return;
          mesh.userData.hitBase ??= { emissive: mat.emissive.clone(), intensity: mat.emissiveIntensity };
          if (flashing) {
            mat.emissive.set(THEME.bossFlash);
            mat.emissiveIntensity = 2.4;
          } else {
            mat.emissive.copy(mesh.userData.hitBase.emissive);
            mat.emissiveIntensity = mesh.userData.hitBase.intensity;
          }
        });
      }
    }
  }

  function syncSites() {
    // compass arrows hover just ahead of the ninja, each pointing along the
    // great circle toward an active target; name banners float over targets
    const flashId = useGame.getState().flashSiteId;
    for (let i = 0; i < 3; i++) {
      const m = arrowRefs.current[i];
      const label = labelRefs.current[i];
      const id = world.siteIds[i];
      const reg = id && !world.captured.has(id) ? REGION_BY_ID.get(id) : undefined;
      if (label) {
        label.visible = !!reg;
        if (reg) {
          // big world: the name rides above the beacon's holo screen
          label.position.set(...siteDir(reg)).multiplyScalar(R + (BIG ? 3.75 : 0.42));
          if (labelIds.current[i] !== reg.id) {
            labelIds.current[i] = reg.id;
            (label.material as THREE.SpriteMaterial).map = getSiteLabel(reg.name);
            (label.material as THREE.SpriteMaterial).needsUpdate = true;
          }
        }
      }
      if (!m) continue;
      if (!reg) {
        m.visible = false;
        continue;
      }
      _aSite.set(...siteDir(reg));
      _axis.crossVectors(world.pLocal, _aSite);
      if (ang(world.pLocal, _aSite) < (BIG ? 3.5 / R : arc(0.42)) || _axis.lengthSq() < 1e-6) {
        m.visible = false; // target on screen (or antipodal) — no arrow needed
        continue;
      }
      m.visible = true;
      _aPos.copy(world.pLocal).applyQuaternion(_q.setFromAxisAngle(_axis.normalize(), arc(0.3)));
      standOn(m, _aPos, 0.08);
      faceToward(m, _aPos, _aSite);
      m.rotateX(Math.PI / 2);
      const flashing = flashId === id;
      const wave = Math.sin(run.t * 5 + i * 2.1);
      m.scale.setScalar((flashing ? 1.12 : 0.74) + wave * 0.08);
      const accent = flashing ? HEX.gold : reg.accent;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (m.userData.accent !== accent) {
        m.userData.accent = accent;
        mat.color.set(accent);
        mat.emissive.set(accent);
        const sm = (m.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
        sm.color.set(accent);
        sm.emissive.set(accent);
      }
      mat.emissiveIntensity = (flashing ? 1.6 : 1.0) + wave * 0.25;
    }
  }

  function syncProjectiles() {
    for (let i = 0; i < MAX_SHURIKENS; i++) {
      const s = world.shurikens[i];
      const isCoin = s.alive && s.kind === "xcoin";
      const isPulse = s.alive && s.kind === "pulse";
      const coin = coinRefs.current[i];
      if (coin) {
        coin.visible = isCoin;
        if (isCoin) {
          standOn(coin, s.pos, 0.07);
          coin.rotateX(Math.PI / 2); // stand the disc upright
          coin.rotateZ(s.spin * 0.6);
          coin.scale.setScalar(s.evo ? 1.45 : 1);
        }
      }
      const packet = pulseRefs.current[i];
      if (packet) {
        packet.visible = isPulse;
        if (isPulse) {
          packet.position.copy(s.pos).multiplyScalar(R + 0.07);
          // +X along the travel direction so the bolt streaks behind
          _v2.crossVectors(s.axis, s.pos).normalize();
          _axis.crossVectors(s.pos, _v2).normalize();
          _m4.makeBasis(_v2, _v.copy(s.pos), _axis);
          packet.quaternion.setFromRotationMatrix(_m4);
          packet.scale.setScalar(s.evo ? 1.5 : 1);
        }
      }
      const mesh = shurikenRefs.current[i];
      if (mesh) {
        mesh.visible = s.alive && !isCoin && !isPulse;
        if (mesh.visible) {
          standOn(mesh, s.pos, 0.07);
          mesh.rotateY(s.spin);
          mesh.scale.setScalar(s.evo ? 1.7 : 1);
        }
      }
    }
    for (let i = 0; i < MAX_KATANAS; i++) {
      const mesh = katanaRefs.current[i];
      const k = world.katanas[i];
      if (!mesh) continue;
      mesh.visible = world.started && k.on;
      if (!mesh.visible) continue;
      standOn(mesh, k.pos, 0.1);
      mesh.rotateY(k.phi * 2);
    }
    // Crimson Tempest re-skins the blades — touch the materials only on change
    const tempest = !!run.upgrades.tempest;
    if (tempestOn.current !== tempest) {
      tempestOn.current = tempest;
      for (const g of katanaRefs.current) {
        const km = (g?.children[0] as THREE.Mesh | undefined)?.material as THREE.MeshStandardMaterial | undefined;
        if (!km) continue;
        km.emissive.set(tempest ? THEME.tempest : THEME.gold);
        km.emissiveIntensity = tempest ? 1.4 : 0.8;
      }
    }
  }

  function syncSignatureFx() {
    const wkind = charDef().weapon.kind;
    const p = world.pLocal;
    // CAPY's slash: a steel sweep across the arc (full circle on Validator Sweep)
    const age = run.t - world.slashFxAt;
    const showSlash = world.started && wkind === "slash" && age >= 0 && age < 0.24;
    const k = age / 0.24;
    const reach = arc(0.34 * (1 + 0.3 * (run.upgrades.multishot ?? 0)));
    const slash = slashRef.current;
    const sword = swordRef.current;
    if (showSlash) {
      _axis.crossVectors(p, world.slashDir).normalize();
      _m4.makeBasis(_v.copy(world.slashDir), _axis, _v2.copy(p));
    }
    if (slash) {
      slash.visible = showSlash;
      if (showSlash) {
        slash.position.copy(p).multiplyScalar(R + 0.035);
        slash.quaternion.setFromRotationMatrix(_m4);
        slash.scale.setScalar(R * Math.sin(reach) * (0.55 + 0.45 * k));
        (slash.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - k);
      }
    }
    if (sword) {
      sword.visible = showSlash;
      if (showSlash) {
        sword.position.copy(p).multiplyScalar(R + 0.07);
        sword.quaternion.setFromRotationMatrix(_m4);
        sword.rotateZ(world.slashFull ? -Math.PI + Math.PI * 2 * k : -1.15 + 2.3 * k);
        sword.scale.setScalar((R * Math.sin(reach)) / 0.63);
      }
    }
    // THEO's scan ring
    const scan = scanRef.current;
    if (scan) {
      const sAge = run.t - world.scanFxAt;
      scan.visible = world.started && sAge >= 0 && sAge < 0.6;
      if (scan.visible) {
        const sk = sAge / 0.6;
        layFlat(scan, p, 0.03);
        scan.scale.setScalar(Math.max(0.02, R * Math.sin(arc(1.2 * sk))));
        (scan.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - sk);
      }
    }
    // THEO's lock-on reticle over the current aim target
    const ret = reticleRef.current;
    if (ret) {
      let target: Enemy | null = null;
      if (world.started && wkind === "pulse") {
        let best = -Infinity;
        const facing = world.facingLocal.lengthSq() > 0.5;
        for (const e of world.enemies) {
          if (!e.alive) continue;
          const a = ang(e.dir, p);
          if (a > arc(1.4)) continue;
          const t2 = tangentToward(p, e.dir, _v2);
          if (!t2) continue;
          const score = (facing ? t2.dot(world.facingLocal) : 1) * 2 - a * K;
          if (score > best) {
            best = score;
            target = e;
          }
        }
      }
      ret.visible = !!target;
      if (target) {
        standOn(ret, target.dir, 0.02);
        ret.rotateY(run.t * 2.5);
        ret.rotateX(Math.PI / 2);
        ret.rotateZ(Math.PI / 4);
        ret.scale.setScalar((target.radius + 0.05) * 1.6);
      }
    }
    // shield: the immune window is a visible barrier for ANY character
    const shield = shieldRef.current;
    if (shield) {
      shield.visible = world.started && run.t < run.fx.shield;
      if (shield.visible) {
        layFlat(shield, p, 0.05);
        shield.rotateZ(run.t * 1.4);
        shield.scale.setScalar(R * Math.sin(arc(0.17)));
      }
    }
    // Ion Halo: molten disc + bright rim hugging the surface
    const h = arc(haloAngle());
    const showHalo = world.started && h > 0;
    const meltdown = !!run.upgrades.meltdown;
    for (const [mesh, lift, opacity] of [
      [haloRef.current, 0.025, meltdown ? 0.55 : 0.35],
      [haloFillRef.current, 0.018, meltdown ? 0.22 : 0.13],
    ] as const) {
      if (!mesh) continue;
      mesh.visible = showHalo;
      if (!showHalo) continue;
      layFlat(mesh, p, lift);
      mesh.scale.setScalar(R * Math.sin(h));
      (mesh.material as THREE.MeshBasicMaterial).opacity = opacity;
    }
  }

  function syncTelegraphs() {
    // spawn warnings — rings tighten where an enemy is about to hatch
    for (let i = 0; i < MAX_PENDING; i++) {
      const w = warnRefs.current[i];
      const s = world.pending[i];
      if (!w) continue;
      w.visible = world.started && s.active;
      if (!w.visible) continue;
      const remain = Math.max(0, s.at - run.t);
      const k = 1 - remain / MOB_SPAWN_TELEGRAPH;
      const late = remain < 0.2;
      layFlat(w, s.dir, 0.02);
      w.scale.setScalar((0.28 - 0.18 * k) * (late ? 1 + Math.sin(k * Math.PI) * 0.28 : 1));
      const mat = w.material as THREE.MeshBasicMaterial;
      mat.color.copy(late ? WARN_LATE : WARN_EARLY);
      mat.opacity = 0.35 + 0.45 * k;
    }
    for (let i = 0; i < BOSS_PENDING_SLOTS; i++) {
      const w = bossWarnRefs.current[i];
      const s = world.bossPending[i];
      if (!w) continue;
      w.visible = world.started && s.active;
      if (!w.visible) continue;
      const remain = Math.max(0, s.at - run.t);
      const k = 1 - remain / BOSS_SPAWN_TELEGRAPH;
      const late = remain < 0.25;
      layFlat(w, s.dir, 0.025);
      w.scale.setScalar((0.42 - 0.22 * k) * (late ? 1 + Math.sin(k * Math.PI) * 0.32 : 1));
      const mat = w.material as THREE.MeshBasicMaterial;
      mat.color.copy(late ? WARN_LATE : WARN_EARLY);
      mat.opacity = 0.4 + 0.5 * k + Math.sin(run.t * 7) * 0.1;
    }
  }

  function syncOneShots() {
    // floating damage numbers (crits + boss hits only)
    for (let i = 0; i < MAX_DMG_NUMS; i++) {
      const spr = dmgRefs.current[i];
      const d = world.dmgNums[i];
      if (!spr) continue;
      const age = run.t - d.t0;
      if (d.alive && age >= 0.7) d.alive = false;
      spr.visible = world.started && d.alive;
      if (!spr.visible) continue;
      const k = age / 0.7;
      spr.position.copy(d.dir).multiplyScalar(R + 0.3 + k * 0.22);
      const mat = spr.material as THREE.SpriteMaterial;
      const key = `${d.val}|${d.crit}`;
      if (spr.userData.k !== key) {
        spr.userData.k = key;
        mat.map = getDmgTexture(String(d.val), d.crit);
        mat.needsUpdate = true;
      }
      mat.opacity = 1 - k * k;
      const s = d.crit ? 0.46 : 0.32;
      const pop = 1 + 0.3 * (1 - k) * (d.crit ? 1 : 0.5);
      spr.scale.set(s * pop, (s / 2) * pop, 1);
    }
    // capture: a light pillar erupts and one gold shockwave rolls out
    for (let i = 0; i < MAX_CAPTURE_FX; i++) {
      const g = beamRefs.current[i];
      const cfx = world.captureFx[i];
      if (!g) continue;
      const age = run.t - cfx.t0;
      if (cfx.active && age >= 1.1) cfx.active = false;
      g.visible = world.started && cfx.active;
      if (!g.visible) continue;
      const k = age / 1.1;
      standOn(g, cfx.dir, 0);
      if (BIG) g.scale.setScalar(3.4); // a capture is an event in the big world
      const beam = g.children[0] as THREE.Mesh;
      const ring = g.children[1] as THREE.Mesh;
      const rise = 1 - Math.pow(1 - Math.min(1, k * 2.4), 3);
      beam.scale.set(1 - k * 0.5, 0.25 + rise * 1.5, 1 - k * 0.5);
      (beam.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k * k);
      const k1 = Math.min(1, k * 1.5);
      ring.scale.setScalar(Math.max(0.02, 0.6 * (1 - Math.pow(1 - k1, 2))));
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - k1);
    }
    // XEN detonations — the blast is the show
    for (let i = 0; i < MAX_BOOMS; i++) {
      const g = boomRefs.current[i];
      const b = world.booms[i];
      if (!g) continue;
      const age = run.t - b.t0;
      if (b.alive && age >= 0.4) b.alive = false;
      g.visible = world.started && b.alive;
      if (!g.visible) continue;
      const k = age / 0.4;
      layFlat(g, b.dir, 0.04);
      const ring = g.children[0] as THREE.Mesh;
      const core = g.children[1] as THREE.Mesh;
      ring.scale.setScalar(Math.max(0.02, R * Math.sin(arc(0.26)) * k));
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - k);
      core.scale.setScalar(Math.max(0.001, 0.09 * (1 - k)));
      (core.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k * k);
    }
    for (let i = 0; i < MAX_WAKE; i++) {
      const mesh = wakeRefs.current[i];
      const w = world.wake[i];
      if (!mesh) continue;
      mesh.visible = world.started && w.alive;
      if (!mesh.visible) continue;
      standOn(mesh, w.dir, 0.015);
      mesh.rotateX(-Math.PI / 2);
      const m = mesh.material as THREE.MeshBasicMaterial;
      m.color.copy(w.kind === "cyan" ? WAKE_CYAN : WAKE_GOLD);
      m.opacity = (w.kind === "cyan" ? 0.35 : 0.45) * (w.life / 1.1);
      const sc = 0.7 + 0.5 * (1 - w.life / 1.1);
      mesh.scale.setScalar(w.kind === "cyan" ? sc * 1.15 : sc);
    }
    // arc lightning — midpoint-displaced jag swept as core + glow tubes,
    // rebuilt only when a new bolt fires
    if (world.arcDirty) {
      world.arcDirty = false;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < world.arcPoints.length - 1; i++) {
        const a = world.arcPoints[i];
        const b = world.arcPoints[i + 1];
        pts.push(a);
        const len = a.distanceTo(b);
        for (let s = 1; s < 3; s++) {
          const pt = a.clone().lerp(b, s / 3);
          pt.x += (Math.random() - 0.5) * len * 0.28;
          pt.y += (Math.random() - 0.5) * len * 0.28;
          pt.z += (Math.random() - 0.5) * len * 0.28;
          pt.setLength(Math.max(pt.length(), R + 0.06)); // stay off the surface
          pts.push(pt);
        }
      }
      pts.push(world.arcPoints[world.arcPoints.length - 1]);
      if (pts.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(pts);
        const w = run.upgrades.chainreaction ? 1.7 : 1; // evolved tier: thicker bolt
        ARC_CORE.geometry.dispose();
        ARC_GLOW.geometry.dispose();
        ARC_CORE.geometry = new THREE.TubeGeometry(curve, pts.length * 4, 0.014 * w, 5, false);
        ARC_GLOW.geometry = new THREE.TubeGeometry(curve, pts.length * 4, 0.038 * w, 5, false);
      }
    }
    const arcOn = world.started && run.t < world.arcFlash;
    ARC_CORE.visible = ARC_GLOW.visible = arcOn;
    if (arcOn) {
      const fade = Math.min(1, (world.arcFlash - run.t) / 0.12);
      ARC_MAT_CORE.opacity = fade;
      ARC_MAT_GLOW.opacity = 0.45 * fade;
    }
  }

  const frozen = useRef(false);
  function syncAll() {
    syncSites();
    syncBosses();
    syncProjectiles();
    syncSignatureFx();
    syncTelegraphs();
    syncOneShots();
    for (const r of renderers) r();
  }

  useFrame((_, rawDt) => {
    const g = planet.current;
    if (!g) return;
    const mode = useGame.getState().mode;
    const freeze = mode === "paused" || mode === "levelup";
    if (freeze && frozen.current) return;
    frozen.current = freeze;
    if (mode === "play" && (!world.started || world.runId !== run.id)) beginWorld();
    if (mode !== "play" && mode !== "levelup" && mode !== "paused") {
      if (world.started) {
        endWorld();
        syncAll();
      }
      return;
    }
    orient(g.quaternion);
    if (mode !== "play") {
      // frozen but visible; drop queued knockback so it doesn't lurch on resume
      moveState.pushVX = 0;
      moveState.pushVZ = 0;
      world.acc = 0;
      syncAll();
      return;
    }
    // fixed timestep: real time accumulates, the sim consumes it in STEP
    // slices. A capture hitstop briefly slows the clock (real-time length).
    let dt = Math.min(rawDt, 0.1);
    if (world.hitstop > 0) {
      world.hitstop -= dt;
      dt *= 0.12;
    }
    world.acc += dt;
    let steps = 0;
    while (world.acc >= STEP && steps < MAX_STEPS) {
      world.acc -= STEP;
      steps++;
      if (!step(STEP, g.quaternion)) {
        world.acc = 0;
        break;
      }
    }
    if (steps === MAX_STEPS) world.acc = 0; // a long hitch slows the run; it never fast-forwards
    syncAll();
  });

  return (
    <group>
      {/* the horde — one instanced batch per mob type */}
      {BIG && <BigWorldFX />}
      <MobBatch type="goblin" scale={0.2 * MOB_VIS_SCALE}>
        <BugMob />
      </MobBatch>
      <MobBatch type="gremlin" scale={0.22 * MOB_VIS_SCALE}>
        <GasWisp />
      </MobBatch>
      <MobBatch type="rug" scale={0.32 * MOB_VIS_SCALE}>
        <RugMob />
      </MobBatch>
      <MarkBatch />
      <GemBatch />
      <SparkBatch />

      {/* bosses: the whale and the nemesis share each slot */}
      {Array.from({ length: BOSS_SLOTS }).map((_, i) => (
        <group key={`b${i}`} ref={(el) => { bossRefs.current[i] = el; }} visible={false}>
          <primitive object={whaleClones[i]} />
          <Nemesis scale={1.05} charId={character} />
        </group>
      ))}

      {Array.from({ length: MAX_SHURIKENS }).map((_, i) => (
        <mesh key={`s${i}`} ref={(el) => { shurikenRefs.current[i] = el; }} visible={false} geometry={shurikenGeo ?? undefined}>
          {!shurikenGeo && <boxGeometry args={[0.05, 0.008, 0.05]} />}
          <meshStandardMaterial color={HEX.steel} emissive={HEX.theoEye} emissiveIntensity={BIG ? 1.9 : 0.8} metalness={0.85} roughness={0.2} />
        </mesh>
      ))}
      {/* Jack's XEN coins — black disc, bold white X on both faces */}
      {Array.from({ length: MAX_SHURIKENS }).map((_, i) => (
        <group key={`xc${i}`} ref={(el) => { coinRefs.current[i] = el; }} visible={false}>
          <mesh>
            <cylinderGeometry args={[0.055, 0.055, 0.016, 22]} />
            <meshStandardMaterial color={HEX.coinDisc} metalness={0.7} roughness={0.3} emissive={HEX.coinRim} emissiveIntensity={BIG ? 1.7 : 0.9} />
          </mesh>
          {[-1, 1].map((f) => (
            <mesh key={f} position={[0, f * 0.0095, 0]} rotation={[f === 1 ? -Math.PI / 2 : Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.048, 22]} />
              <meshBasicMaterial map={getXCoinTexture()} transparent toneMapped={false} />
            </mesh>
          ))}
        </group>
      ))}
      {/* THEO's prompt pulse — a laser bolt: white-hot core in a cyan sheath */}
      {Array.from({ length: MAX_SHURIKENS }).map((_, i) => (
        <group key={`pp${i}`} ref={(el) => { pulseRefs.current[i] = el; }} visible={false}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <capsuleGeometry args={[0.011, 0.15, 3, 8]} />
            <meshBasicMaterial color={HEX.pulseCore} toneMapped={false} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <capsuleGeometry args={[0.028, 0.16, 3, 10]} />
            <meshBasicMaterial color={HEX.pulseGlow} opacity={0.4} {...ADDITIVE} side={THREE.FrontSide} />
          </mesh>
        </group>
      ))}
      {/* orbiting katanas — steel blade, gold tsuba, wrapped grip */}
      {Array.from({ length: MAX_KATANAS }).map((_, i) => (
        <group key={`k${i}`} ref={(el) => { katanaRefs.current[i] = el; }} visible={false}>
          <mesh position={[0, 0, 0.055]}>
            <boxGeometry args={[0.013, 0.005, 0.17]} />
            <meshStandardMaterial color={HEX.katanaBlade} emissive={HEX.gold} emissiveIntensity={0.8} metalness={0.95} roughness={0.15} />
          </mesh>
          <mesh position={[0, 0, -0.033]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.022, 0.022, 0.008, 12]} />
            <meshStandardMaterial color={HEX.gold} metalness={0.85} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0, -0.072]}>
            <boxGeometry args={[0.013, 0.013, 0.068]} />
            <meshStandardMaterial color={HEX.grip} roughness={0.6} />
          </mesh>
        </group>
      ))}
      {/* XEN detonations — expanding gold shock ring + white-hot core */}
      {Array.from({ length: MAX_BOOMS }).map((_, i) => (
        <group key={`bm${i}`} ref={(el) => { boomRefs.current[i] = el; }} visible={false}>
          <mesh>
            <ringGeometry args={[0.86, 1, 40]} />
            <meshBasicMaterial color={HEX.gold} opacity={0.8} {...ADDITIVE} />
          </mesh>
          <mesh>
            <sphereGeometry args={[1, 12, 12]} />
            <meshBasicMaterial color={HEX.boomCore} opacity={0.65} {...ADDITIVE} side={THREE.FrontSide} />
          </mesh>
        </group>
      ))}
      {/* shield barrier during any immune window */}
      <mesh ref={shieldRef} visible={false}>
        <ringGeometry args={[0.82, 1, 48]} />
        <meshBasicMaterial map={getEnergyRingTexture()} color={HEX.success} opacity={0.45} {...ADDITIVE} />
      </mesh>
      {/* spawn telegraphs */}
      {Array.from({ length: MAX_PENDING }).map((_, i) => (
        <mesh key={`wr${i}`} ref={(el) => { warnRefs.current[i] = el; }} visible={false}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={getWarnTexture()} opacity={0.45} {...ADDITIVE} />
        </mesh>
      ))}
      {Array.from({ length: BOSS_PENDING_SLOTS }).map((_, i) => (
        <mesh key={`bwr${i}`} ref={(el) => { bossWarnRefs.current[i] = el; }} visible={false}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={getWarnTexture()} opacity={0.5} {...ADDITIVE} />
        </mesh>
      ))}
      {/* floating damage numbers (crits + bosses) */}
      {Array.from({ length: MAX_DMG_NUMS }).map((_, i) => (
        <sprite key={`dn${i}`} ref={(el) => { dmgRefs.current[i] = el; }} visible={false}>
          <spriteMaterial transparent depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
        </sprite>
      ))}
      {/* capture: a light pillar + one shockwave */}
      {Array.from({ length: MAX_CAPTURE_FX }).map((_, i) => (
        <group key={`cb${i}`} ref={(el) => { beamRefs.current[i] = el; }} visible={false}>
          <mesh position={[0, 0.65, 0]}>
            <cylinderGeometry args={[0.02, 0.06, 1.3, 12, 1, true]} />
            <meshBasicMaterial color={HEX.siteLabel} opacity={0.6} {...ADDITIVE} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
            <ringGeometry args={[0.82, 1, 36]} />
            <meshBasicMaterial color={HEX.coin} opacity={0.7} {...ADDITIVE} />
          </mesh>
        </group>
      ))}
      {/* CAPY's blade — a steel katana flash with a gold guard */}
      <group ref={swordRef} visible={false}>
        <mesh position={[0.36, 0, 0]}>
          <boxGeometry args={[0.5, 0.014, 0.05]} />
          <meshStandardMaterial color={HEX.bladeSteel} emissive={HEX.bladeEmissive} emissiveIntensity={1.1} metalness={0.95} roughness={0.12} toneMapped={false} />
        </mesh>
        <mesh position={[0.09, 0, 0]}>
          <boxGeometry args={[0.05, 0.024, 0.07]} />
          <meshStandardMaterial color={HEX.gold} metalness={0.8} roughness={0.3} />
        </mesh>
      </group>
      <mesh ref={slashRef} visible={false}>
        <ringGeometry args={[0.28, 1, 48, 1, -1.15, 2.3]} />
        <meshBasicMaterial map={getEnergyRingTexture()} color={HEX.slash} opacity={0.55} {...ADDITIVE} />
      </mesh>
      {/* compass arrows to the active capture targets */}
      {Array.from({ length: 3 }).map((_, i) => (
        <mesh key={`ar${i}`} ref={(el) => { arrowRefs.current[i] = el; }} visible={false}>
          <coneGeometry args={[0.032, 0.08, 4]} />
          <meshStandardMaterial emissiveIntensity={1.1} toneMapped={false} />
          <mesh position={[0, -0.075, 0]}>
            <boxGeometry args={[0.022, 0.08, 0.012]} />
            <meshStandardMaterial emissiveIntensity={0.8} toneMapped={false} />
          </mesh>
        </mesh>
      ))}
      {/* site-name banners over the active targets */}
      {Array.from({ length: 3 }).map((_, i) => (
        <sprite key={`lb${i}`} ref={(el) => { labelRefs.current[i] = el; }} visible={false} scale={BIG ? [2.1, 0.52, 1] : [0.92, 0.23, 1]}>
          <spriteMaterial transparent depthWrite={false} toneMapped={false} fog={!BIG} />
        </sprite>
      ))}
      {Array.from({ length: MAX_WAKE }).map((_, i) => (
        <mesh key={`w${i}`} ref={(el) => { wakeRefs.current[i] = el; }} visible={false}>
          <circleGeometry args={[0.09, 20]} />
          <meshBasicMaterial color={HEX.coin} opacity={0.4} {...ADDITIVE} toneMapped />
        </mesh>
      ))}
      {/* Ion Halo — bright rim + molten fill */}
      <mesh ref={haloRef} visible={false}>
        <ringGeometry args={[0.97, 1, 64]} />
        <meshBasicMaterial map={getEnergyRingTexture()} color={HEX.halo} opacity={0.35} {...ADDITIVE} toneMapped />
      </mesh>
      <mesh ref={haloFillRef} visible={false}>
        <circleGeometry args={[1, 40]} />
        <meshBasicMaterial color={HEX.haloFill} opacity={0.13} {...ADDITIVE} toneMapped />
      </mesh>
      {/* THEO — scan ring + lock-on reticle */}
      <mesh ref={scanRef} visible={false}>
        <ringGeometry args={[0.9, 1, 64]} />
        <meshBasicMaterial map={getEnergyRingTexture()} color={HEX.cyanHot} opacity={0.55} {...ADDITIVE} toneMapped />
      </mesh>
      <mesh ref={reticleRef} visible={false}>
        <ringGeometry args={[0.92, 0.98, 4]} />
        <meshBasicMaterial map={getEnergyRingTexture()} color={HEX.cyanHot} opacity={0.85} {...ADDITIVE} toneMapped />
      </mesh>
      {/* Arc Node lightning */}
      <primitive object={ARC_CORE} />
      <primitive object={ARC_GLOW} />
    </group>
  );
}
