"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { regions } from "@/lib/regions";
import { R, ZONE_RADIUS } from "@/lib/game/scale";
import { LOW_GPU } from "@/lib/quality";
import { useGame } from "@/lib/gameStore";
import { siteDir } from "@/lib/game/sitePos";

/**
 * Big-world ground cover (`?world=big` prototype): rocks, glowing crystal
 * clusters and a few basalt monoliths scattered over the planet. On the classic
 * planet the whole globe was the scenery; on a planet you can't see the far
 * side of, the ground needs things that slide past to sell speed and distance.
 *
 * Three InstancedMeshes, one draw each. Placement is seeded, so every visit
 * gets the same planet, and keeps clear of the project sites.
 */

const UP = new THREE.Vector3(0, 1, 0);
const SITE_CLEAR = 1.6; // wu kept empty around each project pad
// run sites are dropped near the player at run time, so props inside an OPEN
// site's zone (plus a margin) are hidden while it is open
const ZONE_CLEAR = ZONE_RADIUS + 0.5;
const HIDDEN = new THREE.Vector3(0, 0, 0);

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Placement = { dir: THREE.Vector3; scale: THREE.Vector3; yaw: number; tilt: number; sink: number };

function scatter(seed: number, count: number, make: (rng: () => number) => Omit<Placement, "dir">, cluster = 1, spread = 0) {
  const rng = mulberry32(seed);
  const sites = regions.map((r) => new THREE.Vector3(...r.dir));
  const out: Placement[] = [];
  const _t = new THREE.Vector3();
  let guard = 0;
  while (out.length < count && guard++ < count * 20) {
    // uniform point on the sphere
    const u = rng() * 2 - 1;
    const th = rng() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const center = new THREE.Vector3(s * Math.cos(th), u, s * Math.sin(th));
    if (sites.some((d) => d.angleTo(center) * R < SITE_CLEAR)) continue;
    for (let c = 0; c < cluster && out.length < count; c++) {
      const dir = center.clone();
      if (c > 0) {
        _t.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(dir).normalize();
        dir.addScaledVector(_t, (spread * (0.4 + rng())) / R).normalize();
      }
      out.push({ dir, ...make(rng) });
    }
  }
  return out;
}

/**
 * Screen-door fade for props near the CAMERA: the chase cam sits behind and
 * above the runner, so a monolith between them would wall off the action.
 * Fragments closer than ~4.4 wu dither out (interleaved-gradient noise), fully
 * gone by 2.2 wu — no transparency sorting, one cheap discard.
 */
function nearFade(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <clipping_planes_fragment>",
    `#include <clipping_planes_fragment>
  float keepF = smoothstep(2.2, 4.4, length(vViewPosition));
  if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > keepF) discard;`,
  );
}

function useInstances(ref: React.RefObject<THREE.InstancedMesh | null>, items: Placement[], clear: THREE.Vector3[]) {
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const q = new THREE.Quaternion();
    const qy = new THREE.Quaternion();
    const qt = new THREE.Quaternion();
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const axis = new THREE.Vector3();
    items.forEach((it, i) => {
      q.setFromUnitVectors(UP, it.dir);
      qy.setFromAxisAngle(UP, it.yaw);
      axis.set(Math.cos(it.yaw), 0, Math.sin(it.yaw));
      qt.setFromAxisAngle(axis, it.tilt);
      q.multiply(qt).multiply(qy);
      p.copy(it.dir).multiplyScalar(R - it.sink);
      const blocked = clear.some((d) => d.angleTo(it.dir) * R < ZONE_CLEAR);
      m.compose(p, q, blocked ? HIDDEN : it.scale);
      mesh.setMatrixAt(i, m);
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [ref, items, clear]);
}

export default function GroundProps() {
  const rocksRef = useRef<THREE.InstancedMesh>(null);
  const crystalsRef = useRef<THREE.InstancedMesh>(null);
  const monolithRef = useRef<THREE.InstancedMesh>(null);
  const activeSites = useGame((s) => s.activeSites);
  const clear = useMemo(
    () =>
      activeSites.flatMap((id) => {
        const r = regions.find((x) => x.id === id);
        return r ? [new THREE.Vector3(...siteDir(r))] : [];
      }),
    [activeSites],
  );
  // counts were tuned at R=14 — keep the same props per square unit
  const density = (LOW_GPU ? 0.5 : 1) * (R / 14) ** 2;

  const rocks = useMemo(
    () =>
      scatter(
        11,
        Math.round(700 * density),
        (rng) => {
          const r = 0.05 + Math.pow(rng(), 2.6) * 0.3;
          return {
            scale: new THREE.Vector3(r * (0.8 + rng() * 0.6), r * (0.45 + rng() * 0.5), r * (0.8 + rng() * 0.6)),
            yaw: rng() * Math.PI * 2,
            tilt: (rng() - 0.5) * 0.5,
            sink: r * 0.25,
          };
        },
        3,
        0.9,
      ),
    [density],
  );
  const crystals = useMemo(
    () =>
      scatter(
        23,
        Math.round(300 * density),
        (rng) => {
          const h = 0.08 + rng() * 0.2;
          return {
            scale: new THREE.Vector3(h * 0.32, h, h * 0.32),
            yaw: rng() * Math.PI * 2,
            tilt: (rng() - 0.5) * 0.9,
            sink: h * 0.15,
          };
        },
        5,
        0.35,
      ),
    [density],
  );
  const monoliths = useMemo(
    () =>
      scatter(37, Math.round(50 * (R / 14) ** 2), (rng) => {
        const h = 0.8 + rng() * 1.4;
        const w = 0.16 + rng() * 0.14;
        return {
          scale: new THREE.Vector3(w, h, w * (0.7 + rng() * 0.5)),
          yaw: rng() * Math.PI * 2,
          tilt: (rng() - 0.5) * 0.18,
          sink: 0.1,
        };
      }),
    [],
  );

  useInstances(rocksRef, rocks, clear);
  useInstances(crystalsRef, crystals, clear);
  useInstances(monolithRef, monoliths, clear);

  const rockGeo = useMemo(() => new THREE.DodecahedronGeometry(1, 0), []);
  // pivot crystals and monoliths at their base so they grow out of the ground
  const crystalGeo = useMemo(() => new THREE.OctahedronGeometry(1, 0).translate(0, 0.8, 0), []);
  const monolithGeo = useMemo(() => new THREE.CylinderGeometry(0.75, 1, 1, 6).translate(0, 0.5, 0), []);

  return (
    <group>
      <instancedMesh ref={rocksRef} args={[rockGeo, undefined, rocks.length]} castShadow receiveShadow>
        <meshStandardMaterial color="#1b2740" roughness={0.9} metalness={0.05} flatShading onBeforeCompile={nearFade} />
      </instancedMesh>
      {/* indigo, not cyan: cyan is what coins and shurikens glow in */}
      <instancedMesh ref={crystalsRef} args={[crystalGeo, undefined, crystals.length]}>
        <meshStandardMaterial
          color="#1e3a8a"
          emissive="#3b5bdb"
          emissiveIntensity={0.7}
          roughness={0.25}
          metalness={0.1}
          flatShading
          onBeforeCompile={nearFade}
        />
      </instancedMesh>
      <instancedMesh ref={monolithRef} args={[monolithGeo, undefined, monoliths.length]} castShadow receiveShadow>
        <meshStandardMaterial color="#141c30" roughness={0.75} metalness={0.2} flatShading onBeforeCompile={nearFade} />
      </instancedMesh>
    </group>
  );
}
