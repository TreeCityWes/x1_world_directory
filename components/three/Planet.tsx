"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useCursor } from "@react-three/drei";
import * as THREE from "three";
import { regions, type Region } from "@/lib/regions";
import { useWorld } from "@/lib/store";
import { moveState } from "@/lib/gameState";
import { prefersReducedMotion } from "@/lib/motion";
import { run, useGame } from "@/lib/gameStore";
import { inStickZone, touchDrag, touchStick } from "@/lib/touchInput";
import { isTyping, useKeyboard } from "@/lib/useKeyboard";
import Landmark from "@/components/three/Landmarks";
import MergeStatic from "@/components/three/MergeStatic";
import NetworkLinks from "@/components/three/NetworkLinks";
import GameLayer from "@/components/game/GameLayer";
import { LOW_GPU } from "@/lib/quality";
import { BIG, DASH_COOLDOWN, DASH_SPEED, DASH_TIME, K, R, arc } from "@/lib/game/scale";
import GroundProps from "@/components/three/GroundProps";
import { siteDir } from "@/lib/game/sitePos";

export const PLANET_RADIUS = R;
// coarse GPUs get a lighter tessellation on the three sphere shells; the big
// world is seen from a few units up, so it needs more to keep a round horizon
const SPHERE_SEG = BIG ? (LOW_GPU ? 96 : 160) : LOW_GPU ? 40 : 64;
const ATM_SEG = LOW_GPU ? 32 : 48;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _wp = new THREE.Vector3();
const _camN = new THREE.Vector3();

// Movement feel — tuned for "physical toy planet"
const ACC = arc(1.9); // rad/s² from held keys
const DAMP = 2.8; // exponential damping → inertia / glide
// the big world moves 20% faster: more ground to cover between fights
const MAX_SPEED = arc(0.6) * (BIG ? 1.2 : 1); // rad/s — a stroll, not a sprint (panel keeps up)
const NEAR_ANGLE = arc(0.28); // rad from the top at which a region counts as "near"
// 55 landmarks — keep them small so the world breathes. The big world only
// shows the 3 open sites, each a destination, so they stand tall there.
const SITE_SCALE = BIG ? 1.15 : 0.44;

// soft radial glow for project pads — accent color is supplied via material tint.
// Both pad textures are module singletons: 55 sites share two canvases instead
// of minting (and leaking) a new one per mount.
let sitePadTex: THREE.CanvasTexture | null = null;
let siteRingTex: THREE.CanvasTexture | null = null;
function getSitePadTexture() {
  if (sitePadTex) return sitePadTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 56);
  g.addColorStop(0, "rgba(255,255,255,0.75)");
  g.addColorStop(0.45, "rgba(255,255,255,0.25)");
  g.addColorStop(0.85, "rgba(255,255,255,0.04)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  sitePadTex = new THREE.CanvasTexture(c);
  return sitePadTex;
}

// thin radial ring that sits on top of the pad — same soft language
function getSiteRingTexture() {
  if (siteRingTex) return siteRingTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 40, 64, 64, 60);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.7, "rgba(255,255,255,0.15)");
  g.addColorStop(0.85, "rgba(255,255,255,0.95)");
  g.addColorStop(0.95, "rgba(255,255,255,0.95)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  siteRingTex = new THREE.CanvasTexture(c);
  return siteRingTex;
}

// Classic additive fresnel glow — the planet's atmosphere.
// View-vector fresnel so the rim follows the camera, not a fixed +Z normal.
const ATMOSPHERE = new THREE.ShaderMaterial({
  vertexShader: /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vView = normalize(cameraPosition - worldPos.xyz);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      float f = clamp(1.0 - dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
      gl_FragColor = vec4(0.18, 0.32, 0.68, 1.0) * (f * f * f);
    }
  `,
  blending: THREE.AdditiveBlending,
  side: THREE.BackSide,
  transparent: true,
  depthWrite: false,
});

/** Subtle hex-grid texture for the planet shell — drawn once on a canvas. */
function makeHexTexture() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.strokeStyle = "rgba(80, 130, 255, 0.55)";
  ctx.lineWidth = 1.1;
  const s = 20; // hex radius
  const h = Math.sqrt(3) * s;
  // big world: a worn grid instead of graph paper — some cells lit, a few
  // bright, some missing entirely. Per-cell hash on the WRAPPED cell index,
  // and a whole number of cells per tile (34×15, squeezed <1% to fit), so the
  // tile repeats seamlessly under the triplanar projection.
  const COLS = 34;
  const ROWS = 15;
  const cell = (col: number, row: number, salt: number) => {
    const cc = ((col % COLS) + COLS) % COLS;
    const rr = ((row % ROWS) + ROWS) % ROWS;
    const x = Math.sin(cc * 127.1 + rr * 311.7 + salt * 74.7) * 43758.5453;
    return x - Math.floor(x);
  };
  if (BIG) ctx.scale(c.width / (COLS * 1.5 * s), c.height / (ROWS * h));
  const c0 = BIG ? -1 : 0;
  for (let col = c0; col * 1.5 * s < (BIG ? COLS * 1.5 * s : c.width) + s; col++) {
    for (let row = c0; row * h < (BIG ? ROWS * h : c.height) + h; row++) {
      const cx = col * 1.5 * s;
      const cy = row * h + (((col % 2) + 2) % 2 ? h / 2 : 0);
      const roll = BIG ? cell(col, row, 0) : 1;
      if (roll < 0.1) continue; // a gap in the grid
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 180) * (60 * k + 30);
        const x = cx + s * Math.cos(a);
        const y = cy + s * Math.sin(a);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      if (roll < 0.24) {
        ctx.fillStyle = `rgba(80, 130, 255, ${0.06 + cell(col, row, 1) * 0.16})`;
        ctx.fill();
      }
      if (roll > 0.95) {
        ctx.save();
        ctx.strokeStyle = "rgba(110, 160, 255, 0.75)";
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Big world: one low-frequency field painted twice — a color map for the
 * ground (darker basins, lighter plateaus) and a mask that fades the hex grid
 * in and out, so no two stretches of planet look alike. Periodic in u (integer
 * frequencies) so the equirect seam is invisible.
 */
function makeMacroTextures() {
  const W = 512;
  const H = 256;
  let seed = 1234;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const waves = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      fu: 2 + Math.floor(rng() * (6 + i * 4)),
      fv: 1 + rng() * (4 + i * 3),
      pu: rng() * Math.PI * 2,
      pv: rng() * Math.PI * 2,
      amp: 1 / (1 + i * 0.7),
    }));
  const ground = waves(6);
  const grid = waves(5);
  const field = (ws: ReturnType<typeof waves>, u: number, v: number) => {
    let f = 0;
    let norm = 0;
    for (const w of ws) {
      f += w.amp * Math.sin(u * Math.PI * 2 * w.fu + w.pu) * Math.sin(v * Math.PI * w.fv + w.pv);
      norm += w.amp;
    }
    return 0.5 + (0.5 * f) / norm;
  };
  const paint = (fn: (u: number, v: number) => [number, number, number]) => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const [r, g, b] = fn(x / W, y / H);
        const o = (y * W + x) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    return tex;
  };
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // basins #060b1a → plateaus #16255a (the old flat ground was #0a1226)
  const color = paint((u, v) => {
    const f = smooth(0.2, 0.85, field(ground, u, v)) * 0.85 + rng() * 0.04;
    return [6 + f * 16, 11 + f * 26, 26 + f * 64];
  });
  color.colorSpace = THREE.SRGBColorSpace;
  const mask = paint((u, v) => {
    const m = Math.round(255 * (0.15 + 0.85 * smooth(0.3, 0.75, field(grid, u, v))));
    return [m, m, m];
  });
  return { color, mask };
}

/**
 * Big world: the hex grid drawn TRIPLANAR (projected along x/y/z by object
 * position, blended by normal) instead of through the sphere's equirect UVs,
 * which pinched into a radial smear at both poles — and a big-world run walks
 * far enough to find them. The macro mask still uses the UVs: it is so
 * low-frequency that its poles don't show.
 */
function makeTriplanarHex(hex: THREE.Texture, mask: THREE.Texture, opacity: number) {
  // same hex size as the equirect version: one tile = 1/round(K) of the
  // circumference wide and 1/round(K) of a meridian tall
  const k = Math.round(K);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uScale: { value: new THREE.Vector2(k / (2 * Math.PI * R), k / (Math.PI * R)) },
        uOpacity: { value: opacity },
      },
    ]),
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vPos;
      varying vec3 vN;
      varying vec2 vUv;
      void main() {
        vPos = position;
        vN = normal;
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D hexMap;
      uniform sampler2D maskMap;
      uniform vec2 uScale;
      uniform float uOpacity;
      varying vec3 vPos;
      varying vec3 vN;
      varying vec2 vUv;
      void main() {
        // sharp blend weights: one projection wins almost everywhere, so the
        // 45° seams are narrow instead of a wide double-exposed band
        vec3 w = pow(abs(normalize(vN)), vec3(8.0));
        w /= (w.x + w.y + w.z);
        vec4 c = texture2D(hexMap, vPos.yz * uScale) * w.x
               + texture2D(hexMap, vPos.xz * uScale) * w.y
               + texture2D(hexMap, vPos.xy * uScale) * w.z;
        float m = texture2D(maskMap, vUv).g;
        gl_FragColor = vec4(c.rgb, c.a * m * uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
  // UniformsUtils.merge clones its inputs — attach the shared textures after
  mat.uniforms.hexMap = { value: hex };
  mat.uniforms.maskMap = { value: mask };
  return mat;
}

/** Slow-drifting dust/satellite specks around the planet — depth + life. */
function OrbitDust() {
  const ref = useRef<THREE.Points>(null);
  const positions = useMemo(() => {
    const n = 260;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const t = i * 2.399963;
      const rad = 3.15 + ((i * 97) % 100) / 100 * 1.3;
      arr[i * 3] = Math.cos(t) * rad;
      arr[i * 3 + 1] = Math.sin(i * 3.7) * 1.6;
      arr[i * 3 + 2] = Math.sin(t) * rad;
    }
    return arr;
  }, []);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.02;
  });
  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial color="#7dd3fc" size={0.016} sizeAttenuation transparent opacity={0.45} />
    </points>
  );
}

/**
 * The world itself — and the "walking" illusion. The character never moves;
 * WASD (and drag) rotates this whole group underneath them, with inertia.
 * Also runs the proximity check that decides which region is "near".
 */
export default function Planet() {
  const group = useRef<THREE.Group>(null);
  const sphere = useRef<THREE.Mesh>(null);
  const keys = useKeyboard();
  const vel = useRef({ x: 0, y: 0, z: 0 }); // angular velocity around world axes
  const dashLeft = useRef(0); // big world: dash arc (rad) still to travel
  const touchAz = useRef(0); // camera azimuth the stick frame is anchored to
  const touchHeld = useRef(false);
  const stickDir = useRef(0); // thumb direction the current anchor was set at
  const dragging = useRef(false); // true while drag-spinning — gates the idle drift
  const lastNear = useRef<string | null>(null);
  const lastClosest = useRef<string | null>(null);
  const setNear = useWorld((s) => s.setNear);
  const setClosest = useWorld((s) => s.setClosest);
  const gl = useThree((s) => s.gl);

  // dash key (big world only): Space or Shift
  useEffect(() => {
    if (!BIG) return;
    const down = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e)) return;
      if (e.code !== "Space" && e.code !== "ShiftLeft" && e.code !== "ShiftRight") return;
      if (useGame.getState().mode !== "play") return;
      e.preventDefault(); // Space must not click a focused button
      moveState.dashReq = true;
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  const hexMap = useMemo(() => makeHexTexture(), []);
  const macro = useMemo(() => (BIG ? makeMacroTextures() : null), []);
  const triHex = useMemo(() => (macro ? makeTriplanarHex(hexMap, macro.mask, 0.26) : null), [hexMap, macro]);
  const gameMode = useGame((s) => s.mode);
  const activeSites = useGame((s) => s.activeSites);

  const exploring = gameMode === "explore";
  // re-derived when the offered sites change: big-world runs drop each site
  // near the player instead of at its fixed spot (lib/game/sitePos.ts)
  const anchors = useMemo(
    () =>
      regions.map((r) => ({
        region: r,
        local: new THREE.Vector3(...(exploring ? r.dir : siteDir(r))), // unit direction, planet-local
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- activeSites changes when siteDir does
    [exploring, activeSites],
  );

  // Drag to spin (mouse + touch): horizontal = turntable, vertical = roll.
  useEffect(() => {
    const el = gl.domElement;
    let lastX = 0;
    let lastY = 0;
    const down = (e: PointerEvent) => {
      if (useGame.getState().mode !== "explore") return; // drag-spin is explore-only
      if (touchStick.active || inStickZone(e.clientX, e.clientY)) return;
      dragging.current = true;
      touchDrag.globe = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const move = (e: PointerEvent) => {
      if (useGame.getState().mode !== "explore") return;
      if (!dragging.current) return;
      const dragScale = LOW_GPU ? 0.0038 : 0.0055;
      vel.current.x += (e.clientY - lastY) * dragScale;
      vel.current.y += (e.clientX - lastX) * dragScale;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const up = () => {
      dragging.current = false;
      touchDrag.globe = false;
    };
    el.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [gl]);

  useFrame((state, dt) => {
    const g = group.current;
    if (!g) return;
    const k = keys.current;
    const v = vel.current;
    const gMode = useGame.getState().mode;
    const playing = gMode === "play";
    const inputAllowed = gMode === "explore" || playing;
    const mult = playing ? run.speedMult : 1;
    const maxSpeed = MAX_SPEED * mult;

    // accelerate from input (keyboard OR mobile D-pad), camera-relative:
    // "forward" is always away from the camera, whatever its orbit angle
    if (inputAllowed) {
      const az = moveState.camAz;
      // The stick's frame is FROZEN while the thumb HOLDS a direction —
      // mapping a held deflection against the live camera azimuth is a
      // feedback loop (stick turns ninja → camera follows → same thumb now
      // means a new direction → camera chases forever = the swooping bug).
      // But a frame frozen for the WHOLE hold goes stale: once the chase cam
      // swings ~180°, screen-right maps to screen-left. So: re-anchor to the
      // LIVE camera whenever the thumb MOVES to a new direction (>~26°) —
      // a new push is new intent in what the player sees right now. Right
      // stays right, and a steady hold still never swoops.
      if (touchStick.active && (touchStick.x !== 0 || touchStick.y !== 0)) {
        const dirNow = Math.atan2(touchStick.x, touchStick.y);
        const turned = Math.abs(Math.atan2(Math.sin(dirNow - stickDir.current), Math.cos(dirNow - stickDir.current)));
        // re-anchor only on a deliberate new push — small thumb wiggles must
        // not reframe the world and kick the chase cam
        if (!touchHeld.current || turned > 0.72) {
          touchAz.current = az;
          stickDir.current = dirNow;
        }
        touchHeld.current = true;
      } else if (!touchStick.active) {
        touchHeld.current = false;
      }
      const kFwd = (k.forward ? 1 : 0) - (k.back ? 1 : 0);
      const kSide = (k.right ? 1 : 0) - (k.left ? 1 : 0);
      // desired surface direction in world space — keyboard uses the live
      // camera frame, stick uses its press-time frame; NORMALIZED so
      // diagonals aren't √2 faster than cardinal runs
      const ta = touchAz.current;
      let mx = -Math.sin(az) * kFwd + Math.cos(az) * kSide;
      let mz = -Math.cos(az) * kFwd - Math.sin(az) * kSide;
      mx += -Math.sin(ta) * touchStick.y + Math.cos(ta) * touchStick.x;
      mz += -Math.cos(ta) * touchStick.y - Math.sin(ta) * touchStick.x;
      const mlen = Math.hypot(mx, mz);
      if (mlen > 1) {
        mx /= mlen;
        mz /= mlen;
      }
      if (mlen > 0.001) moveState.inputAz = Math.atan2(-mx, -mz);
      // map to planet angular velocity (ω_x moves the ninja -Z, ω_z moves +X)
      v.x += ACC * mult * dt * -mz;
      v.z += ACC * mult * dt * mx;
      moveState.inputActive =
        kFwd !== 0 || kSide !== 0 || touchStick.x !== 0 || touchStick.y !== 0;
    } else {
      moveState.inputActive = false;
    }

    // knockback from enemy contact + heavy legs while shoving through them
    if (moveState.pushVX !== 0 || moveState.pushVZ !== 0) {
      v.x += moveState.pushVX;
      v.z += moveState.pushVZ;
      moveState.pushVX = 0;
      moveState.pushVZ = 0;
    }
    // big world: DASH — a fixed-speed burst along the held direction (else the
    // current motion, else camera-forward); i-frames outlast the burst
    if (BIG && playing && moveState.dashReq && run.t >= run.dashReadyAt) {
      let dx: number, dz: number;
      if (moveState.inputActive) {
        dx = -Math.sin(moveState.inputAz);
        dz = -Math.cos(moveState.inputAz);
      } else if (moveState.speed > 0.1) {
        dx = moveState.vx / moveState.speed;
        dz = moveState.vz / moveState.speed;
      } else {
        dx = -Math.sin(moveState.camAz);
        dz = -Math.cos(moveState.camAz);
      }
      v.x = -dz * (DASH_SPEED / R);
      v.z = dx * (DASH_SPEED / R);
      run.dashAt = run.t;
      dashLeft.current = (DASH_SPEED * DASH_TIME) / R;
      run.dashReadyAt = run.t + DASH_COOLDOWN;
      run.iframesUntil = run.t + 0.38;
    }
    moveState.dashReq = false;
    const dashing = BIG && run.t - run.dashAt < DASH_TIME;

    const contactDrag = moveState.contactSlow && !dashing ? Math.exp(-2.2 * dt) : 1;
    moveState.contactSlow = false;
    v.x *= contactDrag;
    v.z *= contactDrag;

    // …damp for inertia, clamp the COMBINED surface speed (diagonals included)
    const d = dashing ? 1 : Math.exp(-DAMP * dt);
    v.x *= d;
    v.y = THREE.MathUtils.clamp(v.y * d, -maxSpeed, maxSpeed);
    v.z *= d;
    const surf = Math.hypot(v.x, v.z);
    if (surf > maxSpeed && !dashing) {
      const s = maxSpeed / surf;
      v.x *= s;
      v.z *= s;
    }

    // explore-only idle drift so a still world still feels alive (DESIGN.md);
    // never during a run — the ninja must stay pole-locked under the chase cam
    if (
      gMode === "explore" &&
      !dragging.current &&
      !moveState.inputActive &&
      surf < 0.02 &&
      !prefersReducedMotion.current
    ) {
      v.y = 0.04;
    }

    // freeze the world under modals — no inertia drift beneath the pause /
    // level-up / death cards (combat is frozen; the ground must be too)
    if (gMode !== "explore" && gMode !== "play") {
      v.x = v.y = v.z = 0;
    }

    // rotate the world under the character's feet (world-space axes)
    // the dash window is SIM time but this step is frame time — on a slow
    // frame the burst would overshoot many times its length, so it spends a
    // fixed arc budget instead
    let stepDt = dt;
    if (dashing) {
      const w = Math.hypot(v.x, v.y, v.z);
      if (w > 1e-6) stepDt = Math.min(dt, dashLeft.current / w);
      dashLeft.current = Math.max(0, dashLeft.current - w * stepDt);
    }
    g.quaternion.premultiply(_q.setFromAxisAngle(X_AXIS, v.x * stepDt));
    g.quaternion.premultiply(_q.setFromAxisAngle(Y_AXIS, v.y * stepDt));
    g.quaternion.premultiply(_q.setFromAxisAngle(Z_AXIS, v.z * stepDt));

    // share apparent surface velocity with the character (facing + walk cycle)
    moveState.vx = v.z * PLANET_RADIUS;
    moveState.vz = -v.x * PLANET_RADIUS;
    moveState.speed = Math.hypot(moveState.vx, moveState.vz);

    // walking is fresh intent: release stale hovers (R3F only re-checks hover
    // on MOUSE moves, so a landmark rotating out from under a still cursor
    // stays "hovered" forever) and any click/E lock, so the panel follows
    // the closest landmark again.
    if (moveState.speed > 0.35) {
      const st = useWorld.getState();
      if (st.hoveredId) st.setHovered(null);
      if (st.selectedId) st.select(null);
    }

    // the world no longer "breathes" — the scale pulse throbbed against the
    // fixed atmosphere shell and read as flicker; the idle spin carries the life

    // proximity panel updates only matter while exploring
    if (gMode === "explore") {
      let closest: string | null = null;
      let best = Infinity;
      for (const a of anchors) {
        _v.copy(a.local).applyQuaternion(g.quaternion);
        const angle = Math.acos(THREE.MathUtils.clamp(_v.dot(UP), -1, 1));
        if (angle < best) {
          best = angle;
          closest = a.region.id;
        }
      }
      // "near" = closest AND within interaction range
      const nearest = best < NEAR_ANGLE ? closest : null;
      if (nearest !== lastNear.current) {
        lastNear.current = nearest;
        setNear(nearest);
      }
      if (closest !== lastClosest.current) {
        lastClosest.current = closest;
        setClosest(closest);
      }
    } else if (lastNear.current !== null) {
      lastNear.current = null;
      setNear(null);
    }
  });

  return (
    <>
      <group ref={group}>
        {/* the ocean — dark navy, not black. Kept satin, not glossy: a tight
            clearcoat turned the key light and the hero kicker into two
            blown-out white discs that rode next to the player all run */}
        <mesh ref={sphere} receiveShadow>
          <sphereGeometry args={[PLANET_RADIUS, SPHERE_SEG, SPHERE_SEG]} />
          <meshPhysicalMaterial
            color={BIG ? "#ffffff" : "#0a0f1e"}
            map={macro?.color ?? null}
            roughness={BIG ? 0.85 : 0.62}
            metalness={BIG ? 0.2 : 0.4}
            clearcoat={BIG ? 0 : 0.3}
            clearcoatRoughness={0.6}
            reflectivity={0.9}
          />
        </mesh>
        {/* subtle hex-grid shell */}
        {/* big world: triplanar, so the grid has no poles to pinch */}
        {triHex ? (
          <mesh scale={1.0015} material={triHex}>
            <sphereGeometry args={[PLANET_RADIUS, SPHERE_SEG, SPHERE_SEG]} />
          </mesh>
        ) : (
          <mesh scale={1.0015}>
            <sphereGeometry args={[PLANET_RADIUS, SPHERE_SEG, SPHERE_SEG]} />
            <meshBasicMaterial map={hexMap} transparent opacity={0.2} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
        )}
        {/* the ecosystem: all landmarks while exploring; only active powerup
            sites during a survival run */}
        {anchors
          .filter(({ region }) => gameMode === "explore" || activeSites.includes(region.id))
          .map(({ region, local }, i) => (
            <RegionSite
              key={region.id}
              region={region}
              normal={local}
              index={i}
              forceLit={gameMode !== "explore"}
            />
          ))}

        {/* glowing network traces between ecosystem nodes (explore only) */}
        <NetworkLinks radius={PLANET_RADIUS} />

        {/* X1 Ninja Survivors — enemies, shurikens, coins, katanas */}
        <GameLayer planet={group} />

        {BIG && <GroundProps />}
      </group>

      {BIG ? null : <OrbitDust />}

      {/* atmosphere glow (doesn't rotate — it's light, not land) */}
      <mesh scale={BIG ? 1.035 : 1.08}>
        <sphereGeometry args={[PLANET_RADIUS, ATM_SEG, ATM_SEG]} />
        <primitive object={ATMOSPHERE} attach="material" />
      </mesh>
    </>
  );
}

function RegionSite({
  region,
  normal,
  index,
  forceLit = false,
}: {
  region: Region;
  normal: THREE.Vector3;
  index: number;
  /** during a survival run every visible site is a glowing powerup */
  forceLit?: boolean;
}) {
  // lit = the one project the side panel is currently showing
  const panelLit = useWorld(
    (s) => (s.selectedId ?? s.nearId ?? s.hoveredId ?? s.closestId) === region.id,
  );
  const lit = forceLit || panelLit;
  const glow = forceLit ? 1.35 : lit ? 1 : 0.72;
  const select = useWorld((s) => s.select);
  const setHoveredId = useWorld((s) => s.setHovered);
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);
  const site = useRef<THREE.Group>(null);
  const pulse = useRef<THREE.Group>(null);

  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP, normal), [normal]);
  const pos = useMemo(() => normal.clone().multiplyScalar(PLANET_RADIUS * 0.995), [normal]);

  // Sites never move in planet-local space, but three re-composes every
  // object's matrix each frame because the rotating planet dirties the whole
  // subtree. Freeze the static local matrices (~10 objects × 55 sites) —
  // only the pulse group keeps animating. This was explore's missing half
  // of play's frame rate on throttled CPUs.
  useEffect(() => {
    const g = site.current;
    if (!g) return;
    g.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
    // the pulse group stays frozen too — the useFrame below composes it
    // by hand on the rare frames its scale actually changes
  }, []);

  const wasLit = useRef(false);
  useFrame((state) => {
    const g = site.current;
    if (!g) return;

    // occlusion cull: three only frustum-culls, so the far hemisphere's
    // sites were drawn every frame behind the planet — at 55 sites that's
    // hundreds of wasted draw calls. Sites solidly past the horizon skip
    // render + raycast. World direction = local normal × planet rotation
    // (getWorldPosition would force-recompute the parent matrix chain 55×
    // a frame; the parent IS the planet group, so one quaternion is enough).
    _wp.copy(normal).applyQuaternion(g.parent!.quaternion);
    _camN.copy(state.camera.position).normalize();
    const shown = _wp.dot(_camN) > -0.12;
    if (g.visible !== shown) g.visible = shown;
    if (!shown) return;

    // the focused landmark pulses gently — write only while lit (plus one
    // reset write when focus leaves) so 55 idle sites cost nothing
    if (pulse.current && (lit || wasLit.current)) {
      const t = state.clock.elapsedTime;
      pulse.current.scale.setScalar(lit ? 1 + Math.sin(t * 6 + index) * 0.05 : 1);
      pulse.current.updateMatrix(); // frozen subtree — compose by hand
    }
    wasLit.current = lit;
  });

  return (
    <group ref={site} position={pos} quaternion={quat} scale={SITE_SCALE}>
      <group
        onClick={(e) => {
          e.stopPropagation();
          select(region.id);
        }}
        onPointerOver={() => {
          setHovered(true);
          setHoveredId(region.id);
        }}
        onPointerOut={() => {
          setHovered(false);
          setHoveredId(null);
        }}
      >
        <group ref={pulse}>
          {/* ~7 primitives → 2-3 merged draws; the landmark never animates
              internally (the pulse scales this whole group) so it's safe */}
          <MergeStatic>
            <Landmark kind={region.kind} accent={region.accent} />
          </MergeStatic>
        </group>
        {/* glowing circular project pad — soft radial landing zone */}
        <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.42, 0.42]} />
          <meshBasicMaterial
            map={getSitePadTexture()}
            color={region.accent}
            transparent
            opacity={(lit ? 0.45 : 0.18) * glow}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh position={[0, 0.009, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.16, 0.2, 48]} />
          <meshBasicMaterial
            map={getSiteRingTexture()}
            color={region.accent}
            transparent
            opacity={(lit ? 0.7 : 0.3) * glow}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
        {/* generous invisible hit target */}
        <mesh position={[0, 0.18, 0]} visible={false}>
          <sphereGeometry args={[0.24, 8, 8]} />
        </mesh>
      </group>
    </group>
  );
}
