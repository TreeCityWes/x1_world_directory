"use client";

import { SITE_GOAL } from "@/lib/game/scale";
import { effectiveRunSeconds, useGame } from "@/lib/gameStore";

const TOTAL_SITES = SITE_GOAL;

/**
 * The in-run HUD — three corners, nothing else:
 *   top-left   HP + level/XP
 *   top-center time left
 *   top-right  sites captured (→ BOSS in the finale) + pause
 * Same layout on desktop and phones; the build list lives in the pause menu.
 */
export function RunHUD() {
  const hud = useGame((s) => s.hud);
  const practice = useGame((s) => !!s.practicePhase);
  const remaining = Math.max(0, effectiveRunSeconds() - hud.time);
  const clock = `${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, "0")}`;
  const lowTime = remaining <= 30;
  const hpPct = hud.maxHp > 0 ? Math.max(0, Math.min(1, hud.hp / hud.maxHp)) : 0;
  const xpPct = hud.xpNext > 0 ? Math.min(1, hud.xp / hud.xpNext) : 0;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start justify-between gap-3 px-4 pt-3 max-md:px-3"
      style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
    >
      {/* HP + level */}
      <div className="w-[min(240px,38vw)]">
        <div className="flex items-baseline justify-between">
          <span className="label !text-ink">Lv {hud.level}</span>
          <span className="font-mono text-xs tabular-nums text-ink-dim">
            {Math.ceil(hud.hp)}/{hud.maxHp}
          </span>
        </div>
        <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-black/50 ring-1 ring-white/10">
          <div
            className={`h-full rounded-full transition-[width] duration-150 ${
              hpPct < 0.25 ? "bg-danger-bright" : "bg-danger"
            } ${hud.shield ? "ring-2 ring-cyan" : ""}`}
            style={{ width: `${hpPct * 100}%` }}
          />
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-black/50">
          <div
            className="h-full rounded-full bg-gold transition-[width] duration-150"
            style={{ width: `${xpPct * 100}%` }}
          />
        </div>
      </div>

      {/* time left */}
      <p
        className={`font-display text-2xl font-bold tabular-nums leading-none drop-shadow max-md:text-xl ${
          lowTime ? "text-danger-bright" : "text-ink"
        }`}
        aria-label={practice ? "unranked practice" : "time left"}
      >
        {practice ? "Practice" : clock}
      </p>

      {/* sites → boss, pause */}
      <div className="flex items-start gap-2">
        <div className="text-right">
          {hud.finalBoss ? (
            <p className="font-display text-lg font-bold leading-none text-danger-bright">BOSS</p>
          ) : (
            <p aria-label="projects collected" aria-live="polite" aria-atomic="true" className="font-display text-lg font-bold tabular-nums leading-none text-gold">
              {hud.captured}
              <span className="text-sm text-ink-dim">/{practice ? 1 : TOTAL_SITES}</span>
            </p>
          )}
          <p className="label mt-1">{hud.finalBoss ? "slay it" : "sites"}</p>
        </div>
        <button
          type="button"
          onClick={() => useGame.getState().pause()}
          aria-label="pause"
          className="pointer-events-auto grid h-11 w-11 place-items-center rounded-xl bg-black/40 text-ink ring-1 ring-white/15 transition-colors hover:ring-white/40"
        >
          <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
            <rect x="1" y="1" width="4" height="14" rx="1" fill="currentColor" />
            <rect x="9" y="1" width="4" height="14" rx="1" fill="currentColor" />
          </svg>
        </button>
      </div>
    </div>
  );
}
