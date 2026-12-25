import { UPGRADES, upgradeView } from "@/lib/gameStore";
import type { PendingRun } from "@/lib/pendingRun";

export function nearestEvolution(upgrades: Record<string, number>) {
  return UPGRADES.filter(u => u.requires && !upgrades[u.id]).map(u => ({
    id: u.id,
    ingredients: u.requires!.map(id => ({ id, level: upgrades[id] ?? 0, max: UPGRADES.find(x => x.id === id)!.maxLevel })),
    remaining: u.requires!.reduce((n, id) => n + Math.max(0, UPGRADES.find(x => x.id === id)!.maxLevel - (upgrades[id] ?? 0)), 0),
  })).sort((a, b) => a.remaining - b.remaining)[0] ?? null;
}

export function nextRunTarget(pending: PendingRun) {
  if (pending.stats.win) return "Clear the world with a different hero on the same difficulty. Each hero has a different starting weapon and playstyle.";
  if (pending.stats.captured === 0) return pending.world === "big"
    ? "Collect your first project: follow a gold arrow and run through its glowing ring."
    : "Capture your first project: follow a gold arrow and touch its glowing pad.";
  const recap = pending.recap;
  const nearest = recap ? nearestEvolution(recap.upgrades) : null;
  if (nearest && nearest.remaining <= 3) {
    const name = upgradeView(nearest.id, recap!.character).name;
    return nearest.remaining === 0 ? `Evolve ${name}: max its two ingredients again, then choose its gold card at the next level-up.`
      : `Aim for ${name}: focus your upgrade choices on its two ingredients (${nearest.remaining} more ingredient levels than this build).`;
  }
  return `Aim for ${Math.max(pending.score, recap?.previousBest ?? 0) + 1} points on ${pending.diff}. Capture another project early for a permanent boost.`;
}
