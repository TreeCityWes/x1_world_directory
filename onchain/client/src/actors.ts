/** Everyone on the field: the hero, the shadow, the crowd, and the halves of the crowd. */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { bent, shared } from "./world.ts";

export type Cast = Record<string, THREE.BufferGeometry>;
export async function loadCast(url: string): Promise<Cast> {
  const { scene } = await new GLTFLoader().loadAsync(url),
    cast: Cast = {};
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) cast[m.name] = m.geometry.applyMatrix4(m.matrixWorld);
  });
  return cast;
}
export const KINDS = ["grunt", "runner", "archer", "brute", "bomber"] as const;
export const HEIGHT = [1.1, 1.1, 1.6, 2.4, 1.2, 1.6];

const RIM = /* glsl */ `
  float glow = 1. - vColor.a; totalEmissiveRadiance += vColor.rgb * glow * uGlow;
  float rim = pow(1. - clamp(dot(normalize(vViewPosition), normalize(vNormal)), 0., 1.), uEdge);
  totalEmissiveRadiance += uRim * rim * (.35 + .65 * clamp(vNormal.y * .5 + .6, 0., 1.));`;

/** Vertex-coloured, softly rim-lit. Alpha carries glow. */
export function actorMaterial(rim: THREE.ColorRepresentation, rimPower: number, glow = 2.4) {
  const u = {
    uEdge: { value: 4.2 },
    uRim: { value: new THREE.Color(rim).multiplyScalar(rimPower) },
    uGlow: { value: glow },
    uFlash: { value: 0 },
    uTint: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const m = bent(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.79 }), (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform vec3 uRim; uniform float uGlow, uFlash, uEdge; uniform vec4 uTint;",
      )
      .replace(
        "#include <color_fragment>",
        "#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uTint.rgb, uTint.a * vColor.a);",
      )
      .replace(
        "#include <emissivemap_fragment>",
        `${RIM}\n totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(2.2), uFlash);`,
      );
  });
  return Object.assign(m, { u });
}

/** Crowd material: per-instance flash, wind-up heat and rise out of the ground. */
function crowdMaterial() {
  return bent(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), (s) => {
    Object.assign(s.uniforms, {
      uEdge: { value: 3.4 },
      uRim: { value: new THREE.Color(1.35, 0.31, 0.09) },
      uGlow: { value: 3.4 },
    });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aFx; varying vec4 vFx; varying vec3 vL;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFx = aFx; vL = position;");
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec4 vFx; varying vec3 vL; uniform vec3 uRim; uniform float uGlow, uEdge; uniform float uTime;",
      )
      .replace(
        "#include <emissivemap_fragment>",
        `${RIM}
        totalEmissiveRadiance += vec3(2.6, .32, .06) * vFx.y * (.22 + rim * 1.6 + .25 * sin(uTime * 34.));
        float edge = vFx.z * 2.9 - vL.y; if (edge < 0.) discard; totalEmissiveRadiance += vec3(2.4, .35, .1) * smoothstep(.22, 0., edge) * step(vFx.z, .98);
        totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(2.4, 2.3, 2.1), vFx.x);`,
      );
  });
}

/** Corpse material: clipped by a plane, molten along the cut. */
function halfMaterial() {
  return bent(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }),
    (s) => {
      Object.assign(s.uniforms, {
        uEdge: { value: 2.4 },
        uRim: { value: new THREE.Color(1.3, 0.3, 0.12) },
        uGlow: { value: 2 },
      });
      s.vertexShader = s.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nattribute vec4 aCut; attribute float aAge; varying vec4 vC; varying float vA; varying vec3 vL;",
        )
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvC = aCut; vA = aAge; vL = position;");
      s.fragmentShader = s.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>\nvarying vec4 vC; varying float vA; varying vec3 vL; uniform vec3 uRim; uniform float uGlow, uEdge;
      float hh(vec3 p){ return fract(sin(dot(floor(p * 11.), vec3(12.98, 78.23, 37.71))) * 43758.54); }`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `float cd = dot(vL, vC.xyz) - vC.w; if (cd < 0.) discard;
        float q = hh(vL) - (vA * 1.5 - .5); if (q < 0.) discard; ${RIM}
        totalEmissiveRadiance += (gl_FrontFacing ? vec3(3.4, 1.25, .35) * smoothstep(.1, 0., cd) : vec3(2.6, .55, .12)) * (1. - vA);
        totalEmissiveRadiance += vec3(3., .7, .15) * smoothstep(.12, 0., q) * step(.3, vA);`,
        );
    },
  );
}

type Half = {
  on: boolean;
  k: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  rz: number;
  wx: number;
  wz: number;
  yaw: number;
  age: number;
  life: number;
  s: number;
  cut: [number, number, number, number];
};

export class Crowd {
  private readonly o = new THREE.Object3D();
  private readonly live: THREE.InstancedMesh[] = [];
  private readonly fx: THREE.InstancedBufferAttribute[] = [];
  private readonly n = [0, 0, 0, 0, 0];
  private readonly half: THREE.InstancedMesh[] = [];
  private readonly cut: THREE.InstancedBufferAttribute[] = [];
  private readonly age: THREE.InstancedBufferAttribute[] = [];
  private readonly halves: Half[] = [];
  private next = 0;
  constructor(scene: THREE.Scene, cast: Cast) {
    const mat = crowdMaterial(),
      hm = halfMaterial();
    KINDS.forEach((k) => {
      const g = cast[k].clone(),
        fx = new THREE.InstancedBufferAttribute(new Float32Array(96 * 4), 4);
      g.setAttribute("aFx", fx);
      this.fx.push(fx);
      const m = new THREE.InstancedMesh(g, mat, 96);
      m.castShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      this.live.push(m);
      scene.add(m);
      const g2 = cast[k].clone(),
        c = new THREE.InstancedBufferAttribute(new Float32Array(64 * 4), 4),
        a = new THREE.InstancedBufferAttribute(new Float32Array(64), 1);
      g2.setAttribute("aCut", c);
      g2.setAttribute("aAge", a);
      this.cut.push(c);
      this.age.push(a);
      const h = new THREE.InstancedMesh(g2, hm, 64);
      h.frustumCulled = false;
      h.count = 0;
      this.half.push(h);
      scene.add(h);
    });
    for (let i = 0; i < 96; i++) this.halves.push({ on: false } as Half);
  }
  begin() {
    this.n.fill(0);
  }
  put(
    k: number,
    x: number,
    z: number,
    y: number,
    yaw: number,
    lean: number,
    roll: number,
    sx: number,
    sy: number,
    flash: number,
    heat: number,
    rise: number,
  ) {
    const i = this.n[k]++,
      o = this.o;
    o.position.set(x, y, z);
    o.rotation.set(lean, yaw, roll, "YXZ");
    o.scale.set(sx, sy, sx);
    o.updateMatrix();
    this.live[k].setMatrixAt(i, o.matrix);
    this.fx[k].setXYZW(i, flash, heat, rise, 0);
  }
  /** Split one body in two along the blade's path. */
  sever(k: number, x: number, z: number, yaw: number, dx: number, dz: number, power: number) {
    const tilt = (Math.random() - 0.5) * 1.3,
      h = HEIGHT[k] * (0.42 + Math.random() * 0.2),
      nx = Math.sin(tilt),
      ny = Math.cos(tilt),
      big = k === 3 ? 0.6 : 1;
    for (const s of [1, -1]) {
      const v = 2 + Math.random() * 2.5 + power * 4;
      this.halves[(this.next = (this.next + 1) % 96)] = {
        on: true,
        k,
        x,
        y: 0,
        z,
        yaw,
        age: 0,
        life: s > 0 ? 0.85 : 0.6,
        s: 1,
        vx: (dx * v + (Math.random() - 0.5) * 2) * (s > 0 ? 1 : 0.3) * big,
        vy: s > 0 ? (3.6 + Math.random() * 2.6) * big : 0.4,
        vz: (dz * v + (Math.random() - 0.5) * 2) * (s > 0 ? 1 : 0.3) * big,
        rx: 0,
        rz: 0,
        wx: (Math.random() - 0.3) * (s > 0 ? 9 : 2) * big,
        wz: (Math.random() - 0.5) * (s > 0 ? 9 : 2.4) * big,
        cut: [nx * s, ny * s, 0, h * ny * s],
      };
    }
  }
  end(dt: number) {
    KINDS.forEach((_, k) => {
      this.live[k].count = this.n[k];
      this.live[k].instanceMatrix.needsUpdate = true;
      this.fx[k].needsUpdate = true;
    });
    const c = [0, 0, 0, 0, 0],
      o = this.o;
    for (const h of this.halves) {
      if (!h.on) continue;
      h.age += dt / h.life;
      if (h.age >= 1) {
        h.on = false;
        continue;
      }
      h.vy -= 17 * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.z += h.vz * dt;
      h.rx += h.wx * dt;
      h.rz += h.wz * dt;
      if (h.y < -0.1) {
        h.y = -0.1;
        h.vy *= -0.25;
        h.vx *= 0.6;
        h.vz *= 0.6;
        h.wx *= 0.5;
        h.wz *= 0.5;
      }
      const i = c[h.k];
      if (i >= 64) continue;
      c[h.k]++;
      o.position.set(h.x, h.y, h.z);
      o.rotation.set(h.rx, h.yaw, h.rz, "YXZ");
      o.scale.setScalar(1);
      o.updateMatrix();
      this.half[h.k].setMatrixAt(i, o.matrix);
      this.cut[h.k].setXYZW(i, ...h.cut);
      this.age[h.k].setX(i, h.age);
    }
    KINDS.forEach((_, k) => {
      this.half[k].count = c[k];
      if (c[k]) {
        this.half[k].instanceMatrix.needsUpdate = true;
        this.cut[k].needsUpdate = true;
        this.age[k].needsUpdate = true;
      }
    });
  }
}

/** A strip of cloth that trails behind a point. */
class Scarf {
  readonly mesh: THREE.Mesh;
  private readonly p: THREE.Vector3[] = [];
  private readonly q: THREE.Vector3[] = [];
  private readonly pos: THREE.BufferAttribute;
  constructor(
    color: number,
    private readonly N = 15,
    private readonly seg = 0.15,
    private readonly off = 0,
  ) {
    for (let i = 0; i < N; i++) {
      this.p.push(new THREE.Vector3(0, 1.2, -i * seg));
      this.q.push(this.p[i].clone());
    }
    const g = new THREE.BufferGeometry(),
      idx: number[] = [],
      uv: number[] = [];
    for (let i = 0; i < N; i++) {
      uv.push(i / (N - 1), 0, i / (N - 1), 1);
      if (i < N - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    this.pos = new THREE.BufferAttribute(new Float32Array(N * 6), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.pos);
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = bent(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }), (s) => {
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vS;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvS = uv;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vS;")
        .replace(
          "#include <color_fragment>",
          "diffuseColor.rgb *= mix(1.35, .5, vS.x) * (.72 + .4 * smoothstep(.0, .5, abs(vS.y - .5) * 1.6));",
        );
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }
  reset(x: number, y: number, z: number) {
    this.p.forEach((p, i) => {
      p.set(x, y - i * 0.03, z - i * this.seg);
      this.q[i].copy(p);
    });
  }
  update(dt: number, ax: number, ay: number, az: number, bx: number, bz: number) {
    const t = shared.uTime.value,
      d = new THREE.Vector3(),
      k = Math.min(dt, 0.033);
    this.p[0].set(ax, ay, az);
    for (let i = 1; i < this.N; i++) {
      const p = this.p[i],
        q = this.q[i],
        f = i / this.N;
      d.subVectors(p, q).multiplyScalar(0.9);
      q.copy(p);
      p.add(d);
      p.x += (bx * 2.4 + Math.sin(t * 5.2 + i * 0.7 + this.off) * 1.5 * f + 1.1) * k * 0.5 * (1.2 - f);
      p.z += (bz * 2.4 + Math.cos(t * 4.3 + i * 0.8 + this.off) * 1.2 * f) * k * 0.5 * (1.2 - f);
      p.y += (-2.4 + Math.sin(t * 6.4 + i * 0.9 + this.off) * 2.2) * k * 0.28;
    }
    for (let it = 0; it < 4; it++)
      for (let i = 1; i < this.N; i++) {
        const a = this.p[i - 1],
          b = this.p[i];
        d.subVectors(b, a);
        const l = d.length() || 1;
        d.multiplyScalar(this.seg / l);
        b.copy(a).add(d);
        if (b.y < 0.12) b.y = 0.12;
      }
    const v = new THREE.Vector3(),
      up = new THREE.Vector3(0, 0.55, 0.83),
      arr = this.pos.array as Float32Array;
    for (let i = 0; i < this.N; i++) {
      const a = this.p[Math.max(0, i - 1)],
        b = this.p[Math.min(this.N - 1, i + 1)],
        p = this.p[i],
        w = 0.075 + 0.075 * Math.sin(Math.min(1, (i / this.N) * 1.6) * Math.PI * 0.5);
      v.subVectors(b, a)
        .cross(up)
        .normalize()
        .multiplyScalar(w)
        .add(d.set(0, w * 0.5, 0));
      arr.set([p.x + v.x, p.y + v.y, p.z + v.z, p.x - v.x, p.y - v.y, p.z - v.z], i * 6);
    }
    this.pos.needsUpdate = true;
  }
}

export type Pose = {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  dash: number;
  slash: number;
  wind: number;
  down: number;
  hop: number;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** One articulated ninja. The shadow boss is the same rig in darker colours. */
export class Ninja {
  readonly root = new THREE.Group();
  readonly mat: ReturnType<typeof actorMaterial>;
  private readonly lean = new THREE.Group();
  private readonly part: Record<string, THREE.Object3D> = {};
  private readonly scarves: Scarf[];
  private phase = 0;
  private lx = 0;
  private lz = 0;
  private side = 1;
  constructor(scene: THREE.Scene, cast: Cast, shadow = false) {
    this.mat = shadow ? actorMaterial(0xff3a20, 2.4, 3) : actorMaterial(0x9fdcff, 0.47, 0.85);
    if (shadow) this.mat.u.uTint.value.set(0.004, 0.003, 0.012, 0.93);
    const add = (n: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(cast[n], this.mat);
      m.castShadow = m.receiveShadow = true;
      m.position.set(x, y, z);
      parent.add(m);
      this.part[n] = m;
      return m;
    };
    this.lean.position.y = 0.42;
    this.root.add(this.lean);
    add("h_body", this.lean, 0, 0, 0);
    add("h_head", this.lean, 0, 0.64, 0);
    add("h_armL", this.lean, 0.3, 0.56, 0);
    add("h_sword", add("h_armR", this.lean, -0.3, 0.56, 0), -0.02, -0.38, 0.03);
    add("h_legL", this.root, 0.13, 0.42, 0);
    add("h_legR", this.root, -0.13, 0.42, 0);
    this.root.scale.setScalar(1.16);
    this.scarves = [
      new Scarf(shadow ? 0xff3318 : 0x58c8ff),
      new Scarf(shadow ? 0xc81a10 : 0x2f9be8, 12, 0.14, 2.1),
    ];
    scene.add(this.root, ...this.scarves.map((s) => s.mesh));
  }
  set visible(v: boolean) {
    this.root.visible = v;
    for (const s of this.scarves) s.mesh.visible = v;
  }
  get visible() {
    return this.root.visible;
  }
  place(x: number, z: number) {
    this.lx = x;
    this.lz = z;
    this.scarves.forEach((s) => s.reset(x, 1.2, z));
  }
  /** Swap which way the next cut travels, so chained dashes alternate. */
  flip() {
    this.side = -this.side;
  }
  tip(out: THREE.Vector3) {
    return this.part.h_sword.localToWorld(out.set(0, 0.1, 1.4));
  }
  update(dt: number, p: Pose) {
    const r = this.root,
      P = this.part,
      run = Math.min(1, p.speed / 5),
      t = shared.uTime.value;
    this.phase += dt * (3 + p.speed * 2.1);
    let dy = p.yaw - r.rotation.y;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    r.rotation.y += dy * Math.min(1, dt * (p.dash > 0 ? 60 : 18));
    const s = Math.sin(this.phase),
      c = Math.cos(this.phase),
      idle = Math.sin(t * 2.4) * 0.02,
      d = p.dash;
    r.position.set(p.x, p.hop + Math.abs(c) * 0.07 * run * (1 - d), p.z);
    r.rotation.z = lerp(0, 1.45, p.down);
    r.position.y += p.down * 0.2;
    this.lean.rotation.x = lerp(lerp(0.06 + idle, 0.34, run), 1.02, d) - p.wind * 0.35;
    this.lean.rotation.z = -dy * 0.12 * run;
    this.lean.position.y = 0.42 - d * 0.1 - p.wind * 0.1;
    this.lean.scale.set(1, 1 + idle, 1);
    P.h_head.rotation.x = -this.lean.rotation.x * 0.8;
    P.h_head.rotation.y = Math.sin(t * 0.9) * 0.12 * (1 - run);
    P.h_legL.rotation.x = lerp(s * 0.95 * run, 0.9, d);
    P.h_legR.rotation.x = lerp(-s * 0.95 * run, -0.5, d);
    P.h_armL.rotation.set(lerp(-s * 0.5 * run, 1.9, d), 0, lerp(0.16, 0.5, d));
    // sword arm: rests low behind, sweeps flat across on a cut
    const k = p.slash,
      e = 1 - (1 - k) ** 3,
      on = k > 0 && k < 1 ? 1 : 0,
      sw = this.side;
    const arm = P.h_armR.rotation,
      swd = P.h_sword.rotation;
    if (on) {
      arm.set(-1.45, 0, lerp(-1.5, 1.35, e) * sw);
      swd.set(1.35, 0, 0);
      this.lean.rotation.y = lerp(0.8, -0.7, e) * sw;
    } else {
      arm.x += (lerp(0.35 + s * 0.35 * run, 1.2, d) - p.wind * 2.6 - arm.x) * Math.min(1, dt * 16);
      arm.y = 0;
      arm.z += (-0.28 - arm.z) * Math.min(1, dt * 14);
      swd.x += (0.5 + p.wind * 1.1 - swd.x) * Math.min(1, dt * 14);
      swd.y += (-0.68 * (1 - d) - swd.y) * Math.min(1, dt * 14);
      this.lean.rotation.y *= Math.exp(-dt * 14);
    }
    r.updateMatrixWorld(true);
    const n = new THREE.Vector3(0, 0.02, -0.3);
    P.h_head.localToWorld(n);
    const vx = (p.x - this.lx) / Math.max(dt, 1e-3),
      vz = (p.z - this.lz) / Math.max(dt, 1e-3);
    this.lx = p.x;
    this.lz = p.z;
    this.scarves.forEach((f, i) =>
      f.update(
        dt,
        n.x + (i ? 0.05 : -0.05),
        n.y,
        n.z,
        -vx * 0.12 - Math.sin(p.yaw) * 0.5,
        -vz * 0.12 - Math.cos(p.yaw) * 0.5,
      ),
    );
  }
  /** Bake the current pose for an after-image. */
  meshes() {
    const out: [THREE.BufferGeometry, THREE.Matrix4][] = [];
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) out.push([m.geometry, m.matrixWorld]);
    });
    return out;
  }
}

/** Fading copies of a ninja left along a dash. */
export class Ghosts {
  private readonly pool: { mats: THREE.ShaderMaterial; g: THREE.Group; age: number }[] = [];
  private i = 0;
  constructor(scene: THREE.Scene, cast: Cast) {
    for (let n = 0; n < 12; n++) {
      const mats = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { ...shared, uA: { value: 0 }, uC: { value: new THREE.Color() } },
        vertexShader:
          "uniform vec2 uFocus, uHero; uniform float uBend; varying vec3 vN, vV; varying float vFade; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vFade = smoothstep(.45, 1.85, distance(w.xz, uHero)); vec2 d = w.xz - uFocus; w.y -= dot(d, d) * uBend; vec4 v = viewMatrix * w; vN = normalize(mat3(viewMatrix * modelMatrix) * normal); vV = -v.xyz; gl_Position = projectionMatrix * v; }",
        fragmentShader:
          "uniform float uA; uniform vec3 uC; varying float vFade; varying vec3 vN, vV; void main(){ float f = pow(1. - abs(dot(normalize(vN), normalize(vV))), 1.6); gl_FragColor = vec4(uC * (f * 1.08 + .06) * uA * vFade, 1.); }",
      });
      const g = new THREE.Group();
      g.visible = false;
      for (const k of ["h_body", "h_head", "h_armL", "h_armR", "h_sword", "h_legL", "h_legR"]) {
        const m = new THREE.Mesh(cast[k], mats);
        m.matrixAutoUpdate = false;
        m.frustumCulled = false;
        g.add(m);
      }
      scene.add(g);
      this.pool.push({ mats, g, age: 1 });
    }
  }
  drop(who: Ninja, color: number) {
    const p = this.pool[(this.i = (this.i + 1) % this.pool.length)],
      src = who.meshes();
    p.age = 0;
    p.g.visible = true;
    p.mats.uniforms.uC.value.set(color);
    p.g.children.forEach((c) => {
      const s = src.find((q) => q[0] === (c as THREE.Mesh).geometry);
      if (s) {
        c.matrix.copy(s[1]);
        c.matrixWorldNeedsUpdate = true;
      }
    });
  }
  update(dt: number) {
    for (const p of this.pool) {
      if (!p.g.visible) continue;
      p.age += dt * 3.4;
      if (p.age >= 1) p.g.visible = false;
      p.mats.uniforms.uA.value = (1 - p.age) ** 1.5;
    }
  }
}
