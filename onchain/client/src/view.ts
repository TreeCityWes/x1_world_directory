import { lungeLane } from "./sim.ts";
/** Turns simulation state and events into everything you see. Reads the Sim, never writes it. */
import * as THREE from "three";
import { ARENA, Field, World, shared } from "./world.ts";
import { actorMaterial, Crowd, Ghosts, HEIGHT, loadCast, Ninja, type Cast } from "./actors.ts";
import { BLADE, Flats, GLOW, INK, Particles, SPARK, Steel } from "./fx.ts";
import { EV, KIND, MAX_B, MAX_E, MAX_S, MAX_X, PHASE, ST, UPS, type GameEvent, type Sim } from "./sim.ts";

const TAU = Math.PI * 2,
  rnd = (a = 1, b = 0) => b + Math.random() * (a - b),
  mixn = (a: number, b: number, t: number) => a + (b - a) * t;
const WIND_TICKS = [1, 12, 20, 28, 16, 24];
const headingAngle = (h: number) => ((h - 1) / 32) * TAU;
/** What a batch of events was worth in screen feel. */
export type Impact = { stop: number; slow: number };
export type Shot = "menu" | "play" | "draft" | "dead";

export class View {
  readonly world: World;
  private crowd!: Crowd;
  private hero!: Ninja;
  private shadow!: Ninja;
  private ghosts!: Ghosts;
  private readonly parts: Particles;
  private readonly flats: Flats;
  private readonly steel: Steel;
  private readonly pos = new Float32Array(MAX_E * 2);
  private readonly yaw = new Float32Array(MAX_E);
  private readonly ph = new Float32Array(MAX_E);
  private readonly flash = new Float32Array(MAX_E);
  private readonly rise = new Float32Array(MAX_E);
  private readonly was = new Uint8Array(MAX_E);
  private readonly sp = new Float32Array(MAX_S * 2);
  private readonly bp = new Float32Array(MAX_B * 2);
  private px = 0;
  private pz = 0;
  private hx = 0;
  private hz = 0;
  private vx = 0;
  private vz = 0;
  private dash: { x: number; z: number; h: number } | null = null;
  private arc: { x: number; z: number } | null = null;
  private slashT = 1;
  private shSlash = 1;
  private ghostT = 0;
  private trauma = 0;
  private punch = 0;
  private hurt = 0;
  private zoom = 0;
  private down = 0;
  private storm = 0;
  private pulse = 0;
  private shotK = 0;
  private readonly camP = new THREE.Vector3();
  private readonly camL = new THREE.Vector3();
  private camFov = 36;
  private snap = true;
  private readonly tmp = new THREE.Vector3();
  private amb = 0;
  shot: Shot = "menu";
  slowmo = 0;
  calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** Direction the player is aiming, for camera lead and the aim marker. */
  aim: { x: number; z: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.world = new World(canvas);
    const s = this.world.scene;
    this.parts = new Particles(s, this.world.low ? 900 : 1800);
    this.flats = new Flats(s);
    this.steel = new Steel(s);
  }
  async load(url: string) {
    const cast: Cast = await loadCast(url),
      s = this.world.scene;
    this.world.dress(cast, actorMaterial(0x5f8fe0, 0.28, 3.2));
    this.crowd = new Crowd(s, cast);
    this.hero = new Ninja(s, cast);
    this.shadow = new Ninja(s, cast, true);
    this.shadow.visible = false;
    this.ghosts = new Ghosts(s, cast);
  }
  /** Forget the last run. */
  reset(g: Sim) {
    this.was.fill(0);
    this.px = this.hx = g.px;
    this.pz = this.hz = g.py;
    this.down = 0;
    this.dash = null;
    this.hurt = 0;
    this.hero.place(g.px, g.py);
    this.world.field.clear();
    this.storm = 0;
    this.shadow.visible = false;
  }

  /** Remember where everything was, so frames can glide between ticks. */
  before(g: Sim) {
    this.px = g.px;
    this.pz = g.py;
    for (let i = 0; i < g.hi; i++) {
      const e = g.enemy(i);
      this.pos[i * 2] = e.x;
      this.pos[i * 2 + 1] = e.y;
    }
    for (let i = 0; i < MAX_S; i++) {
      const s = g.star(i);
      this.sp[i * 2] = s.x;
      this.sp[i * 2 + 1] = s.y;
    }
    for (let i = 0; i < MAX_B; i++) {
      const b = g.bullet(i);
      this.bp[i * 2] = b.x;
      this.bp[i * 2 + 1] = b.y;
    }
  }
  after(g: Sim, evs: GameEvent[]): Impact {
    for (let i = 0; i < MAX_E; i++) {
      const e = g.enemy(i),
        on = i < g.hi && e.hp > 0;
      if (on && !this.was[i]) {
        this.rise[i] = 0;
        this.flash[i] = 0;
        this.ph[i] = rnd(6);
        this.pos[i * 2] = e.x;
        this.pos[i * 2 + 1] = e.y;
        this.yaw[i] = Math.atan2(g.px - e.x, g.py - e.y);
      }
      this.was[i] = on ? 1 : 0;
    }
    let stop = 0,
      slow = 0,
      kills = 0,
      counters = 0;
    for (const e of evs) {
      const { x, y: z, a } = e;
      switch (e.k) {
        case EV.DASH:
          a === 100 ? this.shadowDash(x, z) : this.dashStart(x, z, a, g);
          break;
        case EV.DASH_END:
          this.dashEnd(x, z, a);
          break;
        case EV.KILL: {
          const k = a & 255,
            cut = (a >>> 24) & 1;
          kills++;
          this.kill(k, x, z, !!cut, g);
          if (k === KIND.SHADOW) {
            stop = 0.22;
            slow = 1.3;
          } else if (cut) stop = Math.max(stop, k === KIND.BRUTE ? 0.09 : 0.03);
          break;
        }
        case EV.COUNTER:
          if (counters++) break;
          this.flats.play(2, x, z, 0, 2.4, 2.4, 0.4, 1.1, 0.75, 0.2, 0.8);
          this.punch = Math.max(this.punch, 0.35);
          stop = Math.max(stop, 0.075);
          for (let i = 0; i < 10; i++) {
            const q = rnd(TAU);
            this.parts.add(
              SPARK,
              x,
              0.8,
              z,
              Math.cos(q) * 13,
              rnd(6, 1),
              Math.sin(q) * 13,
              rnd(0.5, 0.25),
              0.07,
              2.6,
              1.8,
              0.5,
            );
          }
          break;
        case EV.HIT: {
          const cut = this.dash;
          for (let i = 0; i < 4; i++)
            this.parts.add(SPARK, x, 0.8, z, rnd(7, -7), rnd(6, 1), rnd(7, -7), 0.28, 0.06, 2.2, 2.2, 2.6);
          this.flashNear(g, x, z);
          if (cut && a >> 16 !== KIND.GRUNT) stop = Math.max(stop, 0.035);
          break;
        }
        case EV.HURT:
          this.trauma = 1;
          this.hurt = 1;
          this.punch = 1;
          stop = 0.11;
          slow = Math.max(slow, 0.32);
          this.flats.play(2, x, z, 0, 4, 4, 0.55, 2.6, 0.5, 0.2, 0.5);
          this.ring(x, z, 18, 3, 0.5, 0.25);
          break;
        case EV.THROW:
          break;
        case EV.ZAP: {
          const t = g.enemy(a);
          this.flats.line(5, x, z, t.x, t.y, 0.5, 0.2, 0.7, 1.7, 2.8, 1);
          break;
        }
        case EV.BOOM:
          this.boom(x, z, (a & 0xffff) / 1024, a >> 16);
          break;
        case EV.SLAM:
          this.trauma = Math.min(1, this.trauma + 0.55);
          this.flats.play(2, x, z, 0, 3.6, 3.6, 0.5, 2.4, 0.6, 0.25, 0.3);
          this.world.field.stroke(3, x, z, x, z, 2.2, 150);
          this.dust(x, z, 3, 16);
          break;
        case EV.HEAL:
          for (let i = 0; i < 22; i++) {
            const q = rnd(TAU);
            this.parts.add(
              GLOW,
              x + Math.cos(q),
              rnd(1),
              z + Math.sin(q),
              0,
              rnd(3, 1),
              0,
              rnd(1.1, 0.5),
              0.12,
              0.6,
              2.4,
              1.1,
            );
          }
          break;
        case EV.SHOT:
          for (let i = 0; i < 5; i++)
            this.parts.add(SPARK, x, 0.8, z, rnd(4, -4), rnd(3), rnd(4, -4), 0.25, 0.06, 3, 0.7, 0.2);
          break;
        case EV.BOSS:
          this.trauma = 0.8;
          this.punch = 0.8;
          slow = 0.9;
          this.shadow.place(x, z);
          this.flats.play(2, x, z, 0, 9, 9, 1.1, 2.4, 0.3, 0.12, 0.4);
          break;
        case EV.SPAWN:
          this.flats.play(7, x, z, 0, 2.6, 2.6, 1, 0, 0, 0, 0.1);
          break;
        case EV.WAVE_CLEAR:
          slow = Math.max(slow, 0.7);
          this.flats.play(2, x, z, 0, 15, 15, 1.3, 0.5, 1.4, 2.4, 0.35);
          break;
        case EV.DEATH:
          slow = 1.6;
          stop = 0.25;
          this.trauma = 1;
          this.burst(x, z, 40);
          break;
      }
    }
    if (kills > 2) {
      stop = Math.max(stop, Math.min(0.1, 0.022 * kills));
      this.punch = Math.max(this.punch, Math.min(0.7, kills * 0.07));
      this.trauma = Math.min(1, this.trauma + kills * 0.035);
      this.zoom = Math.min(1, this.zoom + kills * 0.05);
    }
    return { stop, slow };
  }
  private flashNear(g: Sim, x: number, z: number) {
    for (let i = 0; i < g.hi; i++) {
      const e = g.enemy(i);
      if (e.hp > 0 && Math.abs(e.x - x) < 0.05 && Math.abs(e.y - z) < 0.05) {
        this.flash[i] = 1;
        return;
      }
    }
  }
  private ring(x: number, z: number, n: number, r: number, g: number, b: number) {
    for (let i = 0; i < n; i++) {
      const q = (i / n) * TAU;
      this.parts.add(SPARK, x, 0.7, z, Math.cos(q) * 12, 2, Math.sin(q) * 12, 0.45, 0.08, r, g, b);
    }
  }
  private dust(x: number, z: number, r: number, n: number) {
    for (let i = 0; i < n; i++) {
      const q = rnd(TAU),
        d = rnd(r);
      this.parts.add(
        INK,
        x + Math.cos(q) * d,
        0.2,
        z + Math.sin(q) * d,
        Math.cos(q) * 3,
        rnd(2, 0.5),
        Math.sin(q) * 3,
        rnd(0.9, 0.4),
        rnd(0.8, 0.35),
        0.05,
        0.09,
        0.18,
        0.5,
      );
    }
  }
  private burst(x: number, z: number, n: number) {
    for (let i = 0; i < n; i++) {
      const q = rnd(TAU),
        v = rnd(9, 2);
      this.parts.add(
        i % 3 ? BLADE : SPARK,
        x,
        0.9,
        z,
        Math.cos(q) * v,
        rnd(9, 2),
        Math.sin(q) * v,
        rnd(1.6, 0.6),
        0.07,
        0.6,
        1.6,
        2.6,
        i % 3 ? 1 : 0,
      );
    }
  }

  private dashStart(x: number, z: number, h: number, g: Sim) {
    this.dash = { x, z, h };
    this.slashT = 0;
    this.ghostT = 0;
    this.hero.flip();
    this.zoom = Math.min(1, this.zoom + 0.14);
    this.pulse = 1;
    const a = headingAngle(h),
      r = 1.38 + 0.29 * g.ups[4];
    this.arc = this.flats.play(1, x, z, a, r * 1.25, r * 1.25, 0.3, 0.35, 0.95, 1.7, 0.85);
    for (let i = 0; i < 7; i++)
      this.parts.add(
        INK,
        x,
        0.15,
        z,
        -Math.cos(a) * rnd(6, 2) + rnd(2, -2),
        rnd(1.5),
        -Math.sin(a) * rnd(6, 2) + rnd(2, -2),
        rnd(0.6, 0.3),
        rnd(0.5, 0.2),
        0.1,
        0.18,
        0.32,
        0.35,
      );
  }
  private dashEnd(x: number, z: number, kills: number) {
    if (!this.dash) return;
    const d = this.dash,
      hot = kills > 0;
    this.dash = null;
    const w = 0.62 + Math.min(0.7, kills * 0.09);
    this.flats.line(
      0,
      d.x,
      d.z,
      x,
      z,
      w * 0.74,
      hot ? 0.34 : 0.22,
      ...((kills > 4 ? [1.5, 0.95, 0.3] : [0.22, 0.75, 1.5]) as [number, number, number]),
      0.8,
    );
    const dx = x - d.x,
      dz = z - d.z,
      l = Math.hypot(dx, dz) || 1;
    for (let i = 0; i < l * 7; i++) {
      const t = rnd(),
        s = rnd(1.3, -1.3);
      this.parts.add(
        BLADE,
        d.x + dx * t - (dz / l) * s,
        0.35,
        d.z + dz * t + (dx / l) * s,
        (dx / l) * rnd(5) - (dz / l) * s * 3,
        rnd(6, 2),
        (dz / l) * rnd(5) + (dx / l) * s * 3,
        rnd(1.3, 0.5),
        rnd(0.06, 0.035),
        0.12,
        0.36,
        0.62,
        1,
      );
    }
  }
  private shadowDash(x: number, z: number) {
    this.shSlash = 0;
    this.shadow.flip();
    this.flats.play(1, x, z, 0, 2, 2, 0.3, 2.6, 0.4, 0.15, 0.85);
  }
  private kill(k: number, x: number, z: number, cut: boolean, g: Sim) {
    let dx = x - g.px,
      dz = z - g.py;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    if (cut && this.dash) {
      const a = headingAngle(this.dash.h);
      dx = dx * 0.5 + Math.cos(a);
      dz = dz * 0.5 + Math.sin(a);
    }
    const big = k === KIND.BRUTE || k === KIND.SHADOW ? 2.6 : 1,
      h = HEIGHT[k] * 0.5;
    if (k < 5) this.crowd.sever(k, x, z, Math.atan2(g.px - x, g.py - z), dx, dz, cut ? 1 : 0.35);
    else {
      this.ring(x, z, 60, 4, 1, 0.4);
      this.shadow.visible = false;
      this.trauma = 1;
      this.punch = 1;
      this.flats.play(2, x, z, 0, 12, 12, 1.2, 1.7, 0.7, 0.3, 0.6);
    }
    for (let i = 0; i < 6 * big; i++)
      this.parts.add(
        INK,
        x,
        h,
        z,
        dx * rnd(5) + rnd(3, -3),
        rnd(3, 0.4),
        dz * rnd(5) + rnd(3, -3),
        rnd(0.8, 0.35),
        rnd(0.75, 0.3) * Math.sqrt(big),
        0.012,
        0.014,
        0.05,
        0.9,
      );
    for (let i = 0; i < 5 * big; i++)
      this.parts.add(
        SPARK,
        x,
        h,
        z,
        dx * rnd(13, 3) + rnd(4, -4),
        rnd(7, 1),
        dz * rnd(13, 3) + rnd(4, -4),
        rnd(0.5, 0.2),
        0.065,
        3.4,
        1.1,
        0.3,
      );
    // the score you just earned, drifting home
    for (let i = 0; i < 2 * big; i++)
      this.parts.add(
        GLOW,
        x + rnd(0.4, -0.4),
        h,
        z + rnd(0.4, -0.4),
        0,
        rnd(2.4, 1),
        0,
        rnd(0.9, 0.5),
        0.1,
        2.2,
        1.5,
        0.5,
      );
  }
  private boom(x: number, z: number, r: number, hurts: number) {
    // a blast right under the lens fills a phone screen, so it burns dimmer the closer it is
    const cam = this.world.camera.position,
      near =
        Math.max(0.3, Math.min(1, (Math.hypot(cam.x - x, cam.y, cam.z - z) - 7) / 9)) *
        (0.45 + 0.55 * Math.min(1, Math.hypot(this.hx - x, this.hz - z) / 3)),
      c = (hurts ? [2.4 * near, 0.85 * near, 0.24 * near] : [1.8 * near, 1.05 * near, 0.4 * near]) as [
        number,
        number,
        number,
      ];
    this.flats.play(2, x, z, 0, r * 1.05, r * 1.05, 0.42, ...c, 0.4);
    this.trauma = Math.min(1, this.trauma + (hurts ? 0.35 : 0.1));
    this.world.field.stroke(3, x, z, x, z, r * 0.7, 190);
    this.world.field.stroke(0, x, z, x, z, r * 0.75, 230);
    // Keep the light above head height even for a point-blank explosion.
    this.world.flash.position.set(x, 3.6, z);
    this.world.flash.intensity = (hurts ? 12 : 5) * near * (this.calm ? 0.3 : 1);
    for (let i = 0; i < (hurts ? 16 : 7); i++) {
      const q = rnd(TAU),
        v = rnd(r * 3.4, 1);
      this.parts.add(
        INK,
        x,
        0.5,
        z,
        Math.cos(q) * v,
        rnd(3.5, 0.5),
        Math.sin(q) * v,
        rnd(0.75, 0.3),
        rnd(0.95, 0.4),
        rnd(3, 1),
        rnd(0.9, 0.25),
        0.1,
        0.35,
      );
      this.parts.add(
        SPARK,
        x,
        0.6,
        z,
        Math.cos(q) * v * 2.4,
        rnd(8, 2),
        Math.sin(q) * v * 2.4,
        rnd(0.6, 0.25),
        0.08,
        3.5,
        1.3,
        0.3,
      );
    }
  }

  /** k: progress from the last tick to the next. dt: game-time seconds. real: wall seconds. */
  frame(g: Sim, k: number, dt: number, real: number) {
    const F = this.world.field,
      W = this.world,
      t = shared.uTime.value,
      fight = g.phase === PHASE.FIGHT,
      wdt = Math.max(dt, real * 0.12);
    const x = mixn(this.px, g.px, k),
      z = mixn(this.pz, g.py, k),
      idt = 1 / Math.max(dt, 1e-3);
    shared.uHero.value.set(x, z);
    F.begin(wdt);
    if (dt > 0) {
      this.vx = mixn(this.vx, (x - this.hx) * idt, 0.35);
      this.vz = mixn(this.vz, (z - this.hz) * idt, 0.35);
    }
    const speed = Math.min(9, Math.hypot(this.vx, this.vz));
    this.hx = x;
    this.hz = z;
    this.slashT = Math.min(1, this.slashT + dt / 0.24);
    this.shSlash = Math.min(1, this.shSlash + dt / 0.3);
    this.pulse = Math.max(0, this.pulse - real * 5);
    this.down = mixn(this.down, g.phase === PHASE.DEAD ? 1 : 0, Math.min(1, dt * 6));
    // hero
    const dashing = this.dash ? 1 : 0,
      yaw = this.shot === "menu" ? 2.62 : Math.PI / 2 - headingAngle(g.face || 25);
    this.hero.mat.u.uFlash.value =
      !this.calm && g.iframes > 4 && g.phase === PHASE.FIGHT && g.waveTick > 24 && Math.sin(t * 46) > 0.2
        ? 0.23
        : 0;
    this.hero.update(wdt, {
      x,
      z,
      yaw,
      speed: dashing ? 0 : fight ? speed : 0,
      dash: dashing,
      slash: this.slashT,
      wind: 0,
      down: this.down,
      hop: 0,
    });
    W.aura.position.set(x, 1.7, z + 0.4);
    W.aura.intensity = (this.shot === "menu" ? 0 : 1.6) + this.pulse * 3.1;
    if (this.arc) {
      this.arc.x = x;
      this.arc.z = z;
      if (this.slashT >= 1) this.arc = null;
    }
    if (this.dash) {
      const d = this.dash,
        l = Math.hypot(x - d.x, z - d.z);
      if (l > 0.2)
        this.flats.show(
          0,
          (d.x + x) / 2,
          (d.z + z) / 2,
          Math.atan2(z - d.z, x - d.x),
          l / 2 + 0.16,
          0.43,
          0.02,
          0.22,
          0.75,
          1.5,
          0.8,
        );
      F.stroke(0, d.x, d.z, x, z, 1.38 + 0.29 * g.ups[4], 235, 0.25);
      if ((this.ghostT -= dt) <= 0) {
        this.ghostT = 0.034;
        if (!this.calm) this.ghosts.drop(this.hero, 0x1f6fc8);
      }
    }
    F.stroke(1, x, z, x, z, 1.05, 210, 0.9);
    if (fight) {
      const max = g.maxCharges,
        full = g.charges,
        part = full < max ? 1 - Math.max(0, g.recharge - k) / [45, 36, 29, 23][g.ups[3]] : 0;
      this.flats.show(
        6,
        x,
        z,
        0,
        0.98 + this.pulse * 0.14,
        0.98 + this.pulse * 0.14,
        full + part,
        0.22,
        0.72,
        1.2,
        0.22,
        max,
      );
      if (this.aim) {
        const a = Math.atan2(this.aim.z, this.aim.x),
          L = (5 + g.ups[1]) * 1.125,
          on = full > 0 ? 1 : 0.35;
        this.flats.show(
          4,
          x + Math.cos(a) * (0.9 + L / 2),
          z + Math.sin(a) * (0.9 + L / 2),
          a,
          L / 2,
          0.16,
          1,
          0.16 * on,
          0.5 * on,
          0.85 * on,
          0.3,
        );
      }
    }

    // crowd
    this.crowd.begin();
    let boss = -1;
    for (let i = 0; i < g.hi; i++) {
      const e = g.enemy(i);
      if (e.hp <= 0) continue;
      const ex = mixn(this.pos[i * 2], e.x, k),
        ez = mixn(this.pos[i * 2 + 1], e.y, k);
      this.rise[i] = Math.min(1, this.rise[i] + dt / 0.55);
      this.flash[i] = Math.max(0, this.flash[i] - dt * 9);
      const winding = e.st === ST.WIND;
      const duration = e.kind === KIND.SHADOW ? e.windDuration : WIND_TICKS[e.kind];
      const elapsed = duration - e.t + ((g.tick + i) & 3) + k;
      const w = winding ? Math.min(1, elapsed / Math.max(1, duration)) : 0;
      const wantYaw =
        e.st === ST.ACT
          ? Math.atan2(e.vx, e.vy)
          : winding && (e.ax || e.ay)
            ? Math.atan2(e.ax, e.ay)
            : Math.atan2(x - ex, z - ez);
      let dy = wantYaw - this.yaw[i];
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw[i] += dy * Math.min(1, dt * 11);
      F.stroke(1, ex, ez, ex, ez, e.kind === KIND.BRUTE ? 1.5 : 0.8, 170, 0.9);
      if (winding) this.warn(e, ex, ez, w, F, g.boss[1]);
      if (e.kind === KIND.SHADOW) {
        boss = i;
        this.shadow.visible = true;
        this.shadow.mat.u.uFlash.value = this.flash[i] * (this.calm ? 0.14 : 0.32);
        const sp = Math.hypot(e.vx, e.vy) * 30;
        this.shadow.update(wdt, {
          x: ex,
          z: ez,
          yaw: this.yaw[i],
          speed: e.st === ST.CHASE ? Math.min(7, sp) : 0,
          dash: e.st === ST.ACT ? 1 : 0,
          slash: this.shSlash,
          wind: w,
          down: e.st === ST.REST ? Math.min(0.36, e.t / 24) : 0,
          hop: 0,
        });
        if (!this.calm && e.st === ST.ACT && Math.random() < real * 28) this.ghosts.drop(this.shadow, 0xff3010);
        if (Math.random() < real * 26)
          this.parts.add(
            INK,
            ex + rnd(0.5, -0.5),
            rnd(1.4, 0.2),
            ez + rnd(0.5, -0.5),
            0,
            1.4,
            0,
            0.8,
            0.45,
            0.02,
            0.004,
            0.02,
            0.8,
          );
        continue;
      }
      // weight and rhythm without skeletons: hop, lean, squash
      const mv = Math.hypot(e.vx, e.vy) * 30;
      this.ph[i] += dt * (4 + mv * (e.kind === KIND.BRUTE ? 1.4 : 2.9));
      const hop = Math.abs(Math.sin(this.ph[i])),
        moving = e.st === ST.CHASE && mv > 0.3 ? 1 : 0;
      let y = 0,
        sx = 1,
        sy = 1,
        lean = 0,
        roll = 0;
      if (e.kind === KIND.BRUTE) {
        roll = Math.sin(this.ph[i]) * 0.1 * moving;
        lean = 0.06;
        if (winding) {
          sy = 1 + 0.2 * w;
          sx = 1 - 0.08 * w;
          y = 0.5 * w * w;
          lean = -0.25 * w;
        } else if (e.st === ST.REST) {
          const q = Math.min(1, e.t / 28);
          sy = 1 - 0.2 * q;
          sx = 1 + 0.12 * q;
        }
      } else if (e.kind === KIND.BOMBER) {
        y = 0.3 + 0.1 * Math.sin(this.ph[i] * 0.8);
        roll = Math.sin(this.ph[i] * 0.7) * 0.12;
        if (winding) {
          sx = sy = 1 + 0.42 * w + 0.07 * Math.sin(t * 60) * w;
        }
      } else {
        y = hop * (e.kind === KIND.RUNNER ? 0.22 : 0.17) * moving;
        sy = 1 - 0.1 * (1 - hop) * moving;
        sx = 1 + 0.07 * (1 - hop) * moving;
        lean = 0.16 * moving;
        if (winding) {
          sy = 1 - 0.22 * w;
          sx = 1 + 0.14 * w;
          lean = -0.3 * w;
          roll = Math.sin(t * 70) * 0.05 * w;
        }
        if (e.st === ST.ACT) {
          sy = 0.86;
          sx = 0.95;
          lean = 0.42;
        }
        if (e.st === ST.STUN) lean = -0.5;
      }
      const s = e.kind === KIND.BRUTE ? 1.06 : 1.14;
      this.crowd.put(
        e.kind,
        ex,
        ez,
        y,
        this.yaw[i],
        lean,
        roll,
        sx * s,
        sy * s * mixn(0.55, 1, this.rise[i]),
        this.flash[i],
        w + (e.st === ST.ACT ? 0.5 : 0),
        this.rise[i],
      );
    }
    this.crowd.end(wdt);
    if (boss < 0) this.shadow.visible = false;
    this.storm = mixn(this.storm, boss >= 0 ? 1 : 0, Math.min(1, real * 2));
    shared.uStorm.value = this.storm;
    // steel
    this.steel.begin();
    for (let i = 0; i < MAX_S; i++) {
      const s = g.star(i);
      if (!s.life) continue;
      const fresh = Math.hypot(s.x - this.sp[i * 2], s.y - this.sp[i * 2 + 1]) > 3;
      const sx = fresh ? s.x : mixn(this.sp[i * 2], s.x, k),
        sz = fresh ? s.y : mixn(this.sp[i * 2 + 1], s.y, k);
      this.steel.blade(sx, sz, 0.8, t * 26 + i);
      if (Math.random() < real * 34) this.parts.add(GLOW, sx, 0.8, sz, 0, 0, 0, 0.22, 0.13, 0.25, 0.7, 1.2);
    }
    if (g.ups[15] && fight) {
      const R = 1.95 + 0.25 * g.ups[15],
        n = 2 + g.ups[15];
      for (let i = 0; i < n; i++) {
        const a = t * 6.4 + (i / n) * TAU;
        this.steel.blade(x + Math.cos(a) * R, z + Math.sin(a) * R, 0.75, -t * 22, 1.25);
      }
    }
    for (let i = 0; i < MAX_B; i++) {
      const b = g.bullet(i);
      if (!b.ttl) continue;
      const fresh = Math.hypot(b.x - this.bp[i * 2], b.y - this.bp[i * 2 + 1]) > 2;
      const bx = fresh ? b.x : mixn(this.bp[i * 2], b.x, k),
        bz = fresh ? b.y : mixn(this.bp[i * 2 + 1], b.y, k);
      this.steel.shot(bx, bz);
      F.stroke(2, bx, bz, bx, bz, 0.75, 130, 0.9);
    }
    this.steel.end();
    for (let i = 0; i < MAX_X; i++) {
      const b = g.blast(i);
      if (b.t && b.hurts) {
        this.flats.show(3, b.x, b.y, 0, b.r, b.r, 1 - (b.t - k) / 6, 2.6, 0.5, 0.15);
        F.stroke(2, b.x, b.y, b.x, b.y, b.r, 230, 0.2);
      }
    }

    // drifting life: fireflies, or embers when the shadow walks
    this.amb -= real;
    while (this.amb < 0) {
      this.amb += 0.045;
      const q = rnd(TAU),
        d = rnd(this.shot === "menu" ? 9 : 17, 1),
        r = this.storm > 0.5;
      this.parts.add(
        GLOW,
        x + Math.cos(q) * d,
        rnd(this.shot === "menu" ? 2.6 : 1.8, 0.3),
        z + Math.sin(q) * d,
        rnd(0.8, -0.8),
        rnd(0.5),
        rnd(0.8, -0.8),
        rnd(4, 2),
        rnd(0.085, 0.035),
        ...((r ? [2.4, 0.5, 0.15] : Math.random() < 0.25 ? [1.9, 1.35, 0.45] : [0.35, 1.1, 1.7]) as [
          number,
          number,
          number,
        ]),
      );
    }
    this.ghosts.update(wdt);
    this.flats.update(wdt);
    this.parts.flush();
    F.end();
    this.camera(g, x, z, real);
    W.flash.intensity *= Math.exp(-real * 9);
    this.punch *= Math.exp(-real * 7);
    this.hurt *= Math.exp(-real * 3.2);
    const u = W.grade,
      low = g.hearts === 1 && fight ? 0.22 + 0.13 * Math.sin(t * 6) : 0;
    u.uHurt.value = Math.max(this.hurt * 0.9, low);
    u.uPunch.value = this.calm ? 0 : this.punch;
    u.uSlow.value = mixn(u.uSlow.value as number, this.slowmo, Math.min(1, real * 10));
    W.bloomTo(this.calm ? 0.34 : 0.43 + this.punch * 0.17);
    W.render(real, mixn(this.camF.x, x, 0.0), this.camF.z);
    W.pace(real * 1000);
  }
  private readonly camF = new THREE.Vector3();
  private warn(e: ReturnType<Sim["enemy"]>, x: number, z: number, w: number, F: Field, longStep: number) {
    const a = Math.atan2(e.ay, e.ax),
      hot = 90 + 150 * w,
      lane = (L: number, wid: number, cap = 0) => {
        this.flats.show(
          4,
          x + (Math.cos(a) * L) / 2,
          z + (Math.sin(a) * L) / 2,
          a,
          L / 2 + cap,
          wid,
          w,
          1.9,
          0.36,
          0.06,
          0.19,
          cap,
        );
        F.stroke(2, x, z, x + Math.cos(a) * L, z + Math.sin(a) * L, wid + 0.2, hot, 0.4);
        F.stroke(1, x, z, x + Math.cos(a) * L, z + Math.sin(a) * L, wid + 0.3, 120, 0.5);
      };
    if (e.kind === KIND.BRUTE) {
      this.flats.show(3, x, z, 0, 3.22, 3.22, w, 2.4, 0.4, 0.12);
      F.stroke(2, x, z, x, z, 3.2, hot, 0.12);
      F.stroke(1, x, z, x, z, 3.2, 130, 0.3);
    } else if (e.kind === KIND.BOMBER) {
      this.flats.show(3, x, z, 0, 2.64, 2.64, w, 2.6, 0.75, 0.15);
      F.stroke(2, x, z, x, z, 2.6, hot, 0.12);
    } else if (e.kind === KIND.ARCHER) lane(11, 0.28);
    else if (e.kind === KIND.RUNNER || e.kind === KIND.SHADOW) {
      const shape = lungeLane(e.ax, e.ay, longStep, e.kind === KIND.RUNNER);
      lane(shape.midpoint * 2, shape.radius, shape.radius);
    }
  }
  private camera(g: Sim, x: number, z: number, dt: number) {
    if (this.calm) this.zoom = 0;
    const c = this.world.camera,
      tall = Math.max(1, 1.25 / c.aspect),
      play = this.shot === "play" || this.shot === "draft",
      P = this.tmp,
      L = new THREE.Vector3();
    let fov = 36;
    const lead = play && this.aim ? 1.1 : 0,
      lx = this.vx * 0.13 + (this.aim?.x ?? 0) * lead,
      lz = this.vz * 0.13 + (this.aim?.z ?? 0) * lead;
    if (this.shot === "menu") {
      const s = Math.sin(shared.uTime.value * 0.16),
        wide = c.aspect > 1 ? 1 : 0;
      P.set(x - 0.45 * wide + s * 0.35, 1.05, z + 5.4 + (1 - wide) * 2.6);
      L.set(x - 0.85 * wide + s * 0.12, 2.15 + (1 - wide) * 0.75, z - 3);
      fov = wide ? 46 : 58;
    } else if (this.shot === "dead") {
      const a = shared.uTime.value * 0.1;
      P.set(x + Math.sin(a) * 6, 5.2 * tall, z + 7.4 * tall);
      L.set(x, 0.4, z - 0.4);
    } else {
      const d = (this.shot === "draft" ? 0.62 : 1) * Math.min(1.45, tall) * (1 - 0.05 * this.zoom);
      L.set(x + lx, 0.4, z + lz + 0.2);
      P.set(L.x, 16.4 * d, L.z + 17 * d);
      fov = 38;
    }
    shared.uDip.value = mixn(
      shared.uDip.value,
      this.shot === "menu" ? 0.3 : -0.02,
      this.snap ? 1 : Math.min(1, dt * 2),
    );
    const f = this.snap ? 1 : 1 - Math.exp(-dt * (this.shot === "play" ? 7 : 2.6));
    this.snap = false;
    this.shotK = mixn(this.shotK, play ? 1 : 0, f);
    this.camP.lerp(P, f);
    this.camL.lerp(L, f);
    this.camFov = mixn(this.camFov, fov, f);
    this.zoom *= Math.exp(-dt * 4);
    this.trauma = Math.max(0, this.trauma - dt * 2.1);
    const q = this.calm ? 0 : this.trauma ** 2 * 0.62,
      t = shared.uTime.value;
    c.position
      .copy(this.camP)
      .add(new THREE.Vector3(Math.sin(t * 83) * q, Math.sin(t * 71 + 2) * q * 0.7, Math.sin(t * 97 + 4) * q));
    c.fov = this.camFov - this.zoom * 1.2;
    c.updateProjectionMatrix();
    c.lookAt(this.camL);
    this.camF.set(this.shot === "menu" ? x : this.camL.x, 0, this.shot === "menu" ? z : this.camL.z);
  }
  /** Jump-cut instead of gliding. */
  cut() {
    this.snap = true;
  }
  /** Screen position of a point in the field, in CSS pixels. */
  project(x: number, y: number, z: number) {
    const v = this.tmp.set(x, y, z);
    v.y -= ((x - this.camF.x) ** 2 + (z - this.camF.z) ** 2) * shared.uBend.value;
    v.project(this.world.camera);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
  }
  /** Direction on the ground from the hero to a screen point. */
  toward(sx: number, sy: number) {
    const h = this.project(this.hx, 0.6, this.hz),
      dx = sx - h.x,
      dy = (sy - h.y) * 1.26,
      l = Math.hypot(dx, dy);
    return l < 14 ? null : { x: dx / l, z: dy / l };
  }
}
export { ARENA, UPS };
