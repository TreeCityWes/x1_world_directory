"use client";

import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { run, useGame, ENEMY_TYPES } from "@/lib/gameStore";
import { ACTIVE_SITES, MAX_GLOBS, TYPE_RANGES } from "@/lib/game/arena";
import { regions } from "@/lib/regions";
import { CHARACTERS } from "@/lib/characters";
import { CHARGE_SPEED, CHARGE_TIME, DASH_TIME, R, ZONE_RADIUS } from "@/lib/game/scale";
import { siteDir } from "@/lib/game/sitePos";
import { world } from "@/lib/game/world";
import { HEX } from "@/lib/theme";
import { faceToward, renderers, standOn } from "@/components/game/render/pose";

/**
 * Big-world (`?world=big`) arena FX: spitter globs, the rug charge lanes, the
 * capture zones with their fill, a light-beam beacon over every open site
 * (with a holo screen showing the project), and the dash trail. Mounted only
 * in the big world.
 */

const _o = new THREE.Object3D();
const _c = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _col = new THREE.Color();
const _tc = new THREE.Color();
const _q = new THREE.Quaternion();
const REGION_BY_ID = new Map(regions.map((r) => [r.id, r]));
const WHITE = new THREE.Color(1, 1, 1);

const RUG_SLOTS = TYPE_RANGES.rug[1] - TYPE_RANGES.rug[0];
const LANE_SEGS = 3; // a lane is 3 flat strips so it hugs the curved ground
const LANE_LEN = CHARGE_SPEED * CHARGE_TIME;
const SEG_LEN = LANE_LEN / LANE_SEGS;

// beacon: a light column far taller than the fog is deep, so an open site is
// a pillar on the horizon long before its landmark comes into view
const BEAM_H = 11;
const HOLO_Y = 2.05;
const HOLO_W = 1.4;
const HOLO_H = HOLO_W * (9 / 16);

// dash trail: ground streaks between recent dash samples
const TRAIL = 32;
const TRAIL_LIFE = 0.5;

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) {
  const im = new THREE.InstancedMesh(geo, mat, cap);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.count = 0;
  im.frustumCulled = false;
  return im;
}

let beamAlpha: THREE.CanvasTexture | null = null;
/** Vertical falloff for the beacon beams: solid at the ground, gone at the top. */
function getBeamAlpha() {
  if (beamAlpha) return beamAlpha;
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 256); // canvas top = beam top
  g.addColorStop(0, "#000");
  g.addColorStop(0.55, "#555");
  g.addColorStop(0.92, "#fff");
  g.addColorStop(1, "#999");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  beamAlpha = new THREE.CanvasTexture(c);
  return beamAlpha;
}

let streakAlpha: THREE.CanvasTexture | null = null;
/** Soft falloff across the dash streak: a glowing core with feathered edges, not a plank. */
function getStreakAlpha() {
  if (streakAlpha) return streakAlpha;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 4;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, "#000");
  g.addColorStop(0.3, "#444");
  g.addColorStop(0.5, "#fff");
  g.addColorStop(0.7, "#444");
  g.addColorStop(1, "#000");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 4);
  streakAlpha = new THREE.CanvasTexture(c);
  return streakAlpha;
}

const shotCache = new Map<string, THREE.Texture>();
const loader = typeof window !== "undefined" ? new THREE.TextureLoader() : null;
/** The project's screenshot as a texture (cached; loads async). */
function getShot(url: string) {
  let t = shotCache.get(url);
  if (!t && loader) {
    t = loader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    shotCache.set(url, t);
  }
  return t ?? null;
}

type Beacon = {
  root: THREE.Group;
  beam: THREE.Mesh;
  core: THREE.Mesh;
  holo: THREE.Group;
  screen: THREE.Mesh;
  frame: THREE.Mesh;
  id: string | null;
};

export default function BigWorldFX() {
  const camera = useThree((s) => s.camera);
  const rootRef = useRef<THREE.Group>(null);
  const globs = useMemo(
    () =>
      instanced(
        new THREE.IcosahedronGeometry(0.07, 1),
        new THREE.MeshStandardMaterial({
          color: ENEMY_TYPES.gremlin.color,
          emissive: ENEMY_TYPES.gremlin.color,
          emissiveIntensity: 2.4, // over the bloom threshold: a hot ember you track
          roughness: 0.4,
          fog: false,
        }),
        MAX_GLOBS,
      ),
    [],
  );
  // a soft ground glow under each glob — where it is, not just where it floats
  const globGlow = useMemo(
    () =>
      instanced(
        new THREE.CircleGeometry(0.2, 20).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: ENEMY_TYPES.gremlin.color,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
        MAX_GLOBS,
      ),
    [],
  );
  const lanes = useMemo(
    () =>
      instanced(
        new THREE.PlaneGeometry(0.34, SEG_LEN * 0.94).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: HEX.crimson,
          transparent: true,
          opacity: 0.4,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
        RUG_SLOTS * LANE_SEGS,
      ),
    [],
  );
  const trail = useMemo(() => {
    const im = instanced(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        alphaMap: getStreakAlpha(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
      TRAIL,
    );
    for (let i = 0; i < TRAIL; i++) im.setColorAt(i, WHITE);
    return im;
  }, []);
  const samples = useMemo(
    () => Array.from({ length: TRAIL }, () => ({ dir: new THREE.Vector3(), t: -10, dash: -10 })),
    [],
  );
  const head = useRef(0);

  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const fills = useRef<(THREE.Mesh | null)[]>([]);
  const ringGeo = useMemo(() => new THREE.RingGeometry(0.95, 1, 64).rotateX(-Math.PI / 2), []);
  const fillGeo = useMemo(() => new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), []);

  // beacons are built imperatively: three slots, recolored when a slot's site changes
  const beacons = useMemo<Beacon[]>(() => {
    const beamGeo = new THREE.CylinderGeometry(0.12, 0.2, BEAM_H, 20, 1, true).translate(0, BEAM_H / 2, 0);
    const coreGeo = new THREE.CylinderGeometry(0.04, 0.07, BEAM_H, 12, 1, true).translate(0, BEAM_H / 2, 0);
    const screenGeo = new THREE.PlaneGeometry(HOLO_W, HOLO_H);
    const frameGeo = new THREE.PlaneGeometry(HOLO_W + 0.12, HOLO_H + 0.12);
    const beamMat = () =>
      new THREE.MeshBasicMaterial({
        alphaMap: getBeamAlpha(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false, // the whole point: it shows through the haze
      });
    return Array.from({ length: ACTIVE_SITES }, () => {
      const root = new THREE.Group();
      const beam = new THREE.Mesh(beamGeo, Object.assign(beamMat(), { opacity: 0.13 }));
      const core = new THREE.Mesh(coreGeo, Object.assign(beamMat(), { opacity: 0.45 }));
      root.add(beam, core);
      const holo = new THREE.Group();
      const frame = new THREE.Mesh(
        frameGeo,
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          fog: false,
        }),
      );
      frame.position.z = -0.01;
      const screen = new THREE.Mesh(
        screenGeo,
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          toneMapped: false,
          fog: false,
        }),
      );
      holo.add(frame, screen);
      root.visible = holo.visible = false;
      return { root, beam, core, holo, screen, frame, id: null };
    });
  }, []);

  useEffect(() => {
    const sync = () => {
      // ---- spitter globs ----
      let n = 0;
      for (const g of world.globs) {
        if (!g.alive) continue;
        standOn(_o, g.pos, 0.14 + Math.sin(g.ttl * 9) * 0.02);
        _o.scale.setScalar(1); // _o is shared with the trail, which scales it
        _o.updateMatrix();
        globs.setMatrixAt(n, _o.matrix);
        standOn(_o, g.pos, 0.015);
        _o.updateMatrix();
        globGlow.setMatrixAt(n, _o.matrix);
        n++;
      }
      globs.count = globGlow.count = n;
      globs.instanceMatrix.needsUpdate = globGlow.instanceMatrix.needsUpdate = true;

      // ---- rug charge lanes ----
      n = 0;
      const [lo, hi] = TYPE_RANGES.rug;
      for (let i = lo; i < hi; i++) {
        const e = world.enemies[i];
        // the lane is the warning: shown through the windup, gone on the charge
        if (!e.alive || run.t >= e.windupUntil) continue;
        for (let s = 0; s < LANE_SEGS; s++) {
          _c.copy(e.dir).applyQuaternion(_q.setFromAxisAngle(e.aim, ((s + 0.5) * SEG_LEN) / R));
          _ahead.copy(e.dir).applyQuaternion(_q.setFromAxisAngle(e.aim, ((s + 1) * SEG_LEN) / R));
          standOn(_o, _c, 0.03);
          _o.scale.setScalar(1);
          faceToward(_o, _c, _ahead);
          _o.updateMatrix();
          lanes.setMatrixAt(n++, _o.matrix);
        }
      }
      lanes.count = n;
      lanes.instanceMatrix.needsUpdate = true;
      (lanes.material as THREE.MeshBasicMaterial).opacity = 0.3 + 0.2 * Math.sin(run.t * 22);

      // ---- capture zones + beacons ----
      const root = rootRef.current;
      if (root) root.worldToLocal(_cam.copy(camera.position)).normalize(); // camera, planet-local
      for (let i = 0; i < ACTIVE_SITES; i++) {
        const region = REGION_BY_ID.get(world.siteIds[i] ?? "");
        const b = beacons[i];
        b.root.visible = b.holo.visible = !!region;
        const ring = rings.current[i];
        const fill = fills.current[i];
        if (ring && fill) ring.visible = fill.visible = !!region;
        if (!region) continue;
        _c.set(...siteDir(region));
        const inside = world.zoneId === region.id;
        const prog = world.zoneProgress.get(region.id) ?? 0;

        if (b.id !== region.id) {
          b.id = region.id;
          _col.set(region.accent);
          (b.beam.material as THREE.MeshBasicMaterial).color.copy(_col);
          (b.core.material as THREE.MeshBasicMaterial).color.copy(_col).lerp(WHITE, 0.35);
          (b.frame.material as THREE.MeshBasicMaterial).color.set(region.accent);
          const sm = b.screen.material as THREE.MeshBasicMaterial;
          sm.map = getShot(region.screenshot);
          sm.needsUpdate = true;
        }
        // the beam swells while you hold the site — the column IS the progress
        standOn(b.root, _c, 0);
        const swell = 1 + prog * 0.8 + (inside ? Math.sin(run.t * 10) * 0.06 : 0);
        b.root.scale.set(swell, 1, swell);
        (b.core.material as THREE.MeshBasicMaterial).opacity = 0.38 + prog * 0.35;
        (b.beam.material as THREE.MeshBasicMaterial).opacity = 0.11 + prog * 0.12;
        // the screen is for spotting a site from afar — once you are nearly
        // there it fades out instead of looming over the chase cam
        const far = THREE.MathUtils.smoothstep(_c.angleTo(world.pLocal) * R, 2.2, 4);
        b.holo.visible = far > 0.01;
        standOn(b.holo, _c, HOLO_Y + Math.sin(run.t * 1.6 + i * 2) * 0.06);
        faceToward(b.holo, _c, _cam);
        (b.frame.material as THREE.MeshBasicMaterial).opacity = (0.4 + Math.sin(run.t * 3 + i) * 0.1) * far;
        (b.screen.material as THREE.MeshBasicMaterial).opacity = 0.92 * far;

        if (!ring || !fill) continue;
        standOn(ring, _c, 0.025);
        ring.scale.setScalar(ZONE_RADIUS * (inside ? 1 + Math.sin(run.t * 8) * 0.015 : 1));
        (ring.material as THREE.MeshBasicMaterial).opacity = inside ? 0.85 : 0.45;
        fill.visible = prog > 0.002;
        standOn(fill, _c, 0.02);
        fill.scale.setScalar(Math.max(0.001, ZONE_RADIUS * prog));
      }

      // ---- dash trail ----
      const dashing = useGame.getState().mode === "play" && run.t - run.dashAt < DASH_TIME + 0.03;
      if (dashing) {
        const last = samples[(head.current + TRAIL - 1) % TRAIL];
        if (last.dash !== run.dashAt || last.dir.angleTo(world.pLocal) * R > 0.06) {
          const s = samples[head.current];
          s.dir.copy(world.pLocal);
          s.t = run.t;
          s.dash = run.dashAt;
          head.current = (head.current + 1) % TRAIL;
        }
      }
      // the hero's identity color, lifted a little toward white: the ninja's
      // deep blue vanished against the night ground (more washed it read as a plank)
      _col.set(CHARACTERS[useGame.getState().character]?.colors.band ?? HEX.cyan).lerp(WHITE, 0.2);
      n = 0;
      for (let k = 1; k < TRAIL; k++) {
        const cur = samples[(head.current - k + TRAIL) % TRAIL];
        const prev = samples[(head.current - k - 1 + TRAIL) % TRAIL];
        const age = run.t - cur.t;
        if (age < 0 || age > TRAIL_LIFE || prev.dash !== cur.dash) continue;
        const len = prev.dir.angleTo(cur.dir) * R;
        if (len < 1e-3) continue;
        _c.copy(prev.dir).add(cur.dir).normalize();
        standOn(_o, _c, 0.04);
        faceToward(_o, _c, cur.dir);
        const fade = 1 - age / TRAIL_LIFE;
        _o.scale.set(0.5 * fade + 0.06, 1, len * 1.08);
        _o.updateMatrix();
        trail.setMatrixAt(n, _o.matrix);
        trail.setColorAt(n, _tc.copy(_col).multiplyScalar(1.5 * fade * fade)); // additive: dimmer = fainter
        n++;
      }
      trail.count = n;
      trail.instanceMatrix.needsUpdate = true;
      if (trail.instanceColor) trail.instanceColor.needsUpdate = true;
    };
    renderers.add(sync);
    return () => {
      renderers.delete(sync);
    };
  }, [camera, globs, globGlow, lanes, trail, samples, beacons]);

  useEffect(
    () => () => {
      for (const im of [globs, globGlow, lanes, trail]) {
        im.geometry.dispose();
        (im.material as THREE.Material).dispose();
      }
      ringGeo.dispose();
      fillGeo.dispose();
      const b0 = beacons[0];
      for (const m of [b0.beam, b0.core, b0.screen, b0.frame]) m.geometry.dispose();
      for (const b of beacons) {
        for (const m of [b.beam, b.core, b.screen, b.frame]) (m.material as THREE.Material).dispose();
      }
    },
    [globs, globGlow, lanes, trail, ringGeo, fillGeo, beacons],
  );

  return (
    <group ref={rootRef}>
      <primitive object={globs} />
      <primitive object={globGlow} />
      <primitive object={lanes} />
      <primitive object={trail} />
      {beacons.map((b, i) => (
        <group key={`bc${i}`}>
          <primitive object={b.root} />
          <primitive object={b.holo} />
        </group>
      ))}
      {Array.from({ length: ACTIVE_SITES }, (_, i) => (
        <group key={i}>
          <mesh
            ref={(m) => {
              rings.current[i] = m;
            }}
            geometry={ringGeo}
            visible={false}
          >
            <meshBasicMaterial color={HEX.siteLabel} transparent opacity={0.45} depthWrite={false} />
          </mesh>
          <mesh
            ref={(m) => {
              fills.current[i] = m;
            }}
            geometry={fillGeo}
            visible={false}
          >
            <meshBasicMaterial
              color={HEX.siteLabel}
              transparent
              opacity={0.22}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
