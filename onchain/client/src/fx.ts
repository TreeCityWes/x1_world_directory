/** Sparks, ink, slashes, warnings and thrown steel. All pooled, all instanced. */
import * as THREE from "three";
import { bendGLSL, shared } from "./world.ts";

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  return g;
};
const attr = (g: THREE.InstancedBufferGeometry, n: string, count: number, size: number) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};
/** Premultiplied output: alpha 0 adds light, alpha 1 covers. One material does both. */
const PRE = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;
const NOISE = `float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`;

export const SPARK = 0,
  INK = 1,
  BLADE = 2,
  GLOW = 3;
export class Particles {
  private readonly a: THREE.InstancedBufferAttribute;
  private readonly b: THREE.InstancedBufferAttribute;
  private readonly c: THREE.InstancedBufferAttribute;
  private readonly d: THREE.InstancedBufferAttribute;
  private i = 0;
  private dirty = false;
  constructor(
    scene: THREE.Scene,
    private readonly N = 1800,
  ) {
    const g = quad();
    this.a = attr(g, "a", N, 4);
    this.b = attr(g, "b", N, 4);
    this.c = attr(g, "c", N, 4);
    this.d = attr(g, "d", N, 2);
    g.instanceCount = N;
    for (let i = 0; i < N; i++) this.a.setW(i, -99);
    const m = new THREE.ShaderMaterial({
      ...PRE,
      uniforms: shared,
      vertexShader: /* glsl */ `attribute vec4 a, b, c; attribute vec2 d; uniform vec2 uHero; varying vec2 vU; varying vec4 vC; varying vec2 vK; ${bendGLSL}
      void main(){ float t = uTime - a.w, k = t / b.w; if (k < 0. || k > 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
        float ty = d.y; float drag = ty == 1. ? 3.2 : ty == 2. ? 2.6 : ty == 3. ? .6 : 3.6; float e = (1. - exp(-drag * t)) / drag;
        vec3 v = b.xyz, p = a.xyz + v * e; float grav = ty == 0. ? -5. : ty == 1. ? .7 : ty == 2. ? -2.6 : .5; p.y += grav * t * t * .5; p.y = max(p.y, .06);
        if (ty == 2.) p.xz += .25 * vec2(sin(t * 7. + a.x * 9.), cos(t * 6. + a.z * 9.)) * k;
        vec4 w = viewMatrix * bendWorld(vec4(p, 1.)); vec3 nv = v * exp(-drag * t); nv.y += grav * t; vec2 sv = (viewMatrix * vec4(nv, 0.)).xy;
        float s = d.x; vec2 q = position.xy;
        if (ty == 0.) { float l = length(sv); vec2 u = l > .01 ? sv / l : vec2(1., 0.); s *= 1. - k * k; q = u * q.x * (s + l * .035) + vec2(-u.y, u.x) * q.y * s * .55; }
        else if (ty == 2.) { float r = t * 9. + a.x * 20.; q = mat2(cos(r), sin(r), -sin(r), cos(r)) * (q * vec2(s * 2.4, s * .5 * (.3 + abs(cos(r * 1.7))))); }
        else if (ty == 1.) q *= s * (.45 + 1.15 * sqrt(k)); else q *= s * (1. - k) ;
        w.xy += q; vU = position.xy; vC = c * mix(.18,1.,smoothstep(.32,1.28,distance(p.xz,uHero))); vK = vec2(k, ty + .5 * fract(a.x * 7.3)); gl_Position = projectionMatrix * w; }`,
      fragmentShader: /* glsl */ `varying vec2 vU; varying vec4 vC; varying vec2 vK; ${NOISE}
      void main(){ float r = length(vU), k = vK.x, ty = floor(vK.y), f;
        if (ty == 1.) { float n = vn(vU * 2.3 + vK.y * 40.); f = smoothstep(1., .35, r + n * .75 * (.4 + k)) * (1. - k) * (1. - k); gl_FragColor = vec4(vC.rgb * f, f * vC.a); }
        else if (ty == 2.) { f = (1. - k * k) * step(r, 1.4); gl_FragColor = vec4(vC.rgb * f, f * vC.a); }
        else { f = smoothstep(1., 0., r); f *= f; gl_FragColor = vec4(vC.rgb * .73 * f * (1. - k), vC.a * f); } }`,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    scene.add(mesh);
  }
  /** r,g,b are HDR. cover 0 = light, 1 = paint. */
  add(
    type: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
    cover = 0,
  ) {
    const i = (this.i = (this.i + 1) % this.N);
    this.a.setXYZW(i, x, y, z, shared.uTime.value);
    this.b.setXYZW(i, vx, vy, vz, life);
    this.c.setXYZW(i, r, g, b, cover);
    this.d.setXY(i, size, type);
    this.dirty = true;
  }
  flush() {
    if (this.dirty) {
      for (const a of [this.a, this.b, this.c, this.d]) a.needsUpdate = true;
      this.dirty = false;
    }
  }
}

/** Flat shapes just above the ground. type 0 slash streak, 1 crescent, 2 shock ring, 3 warning disc, 4 warning lane, 5 bolt, 6 charge ring, 7 pool */
type Flat = {
  on: boolean;
  type: number;
  x: number;
  z: number;
  y: number;
  ang: number;
  len: number;
  wid: number;
  age: number;
  life: number;
  r: number;
  g: number;
  b: number;
  p: number;
};
export class Flats {
  private readonly list: Flat[] = [];
  private i = 0;
  private extra: Flat[] = [];
  private readonly a: THREE.InstancedBufferAttribute;
  private readonly b: THREE.InstancedBufferAttribute;
  private readonly c: THREE.InstancedBufferAttribute;
  private readonly g: THREE.InstancedBufferGeometry;
  constructor(
    scene: THREE.Scene,
    private readonly N = 160,
  ) {
    const g = (this.g = new THREE.InstancedBufferGeometry());
    const grid = new THREE.PlaneGeometry(2, 2, 14, 14);
    g.setAttribute("position", grid.getAttribute("position"));
    g.setIndex(grid.getIndex());
    this.a = attr(g, "a", N, 4);
    this.b = attr(g, "b", N, 4);
    this.c = attr(g, "c", N, 4);
    const m = new THREE.ShaderMaterial({
      ...PRE,
      side: THREE.DoubleSide,
      uniforms: shared,
      vertexShader: /* glsl */ `attribute vec4 a, b, c; varying vec2 vU; varying vec4 vC; varying vec4 vB; uniform vec2 uHero; varying vec2 vRelative; ${bendGLSL}
      void main(){ float co = cos(a.w), si = sin(a.w); vec2 q = position.xy * b.xy; vec3 p = vec3(a.x + q.x * co - q.y * si, a.y, a.z + q.x * si + q.y * co); vU = position.xy; vC = c; vB = b; vRelative=p.xz-uHero; gl_Position = projectionMatrix * viewMatrix * bendWorld(vec4(p, 1.)); }`,
      fragmentShader: /* glsl */ `varying vec2 vU; varying vec4 vC; varying vec4 vB; varying vec2 vRelative; uniform float uTime; ${NOISE}
      void main(){ float ty = floor(vB.z + .01), k = vC.w, r = length(vU); vec3 col = vC.rgb; float f = 0., cov = 0.;
        if (ty == 0.) { float u = vU.x * .5 + .5, w = sin(min(1., u * 1.12) * 2.9) * .9 + .1; float y = abs(vU.y) / max(.02, w * (1. - k * .75)); float tail = smoothstep(k * 1.25 - .25, k * 1.25 + .25, u);
          float st = vn(vec2(u * 3., vU.y * 16. + 3.)); f = smoothstep(1., .2, y) * tail * (.3 + .7 * st) * .8 + (1. - smoothstep(.02,.105,y)) * tail * 1.3; f *= 1. - k * k; col = mix(col, vec3(.85, 1.45, 1.85), 1. - smoothstep(0.,.135,y)); }
        else if (ty == 1.) { float an = atan(vU.y, vU.x), sw = k * 1.5, aa = abs(an) / 2.7; float band = smoothstep(.52 + .4 * aa, .93, r) * smoothstep(1., .95, r); float st = vn(vec2(r * 19., an * 1.4)); f = band * smoothstep(1., .4, aa) * smoothstep(1., .55, sw * .7) * (.4 + 1.3 * st) + smoothstep(.05, 0., abs(r - .94)) * smoothstep(1., .2, aa) * 1.6; f *= (1. - k) * (1. - k); }
        else if (ty == 2.) { float R = 1. - pow(1. - k, 3.); f = smoothstep(.16 * (1. - k) + .02, 0., abs(r - R * .95)) * (1. - k) * 2.2 + smoothstep(R, R * .4, r) * .12 * (1. - k); }
        else if (ty == 3.) {
          // Safe outside the perimeter. The inner disc reaches it on impact.
          if (r > 1.) discard;
          float rim = smoothstep(.93,.975,r);
          float front = 1. - smoothstep(.012,.05,abs(r-k));
          float spoke = step(.85,fract(atan(vU.y,vU.x)*1.90986+.5))*smoothstep(.8,.84,r);
          float fill = 1. - smoothstep(k-.02,k+.02,r);
          f = .08 + .25*fill + .95*rim + .64*front + .65*spoke;
          cov = .53 + .29*rim;
          col += vec3(.18,.55,.12)*smoothstep(.7,1.,k)*(front+rim);
        }
        else if (ty == 4.) {
          // Preserve the simulation's rounded lunge ends. Sweep toward the tip.
          float u = vU.x*.5+.5, cap = vB.w;
          float dist = length(vec2(max(0.,abs(vU.x)*vB.x-vB.x+cap), vU.y*vB.y))/vB.y;
          if (dist > 1.) discard;
          float rim = smoothstep(.80,.96,dist);
          float mark = abs(fract(u*vB.x*.82-abs(vU.y)*.36)-.5);
          float arrows = 1. - smoothstep(.075,.12,mark);
          float filled = 1. - smoothstep(k-.018,k+.018,u);
          float front = 1. - smoothstep(.004,.023,abs(u-k));
          f = .08 + .81*rim + .17*filled + arrows*(.10+.36*filled) + .76*front;
          cov = .56+.3*rim;
          col += vec3(.2,.55,.13)*smoothstep(.68,1.,k)*(front+rim);
        }
        else if (ty == 5.) { float n = (vn(vec2(vU.x * 5. + vC.r, floor(uTime * 40.))) - .5) * 1.4 * (1. - vU.x * vU.x); f = smoothstep(.22, 0., abs(vU.y - n)) * 2.8 + smoothstep(.8, 0., abs(vU.y - n)) * .35; f *= 1. - k; }
        else if (ty == 6.) { float an = fract(atan(vU.x, -vU.y) / 6.2832 + .5), n = vB.w, seg = an * n, id = floor(seg), q = fract(seg); float gap = step(.06, q) * step(q, .94); float ring = smoothstep(.09, .05, abs(r - .88)); float full = step(id + 1., k + .001), part = step(id, k) * step(q, fract(k)); f = ring * gap * (.16 + full * 1.7 + (1. - full) * part * .55); cov = ring * gap * .25; }
        else { float n = vn(vU * 3. + 9.); f = 0.; cov = smoothstep(1., .5, r + n * .5) * (1. - k) * .8; col = vec3(0.); }
        if(ty < 3. || ty == 5.) f *= mix(.27,1.,smoothstep(.24,1.38,length(vRelative)));
        gl_FragColor = vec4(col * f, cov); }`,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    scene.add(mesh);
    for (let i = 0; i < 96; i++) this.list.push({ on: false } as Flat);
  }
  /** A shape that plays out on its own. */
  play(
    type: number,
    x: number,
    z: number,
    ang: number,
    len: number,
    wid: number,
    life: number,
    r: number,
    g: number,
    b: number,
    y = 0.5,
  ) {
    const f = this.list[(this.i = (this.i + 1) % this.list.length)];
    Object.assign(f, { on: true, type, x, z, y, ang, len, wid, age: 0, life, r, g, b, p: 0 });
    return f;
  }
  /** A shape for this frame only. */
  show(
    type: number,
    x: number,
    z: number,
    ang: number,
    len: number,
    wid: number,
    k: number,
    r: number,
    g: number,
    b: number,
    y = 0.14,
    p = 0,
  ) {
    this.extra.push({ on: true, type, x, z, y, ang, len, wid, age: k, life: 1, r, g, b, p });
  }
  line(
    type: number,
    ax: number,
    az: number,
    bx: number,
    bz: number,
    wid: number,
    life: number,
    r: number,
    g: number,
    b: number,
    y: number,
  ) {
    return this.play(
      type,
      (ax + bx) / 2,
      (az + bz) / 2,
      Math.atan2(bz - az, bx - ax),
      Math.hypot(bx - ax, bz - az) / 2,
      wid,
      life,
      r,
      g,
      b,
      y,
    );
  }
  update(dt: number) {
    let n = 0;
    const put = (f: Flat) => {
      if (n >= this.N) return;
      this.a.setXYZW(n, f.x, f.y, f.z, f.ang);
      this.b.setXYZW(n, f.len, f.wid, f.type, f.p);
      this.c.setXYZW(n, f.r, f.g, f.b, f.age);
      n++;
    };
    for (const f of this.extra) put(f);
    this.extra.length = 0;
    for (const f of this.list) {
      if (!f.on) continue;
      f.age += dt / f.life;
      if (f.age >= 1) {
        f.on = false;
        continue;
      }
      put(f);
    }
    this.g.instanceCount = n;
    this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
  }
}

/** Shuriken, orbiting blades and enemy shots. */
export class Steel {
  private readonly star: THREE.InstancedMesh;
  private readonly orb: THREE.InstancedMesh;
  private readonly o = new THREE.Object3D();
  private s = 0;
  private b = 0;
  constructor(scene: THREE.Scene) {
    const sh = new THREE.Shape();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4,
        r = i % 2 ? 0.1 : 0.34;
      if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else sh.moveTo(r, 0);
    }
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: false }).rotateX(-Math.PI / 2);
    const mk = (geo: THREE.BufferGeometry, n: number, frag: string) => {
      const m = new THREE.ShaderMaterial({
        uniforms: shared,
        vertexShader: `varying vec3 vN, vV; ${bendGLSL} void main(){ vec4 w = bendWorld(instanceMatrix * vec4(position, 1.)); vec4 v = viewMatrix * w; vN = normalize(mat3(viewMatrix) * mat3(instanceMatrix) * normal); vV = normalize(-v.xyz); gl_Position = projectionMatrix * v; }`,
        fragmentShader: `varying vec3 vN, vV; uniform float uTime; void main(){ float f = clamp(dot(vN, vV), 0., 1.); ${frag} }`,
      });
      const im = new THREE.InstancedMesh(geo, m, n);
      im.frustumCulled = false;
      im.castShadow = true;
      scene.add(im);
      return im;
    };
    this.star = mk(g, 40, "gl_FragColor = vec4(vec3(.5, .82, 1.1) * (.35 + .9 * f), 1.);");
    this.orb = mk(
      new THREE.IcosahedronGeometry(0.27, 3),
      24,
      "gl_FragColor = vec4(mix(vec3(2.6, .28, .06), vec3(3., 2.5, 1.9), smoothstep(.55, .8, f)), 1.);",
    );
  }
  begin() {
    this.s = this.b = 0;
  }
  blade(x: number, z: number, y: number, spin: number, scale = 1) {
    if (this.s >= 40) return;
    const o = this.o;
    o.position.set(x, y, z);
    o.rotation.set(0.25, spin, 0);
    o.scale.setScalar(scale);
    o.updateMatrix();
    this.star.setMatrixAt(this.s++, o.matrix);
  }
  shot(x: number, z: number) {
    if (this.b >= 24) return;
    const o = this.o;
    o.position.set(x, 0.75, z);
    o.rotation.set(0, 0, 0);
    o.scale.setScalar(1 + 0.14 * Math.sin(shared.uTime.value * 24 + x));
    o.updateMatrix();
    this.orb.setMatrixAt(this.b++, o.matrix);
  }
  end() {
    this.star.count = this.s;
    this.orb.count = this.b;
    this.star.instanceMatrix.needsUpdate = this.orb.instanceMatrix.needsUpdate = true;
  }
}
