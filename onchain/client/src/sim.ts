/** Typed window onto the Rust game core. Offsets mirror `omb_core::Game`. */
export const TPS = 30;
export const U = 1024;
export const MAX_E = 96,
  MAX_S = 12,
  MAX_B = 20,
  MAX_X = 8,
  UPS = 16;
export const GAME_SIZE = 3000;
export const PHASE = { DRAFT: 0, FIGHT: 1, DEAD: 2, BANKED: 3 } as const;
export const KIND = { GRUNT: 0, RUNNER: 1, ARCHER: 2, BRUTE: 3, BOMBER: 4, SHADOW: 5 } as const;
export const ST = { SPAWN: 0, CHASE: 1, WIND: 2, ACT: 3, REST: 4, STUN: 5 } as const;
export const EV = {
  DASH: 1,
  KILL: 2,
  HIT: 3,
  HURT: 4,
  THROW: 5,
  ZAP: 6,
  BOOM: 7,
  WAVE_CLEAR: 8,
  DEATH: 9,
  HEAL: 10,
  SHOT: 11,
  DASH_END: 12,
  COUNTER: 13,
  SLAM: 14,
  BOSS: 15,
  SPAWN: 16,
  COMBO_LOST: 17,
} as const;
export const DASH_BIT = 64;
const E0 = 100,
  S0 = 2404,
  B0 = 2548,
  X0 = 2868;

type Exports = {
  memory: WebAssembly.Memory;
  game_ptr(): number;
  game_size(): number;
  ev_ptr(): number;
  scratch_ptr(): number;
  init(): void;
  deal(lo: number, hi: number): void;
  deal_from_hash(): void;
  pick(i: number, lo: number, hi: number): number;
  bank(): number;
  step(input: number): number;
};
export type GameEvent = { k: number; x: number; y: number; a: number };

export class Sim {
  readonly bytes: Uint8Array;
  readonly v: DataView;
  private readonly evs: Int32Array;
  private readonly scratch: Uint8Array;
  private readonly x: Exports;
  constructor(x: Exports) {
    this.x = x;
    if (x.game_size() !== GAME_SIZE) throw Error(`core is ${x.game_size()} bytes, client expects ${GAME_SIZE}`);
    this.bytes = new Uint8Array(x.memory.buffer, x.game_ptr(), GAME_SIZE);
    this.v = new DataView(x.memory.buffer, x.game_ptr(), GAME_SIZE);
    this.evs = new Int32Array(x.memory.buffer, x.ev_ptr(), 1024);
    this.scratch = new Uint8Array(x.memory.buffer, x.scratch_ptr(), 64);
  }
  static async load(wasm: BufferSource): Promise<Sim> {
    const { instance } = (await WebAssembly.instantiate(wasm, {})) as unknown as {
      instance: WebAssembly.Instance;
    };
    return new Sim(instance.exports as unknown as Exports);
  }
  init(champion: Uint8Array = new Uint8Array(UPS)) {
    this.scratch.set(champion.subarray(0, UPS));
    this.x.init();
  }
  deal(lo: number, hi: number) {
    this.x.deal(lo, hi);
  }
  dealFromHash(hash: Uint8Array, run: Uint8Array) {
    this.scratch.set(hash, 0);
    this.scratch.set(run, 32);
    this.x.deal_from_hash();
  }
  pick(i: number, lo = 0, hi = 0) {
    return this.x.pick(i, lo, hi) === 1;
  }
  bank() {
    return this.x.bank() === 1;
  }
  /** What the program does to a run whose moves arrive too late. */
  late() {
    this.v.setUint32(8, this.score >>> 1, true);
    this.bytes[41] = PHASE.DEAD;
    this.bytes[58] = 6;
  }
  step(input: number): GameEvent[] {
    const n = this.x.step(input),
      out: GameEvent[] = [];
    for (let i = 0; i < n; i++)
      out.push({
        k: this.evs[i * 4],
        x: this.evs[i * 4 + 1] / U,
        y: this.evs[i * 4 + 2] / U,
        a: this.evs[i * 4 + 3],
      });
    return out;
  }
  restore(b: Uint8Array) {
    this.bytes.set(b.subarray(0, GAME_SIZE));
  }

  get score() {
    return this.v.getUint32(8, true);
  }
  get tick() {
    return this.v.getUint32(12, true);
  }
  get kills() {
    return this.v.getUint32(16, true);
  }
  get px() {
    return this.v.getInt32(20, true) / U;
  }
  get py() {
    return this.v.getInt32(24, true) / U;
  }
  get waveTick() {
    return this.v.getUint16(28, true);
  }
  get combo() {
    return this.v.getUint16(30, true);
  }
  get bestCombo() {
    return this.v.getUint16(32, true);
  }
  get left() {
    return this.v.getUint16(34, true);
  }
  get alive() {
    return this.v.getUint16(36, true);
  }
  get blood() {
    return this.v.getUint16(38, true);
  }
  get wave() {
    return this.bytes[40];
  }
  get phase() {
    return this.bytes[41];
  }
  get face() {
    return this.bytes[42];
  }
  get hearts() {
    return this.bytes[43];
  }
  get maxHearts() {
    return this.bytes[44];
  }
  get dashT() {
    return this.bytes[45];
  }
  get dashDir() {
    return this.bytes[46];
  }
  get dashKills() {
    return this.bytes[48];
  }
  get charges() {
    return this.bytes[49];
  }
  get recharge() {
    return this.bytes[50];
  }
  get iframes() {
    return this.bytes[51];
  }
  get comboT() {
    return this.bytes[52];
  }
  get hi() {
    return this.bytes[55];
  }
  get killer() {
    return this.bytes[58];
  }
  get technique() {
    return this.bytes[64];
  }
  get guard() {
    return this.bytes[65];
  }
  get bossUp() {
    return this.bytes[59];
  }
  get cards() {
    return [this.bytes[60], this.bytes[61], this.bytes[62]];
  }
  get ups() {
    return this.bytes.subarray(68, 84);
  }
  get boss() {
    return this.bytes.subarray(84, 100);
  }
  get maxCharges() {
    return 2 + this.ups[2];
  }

  /** Slot order is stable for an enemy's whole life. */
  enemy(i: number) {
    const o = E0 + i * 24,
      v = this.v;
    return {
      x: v.getInt32(o, true) / U,
      y: v.getInt32(o + 4, true) / U,
      vx: v.getInt16(o + 8, true) / U,
      vy: v.getInt16(o + 10, true) / U,
      ax: v.getInt16(o + 12, true) / U,
      ay: v.getInt16(o + 14, true) / U,
      hp: v.getInt16(o + 16, true),
      kind: this.bytes[o + 18],
      st: this.bytes[o + 19],
      t: this.bytes[o + 20],
      windDuration: this.bytes[o + 22],
      lunges: this.bytes[o + 23],
    };
  }
  star(i: number) {
    const o = S0 + i * 12;
    return { x: this.v.getInt32(o, true) / U, y: this.v.getInt32(o + 4, true) / U, life: this.bytes[o + 9] };
  }
  bullet(i: number) {
    const o = B0 + i * 16;
    return { x: this.v.getInt32(o, true) / U, y: this.v.getInt32(o + 4, true) / U, ttl: this.bytes[o + 12] };
  }
  blast(i: number) {
    const o = X0 + i * 16;
    return {
      x: this.v.getInt32(o, true) / U,
      y: this.v.getInt32(o + 4, true) / U,
      r: this.v.getInt16(o + 8, true) / U,
      t: this.bytes[o + 12],
      hurts: this.bytes[o + 13],
    };
  }
}

/** Nearest of the 32 headings (1..=32) to a direction. */
export function heading(dx: number, dy: number): number {
  return ((Math.round((Math.atan2(dy, dx) / (Math.PI * 2)) * 32) + 32) % 32) + 1;
}

/** A competent stand-in player, for tests, the attract mode and benchmarks. */
export function botInput(g: Sim, skill = 1): number {
  let best = Infinity,
    bx = 0,
    by = 0;
  for (let i = 0; i < g.hi; i++) {
    const e = g.enemy(i);
    if (e.hp <= 0) continue;
    const dx = e.x - g.px,
      dy = e.y - g.py,
      d = dx * dx + dy * dy;
    if (d < best) {
      best = d;
      bx = dx;
      by = dy;
    }
  }
  if (best === Infinity) return heading(-g.px, -g.py) * (Math.hypot(g.px, g.py) > 2 ? 1 : 0);
  if (best < 18 && g.charges > 0 && g.dashT === 0 && g.tick % Math.round(8 / skill) === 0)
    return heading(bx, by) | DASH_BIT;
  const l = Math.sqrt(best) || 1,
    away = best < 14 ? 1 : -0.6;
  return heading((-bx / l) * away - g.px / 12 - (by / l) * 0.7, (-by / l) * away - g.py / 12 + (bx / l) * 0.7);
}

/** A conservative capsule around every possible collision during this charge.
 * Use the actual stored velocity. Integer normalization can change the length. */
export function lungeLane(ax: number, ay: number, longStep: number, runner = false) {
  const radius = (runner ? 900 : 1100) / 1024;
  const reach = Math.hypot(ax, ay) * (runner || longStep > 1 ? 12 : 8);
  return { radius, midpoint: reach / 2, halfLength: reach / 2 + radius };
}
