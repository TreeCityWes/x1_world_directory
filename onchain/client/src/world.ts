/** The stage: renderer, light, curved ground, living grass, sky and the final grade. */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

export const ARENA = 20;
/** Uniforms every material shares. */
export const shared = {
  uTime: { value: 0 },
  uFocus: { value: new THREE.Vector2() },
  uHero: { value: new THREE.Vector2() },
  uBend: { value: 0.0105 },
  uField: { value: null as THREE.Texture | null },
  uStorm: { value: 0 },
  uDip: { value: 0.3 },
};
const BEND_HEAD = /* glsl */ `
uniform vec2 uFocus; uniform float uBend; uniform float uTime;
vec4 bendWorld(vec4 w){ vec2 d = w.xz - uFocus; w.y -= dot(d, d) * uBend; return w; }`;
const BEND_PROJECT = /* glsl */ `
vec4 bw = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  bw = instanceMatrix * bw;
#endif
bw = bendWorld(modelMatrix * bw);
vec4 mvPosition = viewMatrix * bw;
gl_Position = projectionMatrix * mvPosition;`;

type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> };
/** Wrap a built-in material so it follows the curve of the planet, plus any edits of its own. */
export function bent<T extends THREE.Material>(m: T, edit?: (s: Shader) => void): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\n${BEND_HEAD}`)
      .replace("#include <project_vertex>", BEND_PROJECT);
    edit?.(s as unknown as Shader);
  };
  m.customProgramCacheKey = () => m.uuid;
  return m;
}
/** For hand-written shaders. */
export const bendGLSL = BEND_HEAD;

const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vn(p); p = p * 2.03 + 17.1; a *= .5; } return s; }`;

/**
 * What the ground remembers. R: how short the grass is cut. G: how hard it is
 * being pushed right now. B: danger. A: scorch.
 */
export class Field {
  static readonly N = 256;
  static readonly SPAN = 48;
  readonly data = new Uint8Array(Field.N * Field.N * 4);
  readonly tex: THREE.DataTexture;
  private regrow = 0;
  constructor() {
    this.tex = new THREE.DataTexture(this.data, Field.N, Field.N, THREE.RGBAFormat);
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter;
    shared.uField.value = this.tex;
  }
  clear() {
    this.data.fill(0);
  }
  begin(dt: number) {
    const d = this.data,
      keep = Math.exp(-dt * 7),
      hot = Math.exp(-dt * 14);
    this.regrow += dt;
    const grow = this.regrow > 0.12 ? 1 : 0;
    if (grow) this.regrow = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 1]) d[i + 1] = d[i + 1] * keep;
      if (d[i + 2]) d[i + 2] = d[i + 2] * hot;
      if (grow) {
        if (d[i]) d[i]--;
        if (d[i + 3]) d[i + 3]--;
      }
    }
  }
  /** Stamp a soft capsule from a to b into one channel. */
  stroke(ch: number, ax: number, ay: number, bx: number, by: number, r: number, v: number, soft = 0.35) {
    const N = Field.N,
      s = N / Field.SPAN,
      o = Field.SPAN / 2;
    ax = (ax + o) * s;
    ay = (ay + o) * s;
    bx = (bx + o) * s;
    by = (by + o) * s;
    r *= s;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r)),
      x1 = Math.min(N - 1, Math.ceil(Math.max(ax, bx) + r));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r)),
      y1 = Math.min(N - 1, Math.ceil(Math.max(ay, by) + r));
    const dx = bx - ax,
      dy = by - ay,
      l2 = dx * dx + dy * dy || 1,
      d = this.data;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        const q = Math.hypot(x - ax - dx * t, y - ay - dy * t) / r;
        if (q >= 1) continue;
        const w = v * Math.min(1, (1 - q) / soft),
          i = (y * N + x) * 4 + ch;
        if (w > d[i]) d[i] = w;
      }
  }
  end() {
    this.tex.needsUpdate = true;
  }
}

function grass(count: number, span: number) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -0.72, 0.5, 0, 0.72, 0.5, 0, 0, 1, 0], 3),
  );
  g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    a[i * 4] = Math.random() * span;
    a[i * 4 + 1] = Math.random() * span;
    a[i * 4 + 2] = Math.random();
    a[i * 4 + 3] = Math.random();
  }
  g.setAttribute("aBlade", new THREE.InstancedBufferAttribute(a, 4));
  g.instanceCount = count;
  const m = bent(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), (s) => {
    s.uniforms.uSpan = { value: span };
    s.vertexShader = s.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
      attribute vec4 aBlade; uniform float uSpan; uniform sampler2D uField; varying vec3 vG; varying vec4 vF; ${NOISE}`,
      )
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0., 1., 0.);")
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
      vec2 at = mod(aBlade.xy - uFocus, uSpan) + uFocus - uSpan * .5;
      vec2 fuv = at / 48. + .5; float inside = step(abs(fuv.x - .5), .5) * step(abs(fuv.y - .5), .5);
      vec4 F = texture2D(uField, fuv) * inside; float e = 1.6 / 48.;
      vec2 push = vec2(texture2D(uField, fuv - vec2(e, 0.)).g - texture2D(uField, fuv + vec2(e, 0.)).g,
                       texture2D(uField, fuv - vec2(0., e)).g - texture2D(uField, fuv + vec2(0., e)).g) * inside;
      float rr = length(at), clump = fbm(at * .23), wild = smoothstep(19.6, 23., rr);
      float h = (.17 + .47 * (.3 + .7 * aBlade.z) * clump * 1.6) * mix(1., 1.9, wild) * (1. - .86 * F.r) * (1. - .55 * F.g);
      h *= smoothstep(0., .22, clump + aBlade.w * .22 - .12);
      float ang = aBlade.w * 6.283; vec2 side = vec2(cos(ang), sin(ang)) * (.034 + .02 * aBlade.z);
      float gust = fbm(at * .13 + vec2(uTime * .55, uTime * .22));
      vec2 wind = vec2(.62, .3) * (gust * 1.5 - .35) + .07 * vec2(sin(uTime * 3.1 + ang * 5.), cos(uTime * 2.7 + ang * 3.));
      vec2 lean = (vec2(cos(ang * 7.), sin(ang * 7.)) * .10 + wind) * h + push * 1.15;
      float k = position.y;
      vec3 transformed = vec3(at.x + side.x * position.x + lean.x * k * k, h * k * (1. - .25 * min(1., dot(lean, lean))), at.y + side.y * position.x + lean.y * k * k);
      vG = vec3(k, gust, clump); vF = vec4(F.rgb, aBlade.z);`,
      );
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vG; varying vec4 vF;")
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
      vec3 root = vec3(.025, .052, .125), mid = mix(vec3(.03, .1, .27), vec3(.02, .17, .24), smoothstep(.4, .72, vG.z)), tip = mix(mix(vec3(.09, .27, .54), vec3(.12, .42, .48), smoothstep(.4, .72, vG.z)), vec3(.32, .60, .8), vF.w * vF.w * vF.w * .68);
      vec3 gc = mix(mix(root, mid, smoothstep(0., .6, vG.x)), tip, smoothstep(.45, 1., vG.x) * smoothstep(.25, .8, vG.y));
      gc = mix(gc, vec3(.33, .5, .62) * (.3 + vG.x), vF.r * .35);
      diffuseColor.rgb = gc * (.75 + .6 * vG.z);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `
      totalEmissiveRadiance += vec3(1.7, .2, .05) * vF.b * (.09 + 1.15 * vG.x * vG.x) + vec3(.02, .06, .12) * vG.x * vG.y;`,
      );
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

function ground() {
  const g = new THREE.PlaneGeometry(130, 130, 110, 110).rotateX(-Math.PI / 2);
  const m = bent(new THREE.MeshStandardMaterial({ roughness: 0.95 }), (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vW;")
      .replace(
        "#include <begin_vertex>",
        "vec3 transformed = position; vW = (modelMatrix * vec4(position, 1.)).xz;",
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying vec2 vW; uniform sampler2D uField; uniform float uTime; ${NOISE}`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
      vec2 fuv = vW / 48. + .5; vec4 F = texture2D(uField, fuv) * step(max(abs(fuv.x - .5), abs(fuv.y - .5)), .5);
      float n = fbm(vW * .55), n2 = fbm(vW * 2.7);
      vec3 soil = mix(vec3(.012, .022, .06), vec3(.04, .085, .19), n * .8 + n2 * .35);
      soil = mix(soil, vec3(.05, .13, .27), smoothstep(.45, .7, n) * .7);
      soil = mix(soil, vec3(.006, .008, .02), F.a);
      diffuseColor.rgb = soil * (1. - .25 * F.g);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `
      float rr = length(vW), line = smoothstep(.09, .0, abs(rr - 19.75)) * (.5 + .5 * sin(atan(vW.y, vW.x) * 90. + uTime));
      totalEmissiveRadiance += vec3(.9, .1, .03) * F.b * .55 + vec3(.12, .5, .9) * line;`,
      );
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** Sky, stars, and the blue world this whole field is orbiting. */
function sky() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: { uTime: shared.uTime, uStorm: shared.uStorm, uDip: shared.uDip },
    vertexShader:
      "varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.); gl_Position = p.xyww; }",
    fragmentShader: /* glsl */ `varying vec3 vD; uniform float uTime, uStorm, uDip; ${NOISE}
    void main(){
      vec3 d = normalize(vD); float up = d.y;
      vec3 c = mix(vec3(.035, .1, .24), vec3(.004, .009, .034), smoothstep(-.12, .55, up));
      vec2 sp = vec2(atan(d.z, d.x) * 40., d.y * 46.); vec2 id = floor(sp); float s = h21(id);
      vec2 o = fract(sp) - .5 - (vec2(h21(id + 3.), h21(id + 7.)) - .5) * .7;
      c += step(.86, s) * smoothstep(.09, 0., length(o)) * (.5 + .5 * sin(uTime * (1. + s * 3.) + s * 90.)) * mix(vec3(.6, .8, 1.), vec3(1., .85, .6), step(.97, s)) * 1.5;
      // the planet
      vec3 pd = normalize(vec3(.16, uDip, -1.)); float R = .5; float a = acos(clamp(dot(d, pd), -1., 1.));
      vec3 rx = normalize(cross(vec3(0., 1., 0.), pd)), ry = cross(pd, rx); vec2 q = vec2(dot(d, rx), dot(d, ry)) / sin(R);
      float r = length(q); c += vec3(.09, .32, .8) * exp(-max(0., r - 1.) * 5.) * .75;
      if (r < 1.){
        vec3 n = vec3(q, sqrt(1. - r * r)); float lon = atan(n.x, n.z) + uTime * .012, lat = asin(n.y);
        vec2 uv = vec2(lon * 2.2, lat * 2.6); float land = fbm(uv * 1.7 + 4.), cl = fbm(uv * vec2(2.2, 5.) + vec2(uTime * .02, 9.));
        vec3 sea = vec3(.03, .15, .52), earth = vec3(.16, .5, .82); vec3 pc = mix(sea, earth, smoothstep(.48, .56, land));
        pc = mix(pc, vec3(.75, .9, 1.), smoothstep(.56, .8, cl) * .75);
        float li = clamp(dot(n, normalize(vec3(-.55, .5, .65))), 0., 1.); pc *= .1 + 1.25 * li;
        pc += vec3(.25, .62, 1.2) * pow(1. - n.z, 3.) * (.3 + li);
        c = mix(c, pc, smoothstep(1., .992, r));
      }
      float band = fbm(vec2(atan(d.z, d.x) * 3. + uTime * .01, up * 9.)); c += vec3(.05, .12, .24) * smoothstep(.5, .85, band) * smoothstep(.4, .0, up) * .8;
      float cl2 = dot(c, vec3(.25, .35, .4)); c = mix(c, vec3(1.1, .1, .06) * cl2 * .95 + c * .1, uStorm * .85);
      gl_FragColor = vec4(c, 1.);
    }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

const GRADE = {
  uniforms: {
    tDiffuse: { value: null },
    uT: { value: 0 },
    uHurt: { value: 0 },
    uPunch: { value: 0 },
    uSlow: { value: 0 },
    uFade: { value: 0 },
    uStorm: shared.uStorm,
    uAspect: { value: 1 },
  },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
  fragmentShader: /* glsl */ `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uT, uHurt, uPunch, uSlow, uFade, uStorm, uAspect;
  vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
  void main(){
    vec2 c = vUv - .5; float r2 = dot(c * vec2(min(uAspect, 1.6) / 1.4, 1.), c * vec2(min(uAspect, 1.6) / 1.4, 1.)); vec2 ab = c * (.0012 + .009 * uPunch + .009 * uHurt) * (.4 + r2 * 5.);
    vec3 col = vec3(texture2D(tDiffuse, vUv + ab).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - ab).b);
    float pk = max(col.r, max(col.g, col.b)); col *= 1. / (1. + max(0., pk - 1.1) * .22); col *= 1.18; col = aces(col); float l = dot(col, vec3(.2, .7, .1));
    col = mix(col, vec3(l) * vec3(.62, .82, 1.15), uSlow * .6);
    col = mix(vec3(l), col, 1.1); col = mix(col, col * vec3(1.12, .92, .9), uStorm * .5);
    col *= 1. - r2 * (.85 + uSlow * .8);
    col = mix(col, vec3(.85, .1, .05), uHurt * smoothstep(.22, .95, r2 * 1.9) * .8);
    col = pow(max(col, 0.), vec3(1. / 2.2));
    col += (fract(sin(dot(vUv * 913.7 + uT, vec2(12.9898, 78.233))) * 43758.5453) - .5) * .022;
    gl_FragColor = vec4(mix(col, vec3(.016, .024, .06), uFade), 1.);
  }`,
};

export class World {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 1, 0.3, 200);
  readonly renderer: THREE.WebGLRenderer;
  readonly field = new Field();
  readonly grade: Record<string, THREE.IUniform>;
  readonly flash = new THREE.PointLight(0xff8a40, 0, 16, 1.6);
  readonly aura = new THREE.PointLight(0x6cc4ff, 5, 9, 1.8);
  readonly low: boolean;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly moon: THREE.DirectionalLight;
  private readonly blades: THREE.Mesh;
  private readonly soil: THREE.Mesh;
  private ratio: number;
  private slow = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.low = matchMedia("(pointer: coarse)").matches || /[?&]low\b/.test(location.search);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.ratio = Math.min(devicePixelRatio, this.low ? 1.25 : 1.5);
    const s = this.scene;
    s.fog = new THREE.FogExp2(0x0a2150, 0.0165);
    s.add(sky(), (this.soil = ground()), (this.blades = grass(this.low ? 26000 : 88000, this.low ? 38 : 50)));
    s.add(new THREE.HemisphereLight(0x6f9bff, 0x0c1436, 0.85));
    const m = (this.moon = new THREE.DirectionalLight(0xc4dcff, 3.1));
    m.castShadow = true;
    m.shadow.mapSize.setScalar(this.low ? 1024 : 2048);
    const c = m.shadow.camera;
    c.left = c.bottom = -21;
    c.right = c.top = 21;
    c.near = 1;
    c.far = 70;
    m.shadow.bias = -0.0006;
    m.shadow.normalBias = 0.03;
    s.add(m, m.target, this.flash, this.aura);
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: this.low ? 0 : 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(s, this.camera));
    this.composer.addPass((this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.72, 0.92)));
    const g = new ShaderPass(GRADE);
    g.uniforms.uStorm = shared.uStorm;
    this.grade = g.uniforms;
    this.composer.addPass(g);
    this.resize();
    addEventListener("resize", () => this.resize());
  }
  resize() {
    const w = innerWidth,
      h = innerHeight;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.grade.uAspect.value = w / h;
    this.camera.updateProjectionMatrix();
  }
  /** Stone, lanterns, gates and trees around the ring. */
  dress(cast: Record<string, THREE.BufferGeometry>, mat: THREE.Material) {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const put = (name: string, list: [number, number, number, number, number?][]) => {
      const im = new THREE.InstancedMesh(cast[name], mat, list.length),
        o = new THREE.Object3D();
      list.forEach(([x, z, ry, s, y = 0], i) => {
        o.position.set(x, y, z);
        o.rotation.set(0, ry, 0);
        o.scale.setScalar(s);
        o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
      });
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      this.scene.add(im);
    };
    const ring = (n: number, r0: number, r1: number, s0: number, s1: number, off = 0) =>
      Array.from({ length: n }, (_, i): [number, number, number, number] => {
        const a = ((i + off + (rnd() - 0.5) * 0.7) / n) * Math.PI * 2,
          r = r0 + rnd() * (r1 - r0);
        return [Math.cos(a) * r, Math.sin(a) * r, rnd() * 6.28, s0 + rnd() * (s1 - s0)];
      });
    put(
      "toro",
      Array.from({ length: 12 }, (_, i): [number, number, number, number] => {
        const a = ((i + 0.5) / 12) * Math.PI * 2;
        return [Math.cos(a) * 20.7, Math.sin(a) * 20.7, -a, 1.05];
      }),
    );
    put(
      "torii",
      [0, 1, 2, 3].map((i): [number, number, number, number] => {
        const a = (i * Math.PI) / 2 + 0.42;
        return [Math.cos(a) * 22, Math.sin(a) * 22, Math.PI / 2 - a, 1.15];
      }),
    );
    put("rock0", ring(16, 21.6, 38, 0.6, 1.9));
    put("rock1", ring(13, 22, 40, 0.6, 2.2, 0.4));
    put("rock2", ring(15, 21.4, 36, 0.5, 1.6, 0.2));
    put("rock2", ring(7, 6, 18, 0.16, 0.3));
    put("pine", ring(26, 24.5, 44, 1.1, 2.1, 0.3));
    put("bamboo", ring(24, 24, 40, 0.9, 1.4, 0.6));
  }
  render(dt: number, fx: number, fz: number) {
    shared.uTime.value += dt;
    shared.uFocus.value.set(fx, fz);
    this.grade.uT.value = (shared.uTime.value * 7) % 10;
    this.soil.position.set(Math.round(fx / 2) * 2, 0, Math.round(fz / 2) * 2);
    this.moon.position.set(fx - 14, 25, fz - 15);
    this.moon.target.position.set(fx, 0, fz);
    this.composer.render(dt);
  }
  /** Give up pixels, then grass, before giving up frames. */
  pace(ms: number) {
    this.slow = this.slow * 0.97 + ms * 0.03;
    if (this.slow < 21) return;
    this.slow = 12;
    if (this.ratio > 0.8) {
      this.ratio = Math.max(0.75, this.ratio - 0.25);
      this.resize();
    } else {
      const g = this.blades.geometry as THREE.InstancedBufferGeometry;
      g.instanceCount = Math.max(8000, Math.round(g.instanceCount * 0.7));
    }
  }
  bloomTo(v: number) {
    this.bloom.strength = v;
  }
}
