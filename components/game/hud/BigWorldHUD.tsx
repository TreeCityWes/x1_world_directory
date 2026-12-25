"use client";

import { useEffect, useRef } from "react";
import { moveState } from "@/lib/gameState";
import { run, useGame } from "@/lib/gameStore";
import { DASH_COOLDOWN } from "@/lib/game/scale";

/**
 * Big-world (`?world=big`) HUD extras: the dash cooldown (a Space/Shift chip
 * on desktop, a thumb button on phones). Both read
 * the 120 Hz sim through a rAF loop that writes the DOM directly — the zustand
 * HUD snapshot only refreshes ~4×/s, too coarse for a 1.3 s cooldown.
 */
export function BigWorldHUD() {
  const mode = useGame((s) => s.mode);
  const dashFill = useRef<HTMLDivElement | null>(null);
  const dashBtn = useRef<HTMLButtonElement | null>(null);
  const dashChip = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (mode !== "play") return;
    let raf = 0;
    const tick = () => {
      const ready = Math.min(1, 1 - (run.dashReadyAt - run.t) / DASH_COOLDOWN);
      const isReady = run.t >= run.dashReadyAt;
      if (dashFill.current) dashFill.current.style.transform = `scaleX(${Math.max(0, ready)})`;
      if (dashBtn.current) dashBtn.current.style.opacity = isReady ? "1" : "0.5";
      if (dashChip.current) dashChip.current.style.opacity = isReady ? "1" : "0.6";

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  if (mode !== "play") return null;

  return (
    <>
      {/* desktop: dash chip */}
      <div
        ref={dashChip}
        className="pointer-events-none absolute bottom-4 left-1/2 z-40 w-28 -translate-x-1/2 game-keyboard"
      >
        <p className="label text-center">Space · dash</p>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-black/50">
          <div ref={dashFill} className="h-full origin-left rounded-full bg-cyan" />
        </div>
      </div>

      {/* phones: dash button, opposite the stick */}
      <button
        ref={dashBtn}
        type="button"
        aria-label="dash"
        className="pointer-events-auto absolute z-40 grid h-20 w-20 select-none place-items-center rounded-full border border-cyan/40 bg-[rgba(9,13,28,0.55)] font-mono text-xs font-semibold uppercase tracking-wider text-cyan backdrop-blur game-touch"
        style={{
          touchAction: "none",
          bottom: "max(1.5rem, env(safe-area-inset-bottom))",
          left: "max(1rem, env(safe-area-inset-left))",
        }}
        onClick={() => {
          moveState.dashReq = true;
        }}
      >
        dash
      </button>
    </>
  );
}
