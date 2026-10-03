"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeBufferGeometries } from "three-stdlib";
import { HEX } from "@/lib/theme";
import { run, type EnemyTypeId } from "@/lib/gameStore";
import { MAX_ENEMIES, MAX_GEMS, MAX_PARTS, R, TYPE_RANGES } from "@/lib/game/arena";
import { world } from "@/lib/game/world";
import { BIG } from "@/lib/game/scale";
import { poseEnemy, renderers, standOn } from "@/components/game/render/pose";

/**
 * Instanced renderers for the arena's crowds. Before this, every pooled mob
 * was its own ~20-mesh subtree and every gem/spark its own mesh — over a
 * thousand draw calls in a busy late game. Now each mob TYPE is a handful of
 * instanced draws (one per distinct material), and gems and sparks are one or
 * two draws each, no matter how many are alive.
 */

const _o = new THREE.Object3D();
const _c = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);
const FLASH = new THREE.Color(2.6, 2.6, 2.6);
// keep mob glow under the bloom threshold's blowout point
const MAX_EMISSIVE = 1.4;

function makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) {
  const im = new THREE.InstancedMesh(geo, mat, cap);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // allocate instanceColor up front so the shader compiles with it once
  for (let i = 0; i < cap; i++) im.setColorAt(i, WHITE);
  im.count = 0;
  im.frustumCulled = false; // instances span the planet; bounds would be stale
  return im;
}

function materialKey(m: THREE.Material) {
  const s = m as THREE.MeshStandardMaterial;
  return [
    m.type,
    s.color?.getHexString(),
    s.emissive?.getHexString(),
    s.emissiveIntensity,
    s.roughness,
    s.metalness,
    s.map?.uuid,
    m.transparent,
    m.opacity,
    m.side,
    m.blending,
    m.depthWrite,
    m.toneMapped,
  ].join("|");
}

/**
 * Bakes a procedural mob (rendered once, hidden, as a template) into one
 * InstancedMesh per distinct material, then draws every live enemy of `type`
 * through them. Per-instance color carries the hit flash.
 */
export function MobBatch({ type, scale, children }: { type: EnemyTypeId; scale: number; children: React.ReactNode }) {
  const template = useRef<THREE.Group>(null);
  const holder = useRef<THREE.Group>(null);

  useEffect(() => {
    const root = template.current;
    const out = holder.current;
    if (!root || !out) return;
    const [lo, hi] = TYPE_RANGES[type];
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const rel = new THREE.Matrix4();
    const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const geo = mesh.geometry.clone();
      geo.applyMatrix4(rel.multiplyMatrices(inv, mesh.matrixWorld));
      for (const name of Object.keys(geo.attributes)) {
        if (name !== "position" && name !== "normal" && name !== "uv") geo.deleteAttribute(name);
      }
      const key = materialKey(mesh.material);
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat: mesh.material, geos: [] }));
      b.geos.push(geo.index ? geo : geo.toNonIndexed());
    });

    const meshes: THREE.InstancedMesh[] = [];
    for (const { mat, geos } of buckets.values()) {
      // all-indexed or all-flat, never mixed
      const anyFlat = geos.some((g) => !g.index);
      const merged = mergeBufferGeometries(anyFlat ? geos.map((g) => (g.index ? g.toNonIndexed() : g)) : geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const m = mat as THREE.MeshStandardMaterial;
      if (m.emissiveIntensity > MAX_EMISSIVE) m.emissiveIntensity = MAX_EMISSIVE;
      // big world: the GLOWING parts (eyes, runes, borders) ignore the fog, so
      // a mob at the edge of sight is a pair of burning eyes before it is a body
      if (BIG && (m.emissiveIntensity ?? 0) >= 0.6 && m.fog !== false) {
        m.fog = false;
        m.needsUpdate = true;
      }
      const im = makeInstanced(merged, mat, hi - lo);
      meshes.push(im);
      out.add(im);
    }

    const sync = () => {
      let n = 0;
      for (let i = lo; i < hi; i++) {
        const e = world.enemies[i];
        if (!e.alive) continue;
        poseEnemy(_o, e);
        _o.updateMatrix();
        const color = e.hitFlashUntil > run.t ? FLASH : WHITE;
        for (const im of meshes) {
          im.setMatrixAt(n, _o.matrix);
          im.setColorAt(n, color);
        }
        n++;
      }
      for (const im of meshes) {
        im.count = n;
        im.instanceMatrix.needsUpdate = true;
        im.instanceColor!.needsUpdate = true;
      }
    };
    renderers.add(sync);
    return () => {
      renderers.delete(sync);
      for (const im of meshes) {
        im.geometry.dispose();
        im.dispose();
        im.removeFromParent();
      }
    };
  }, [type]);

  return (
    <>
      <group ref={template} visible={false}>
        <group scale={scale}>{children}</group>
      </group>
      <group ref={holder} />
    </>
  );
}

/** THEO's scan mark: a flat cyan ring on the ground under every marked enemy. */
export function MarkBatch() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.RingGeometry(0.26, 0.3, 26).rotateX(-Math.PI / 2), []);
  useEffect(() => {
    const im = ref.current;
    if (!im) return;
    for (let i = 0; i < MAX_ENEMIES; i++) im.setColorAt(i, WHITE);
    const base = new THREE.Color(HEX.cyanHot);
    const sync = () => {
      let n = 0;
      for (let i = 0; i < MAX_ENEMIES; i++) {
        const e = world.enemies[i];
        if (!e.alive || e.markedUntil <= run.t) continue;
        standOn(_o, e.dir, 0.03);
        _o.scale.setScalar(e.type === "boss" ? 1.6 : 1);
        _o.updateMatrix();
        im.setMatrixAt(n, _o.matrix);
        // additive: scaling the color is the opacity breath
        im.setColorAt(n, _c.copy(base).multiplyScalar(0.55 + Math.sin(run.t * 6 + i) * 0.2));
        n++;
      }
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor!.needsUpdate = true;
    };
    renderers.add(sync);
    return () => {
      renderers.delete(sync);
    };
  }, []);
  return (
    <instancedMesh ref={ref} args={[geo, undefined, MAX_ENEMIES]} count={0} frustumCulled={false}>
      <meshBasicMaterial
        transparent
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        side={THREE.DoubleSide}
        toneMapped={false}
      />
    </instancedMesh>
  );
}

// big world: coins are the run's heartbeat — larger and hotter so a trail of
// them reads across the ground under the chase cam (bloom picks them up)
const COIN_SCALE = BIG ? 1.35 : 1;

/** XP coins: an upright spinning gold disc with a white ring on each face. */
export function GemBatch() {
  const disc = useRef<THREE.InstancedMesh>(null);
  const faces = useRef<THREE.InstancedMesh>(null);
  const discGeo = useMemo(() => new THREE.CylinderGeometry(0.04, 0.04, 0.012, 8), []);
  const faceGeo = useMemo(() => {
    const front = new THREE.RingGeometry(0.018, 0.024, 8).rotateX(-Math.PI / 2).translate(0, 0.0065, 0);
    const back = new THREE.RingGeometry(0.018, 0.024, 8).rotateX(Math.PI / 2).translate(0, -0.0065, 0);
    const g = mergeBufferGeometries([front, back], false)!;
    front.dispose();
    back.dispose();
    return g;
  }, []);
  useEffect(() => {
    const a = disc.current;
    const b = faces.current;
    if (!a || !b) return;
    const sync = () => {
      let n = 0;
      for (let i = 0; i < MAX_GEMS; i++) {
        const gm = world.gems[i];
        if (!gm.alive) continue;
        standOn(_o, gm.dir, 0.045 + Math.sin(run.t * 3 + i) * 0.012);
        _o.rotateX(Math.PI / 2); // stand the coin upright…
        _o.rotateZ(run.t * 4 + i); // …with the classic arcade spin
        _o.scale.setScalar(COIN_SCALE);
        _o.updateMatrix();
        a.setMatrixAt(n, _o.matrix);
        b.setMatrixAt(n, _o.matrix);
        n++;
      }
      a.count = b.count = n;
      a.instanceMatrix.needsUpdate = b.instanceMatrix.needsUpdate = true;
    };
    renderers.add(sync);
    return () => {
      renderers.delete(sync);
    };
  }, []);
  return (
    <>
      <instancedMesh ref={disc} args={[discGeo, undefined, MAX_GEMS]} count={0} frustumCulled={false}>
        <meshStandardMaterial
          color={HEX.coin}
          emissive={HEX.goldEmissive}
          emissiveIntensity={BIG ? 1.9 : 0.9}
          metalness={0.9}
          roughness={0.18}
        />
      </instancedMesh>
      <instancedMesh ref={faces} args={[faceGeo, undefined, MAX_GEMS]} count={0} frustumCulled={false}>
        <meshBasicMaterial color={HEX.white} transparent opacity={BIG ? 0.85 : 0.55} toneMapped={false} />
      </instancedMesh>
    </>
  );
}

const SPARK_SIZE = BIG ? 0.075 : 0.048;

/** Death / boss-tell sparks: one additive draw; fading = dimming the color. */
export function SparkBatch() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.OctahedronGeometry(1), []);
  useEffect(() => {
    const im = ref.current;
    if (!im) return;
    for (let i = 0; i < MAX_PARTS; i++) im.setColorAt(i, WHITE);
    const sync = () => {
      let n = 0;
      for (const p of world.parts) {
        if (!p.alive) continue;
        const life = Math.max(0, Math.min(1, p.life / 0.45));
        _o.position.copy(p.dir).multiplyScalar(R + 0.08);
        _o.quaternion.identity();
        // puff up mid-life, then shrink to nothing
        _o.scale.setScalar(SPARK_SIZE * Math.sin(life * Math.PI));
        _o.updateMatrix();
        im.setMatrixAt(n, _o.matrix);
        im.setColorAt(n, _c.copy(p.color).multiplyScalar(Math.min(1, life * 2.2)));
        n++;
      }
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor!.needsUpdate = true;
    };
    renderers.add(sync);
    return () => {
      renderers.delete(sync);
    };
  }, []);
  return (
    <instancedMesh ref={ref} args={[geo, undefined, MAX_PARTS]} count={0} frustumCulled={false}>
      <meshBasicMaterial transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}
