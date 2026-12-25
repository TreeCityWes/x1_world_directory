"use client";

import { UPGRADES, upgradeView, useGame } from "@/lib/gameStore";

/** Recipes make long-term build choices visible without stopping the action. */
export function EvolutionGuide() {
  const upgrades = useGame((s) => s.hud.upgrades);
  const character = useGame((s) => s.character);
  return (
    <details className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 text-left">
      <summary className="cursor-pointer text-sm font-semibold text-gold">Evolution recipes</summary>
      <p className="mt-2 text-xs text-ink-dim">Max both ingredients to unlock a guaranteed evolution choice.</p>
      <ul className="mt-3 space-y-3">
        {UPGRADES.filter((u) => u.requires).map((u) => (
          <li key={u.id} className="text-xs">
            <p className={upgrades[u.id] ? "font-semibold text-gold" : "font-semibold text-ink"}>
              {upgradeView(u.id, character).name}{upgrades[u.id] ? " · Evolved" : ""}
            </p>
            <p className="mt-1 text-ink-dim">
              {u.requires!.map((id) => {
                const max = UPGRADES.find((x) => x.id === id)!.maxLevel;
                return `${upgradeView(id, character).name} ${upgrades[id] ?? 0}/${max}`;
              }).join(" + ")}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
