/** Keyboard, mouse, touch and gamepad, all reduced to one byte per tick. */
import { DASH_BIT, heading, type Sim } from "./sim.ts";
import type { View } from "./view.ts";

export class Input {
  private readonly keys = new Set<string>();
  private mouse: { x: number; y: number; t: number } | null = null;
  private stick: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  private flick: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
  private want = 0;
  private wantDir: { x: number; z: number } | null = null;
  private padDash = false;
  touch = matchMedia("(pointer: coarse)").matches;
  onKey: (k: string) => void = () => {};
  onDash: () => void = () => {};
  constructor(
    el: HTMLElement,
    private readonly view: View,
    private readonly live: () => boolean,
  ) {
    addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if ((e.code === "Space" || e.code === "Enter") && e.target instanceof HTMLButtonElement) return;
      this.keys.add(e.code);
      if (this.live()) {
        if (e.code === "Escape") e.preventDefault(); // Do not dismiss the pause dialog with the same keydown.
        if (e.code === "Space" || e.code === "KeyJ") {
          e.preventDefault();
          this.mouse = null;
          const m = this.move();
          const l = m && Math.hypot(m.x, m.z);
          this.press(m && l ? { x: m.x / l, z: m.z / l } : null);
        }
        if (e.code.startsWith("Arrow")) e.preventDefault();
      }
      this.onKey(e.code);
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => {
      this.clear();
    });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") this.mouse = { x: e.clientX, y: e.clientY, t: performance.now() };
      else if (this.flick?.id === e.pointerId) {
        this.flick.x = e.clientX;
        this.flick.y = e.clientY;
      } else if (this.stick?.id === e.pointerId) {
        const s = this.stick;
        s.x = e.clientX;
        s.y = e.clientY;
        const dx = s.x - s.x0,
          dy = s.y - s.y0,
          l = Math.hypot(dx, dy);
        if (l > 62) {
          s.x0 = s.x - (dx / l) * 62;
          s.y0 = s.y - (dy / l) * 62;
        }
      }
    });
    el.addEventListener("pointerdown", (e) => {
      if (!this.live()) return;
      if (e.pointerType === "mouse") {
        this.mouse = { x: e.clientX, y: e.clientY, t: performance.now() };
        this.press(this.view.toward(e.clientX, e.clientY), true);
        return;
      }
      this.touch = true;
      if (e.clientX < innerWidth * 0.5 && !this.stick)
        this.stick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
      else if (e.clientX >= innerWidth * 0.5 && !this.flick)
        this.flick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
    });
    const up = (e: PointerEvent) => {
      if (this.stick?.id === e.pointerId) this.stick = null;
      if (this.flick?.id === e.pointerId) {
        const dx = e.clientX - this.flick.x0,
          dy = e.clientY - this.flick.y0,
          l = Math.hypot(dx, dy);
        this.flick = null;
        if (this.live()) this.press(l > 22 ? { x: dx / l, z: dy / l } : null);
      }
    };
    addEventListener("pointerup", up);
    addEventListener("pointercancel", (e) => {
      if (this.stick?.id === e.pointerId) this.stick = null;
      if (this.flick?.id === e.pointerId) this.flick = null;
    });
  }
  private precise = false;
  private press(dir: { x: number; z: number } | null, precise = false) {
    this.precise = precise;
    this.want = 6;
    this.wantDir = dir;
    this.onDash();
  }
  /** True while a dash is waiting for its tick, so the loop can run one early. */
  get urgent() {
    return this.want === 6;
  }
  /** Has the player done anything yet? */
  any() {
    return this.want > 0 || !!this.move();
  }
  clear() {
    this.keys.clear();
    this.mouse = null;
    this.wantDir = null;
    this.padDash = false;
    this.want = 0;
    this.stick = this.flick = null;
  }
  get pad() {
    const s = this.stick;
    return s ? { x0: s.x0, y0: s.y0, dx: s.x - s.x0, dy: s.y - s.y0 } : null;
  }
  private move() {
    let x = 0,
      z = 0;
    const k = this.keys;
    if (k.has("KeyA") || k.has("ArrowLeft")) x--;
    if (k.has("KeyD") || k.has("ArrowRight")) x++;
    if (k.has("KeyW") || k.has("ArrowUp")) z--;
    if (k.has("KeyS") || k.has("ArrowDown")) z++;
    const s = this.stick;
    if (s) {
      const dx = s.x - s.x0,
        dy = s.y - s.y0;
      if (Math.hypot(dx, dy) > 9) {
        x = dx;
        z = dy;
      }
    }
    const g = navigator.getGamepads?.()?.[0];
    if (g) {
      if (Math.hypot(g.axes[0], g.axes[1]) > 0.28) {
        x = g.axes[0];
        z = g.axes[1];
      }
      const d = !!(g.buttons[0]?.pressed || g.buttons[7]?.pressed || g.buttons[5]?.pressed);
      if (d && !this.padDash) {
        const a = Math.hypot(g.axes[2] ?? 0, g.axes[3] ?? 0);
        this.press(a > 0.4 ? { x: g.axes[2] / a, z: g.axes[3] / a } : null);
      }
      this.padDash = d;
    }
    return x || z ? { x, z } : null;
  }
  /** Where a dash would go right now. */
  aim(g: Sim): { x: number; z: number } | null {
    if (this.flick) {
      const f = this.flick,
        x = f.x - f.x0,
        z = f.y - f.y0,
        l = Math.hypot(x, z);
      if (l > 22) return this.assist(g, { x: x / l, z: z / l }, 0.8);
    }
    if (!this.touch && this.mouse && performance.now() - this.mouse.t < 9000)
      return this.view.toward(this.mouse.x, this.mouse.y);
    const m = this.move();
    let d = m;
    if (d) {
      const l = Math.hypot(d.x, d.z);
      d = { x: d.x / l, z: d.z / l };
    }
    return this.assist(g, d, d ? 0.55 : -1);
  }
  /** Bend a coarse direction onto the best nearby target. */
  private assist(g: Sim, d: { x: number; z: number } | null, cone: number) {
    let best = -1,
      out = d;
    for (let i = 0; i < g.hi; i++) {
      const e = g.enemy(i);
      if (e.hp <= 0 || e.st === 0) continue;
      const x = e.x - g.px,
        z = e.y - g.py,
        l = Math.hypot(x, z);
      if (l > 7.5 || l < 0.1) continue;
      const dot = d ? (x * d.x + z * d.z) / l : 1;
      if (dot < cone) continue;
      const s = dot * 1.4 + 1 - l / 9;
      if (s > best) {
        best = s;
        out = { x: x / l, z: z / l };
      }
    }
    return out;
  }
  sample(g: Sim): number {
    const m = this.move();
    let b = m ? heading(m.x, m.z) : 0;
    if (this.want > 0) {
      if (!g.dashT) this.want--;
      if (g.charges > 0 && g.dashT === 0) {
        const d = this.wantDir ? (this.precise ? this.wantDir : this.assist(g, this.wantDir, 0.8)) : this.aim(g);
        this.want = 0;
        b = (d ? heading(d.x, d.z) : b) | DASH_BIT;
      }
    }
    return b;
  }
}
