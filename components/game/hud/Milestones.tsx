"use client";
import { useGame } from "@/lib/gameStore";
import { MILESTONES } from "@/lib/milestones";

export function Milestones({ earnedOnly = false }: { earnedOnly?: boolean }) {
  const unlocked = useGame(s => s.milestones);
  const earned = useGame(s => s.earnedMilestones);
  if (earnedOnly && !earned.length) return null;
  return <details className="mt-4 rounded-lg bg-white/[0.04] p-3" open={earnedOnly || undefined}>
    <summary className="cursor-pointer text-sm text-gold">{earnedOnly ? "New badges" : `Milestones · ${unlocked.length}/3`}</summary>
    <p className="mt-1 text-xs text-ink-dim">Cosmetic badges saved on this device.</p>
    <ul className="mt-2 space-y-2 text-sm">
      {Object.entries(MILESTONES).filter(([id]) => !earnedOnly || earned.some(x => x === id)).map(([id, badge]) =>
        <li key={id} className={unlocked.some(x => x === id) ? "text-gold" : "text-ink-dim"}>
          <span aria-hidden="true">{unlocked.some(x => x === id) ? "✦" : "◇"} </span>{badge.name}
          <span className="block text-xs text-ink-dim">{badge.desc}</span>
        </li>)}
    </ul>
  </details>;
}
