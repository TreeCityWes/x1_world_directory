"use client";

import { motion } from "framer-motion";
import { SITE_GOAL } from "@/lib/game/scale";
import { useGame, upgradeView } from "@/lib/gameStore";
import { CHARACTERS } from "@/lib/characters";
import { nearestEvolution, nextRunTarget } from "@/lib/runRecap";
import { ClaimPanel } from "@/components/game/hud/ClaimPanel";
import Leaderboard from "@/components/ui/Leaderboard";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { Milestones } from "./Milestones";

const TOTAL_SITES = SITE_GOAL;

// what actually got you
const DEATH_FLAVOR: Record<string, string> = {
  goblin: "Exploited by a bug",
  gremlin: "Burned by gas fees",
  rug: "Rug pulled",
  "boss:whale": "Swallowed by the Whale",
  "boss:nemesis": "Slain by your own shadow",
};

/** One end-of-run screen for death, time-up and victory. */
export function ResultsScreen() {
  const dialog = useDialogFocus();
  const mode = useGame((s) => s.mode);
  const pending = useGame((s) => s.pending);
  const finalScore = useGame((s) => s.finalScore);
  const pb = useGame((s) => s.pb);
  const newPb = useGame((s) => s.newPb);
  const deathCause = useGame((s) => s.deathCause);
  const claimState = useGame((s) => s.claimState);

  const stats = pending?.stats;
  const recap = pending?.recap;
  const nearest = recap ? nearestEvolution(recap.upgrades) : null;
  const diff = pending?.diff ?? "normal";
  const title =
    mode === "won"
      ? "Ecosystem captured"
      : mode === "timeup"
        ? "Time's up"
        : (DEATH_FLAVOR[deathCause] ?? "Wrecked");
  const tone = mode === "won" ? "text-gold" : mode === "dead" ? "text-danger-bright" : "text-cyan";
  const time = stats ? `${Math.floor(stats.t / 60)}:${String(Math.floor(stats.t % 60)).padStart(2, "0")}` : "–";

  return (
    <motion.div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="results-title"
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="pointer-events-auto absolute inset-0 z-50 overflow-y-auto bg-space/75 backdrop-blur-sm max-md:fixed"
    >
      <div className="grid min-h-full place-items-center p-4">
        <motion.div
          initial={{ y: 12, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="panel w-full max-w-md p-6 max-sm:p-5"
        >
          <h2 id="results-title" className={`label ${tone}`}>{title}</h2>
          <p className="mt-2 font-display text-6xl font-bold tabular-nums tracking-tight max-sm:text-5xl">
            {finalScore.toLocaleString()}
          </p>
          <p className="mt-1 text-sm text-ink-dim">
            {newPb ? (
              <span className="font-semibold text-gold">New personal best</span>
            ) : (
              <>Personal best {pb.toLocaleString()}</>
            )}
            <span className="capitalize"> · {diff}</span>
          </p>

          <dl className="mt-5 grid grid-cols-3 gap-2 text-center">
            {[
              ["Time", time],
              ["Kills", stats?.kills.toLocaleString() ?? "–"],
              ["Sites", stats ? `${stats.captured}/${TOTAL_SITES}` : "–"],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-white/[0.04] py-2">
                <dt className="label">{k}</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>

          {recap && (
            <section className="mt-5 rounded-xl bg-white/[0.04] p-3" aria-label="Run recap">
              <h3 className="label">Your build · {CHARACTERS[recap.character].name}</h3>
              <p className="mt-2 text-sm">
                {Object.entries(recap.upgrades).filter(([, level]) => level > 0).map(([id, level]) =>
                  `${upgradeView(id, recap.character).name} ${level}`).join(" · ") || "Starting weapon — no upgrades collected."}
              </p>
              {Object.values(recap.siteBonuses).some(n => n > 0) && (
                <p className="mt-2 text-xs text-ink-dim">Project boosts: {Object.entries(recap.siteBonuses)
                  .filter(([, n]) => n > 0).map(([id, n]) => `${id === "dmg" ? "damage" : id === "rate" ? "attack rate" : id} +${Math.round(n * 100)}%`).join(" · ")}</p>
              )}
              <h3 className="label mt-3">Nearest evolution</h3>
              {nearest ? <>
                <p className="mt-1 text-sm text-gold">{upgradeView(nearest.id, recap.character).name}</p>
                <p className="text-xs text-ink-dim">{nearest.ingredients.map(i => `${upgradeView(i.id, recap.character).name} ${i.level}/${i.max}`).join(" + ")}</p>
                <p className="mt-1 text-xs">{nearest.remaining === 0 ? "Ingredients ready — one more level-up to choose the evolution." : `${nearest.remaining} ingredient levels away, then one level-up to evolve.`}</p>
              </> : <p className="mt-1 text-sm text-gold">Every evolution unlocked.</p>}
            </section>
          )}
          {pending && <section className="mt-3 rounded-xl border border-cyan/30 p-3">
            <h3 className="label !text-cyan">Next attempt</h3>
            <p className="mt-1 text-sm">{nextRunTarget(pending)}</p>
          </section>}

          <div className="mt-5">
            <Milestones earnedOnly />
            <ClaimPanel />
          </div>

          <div className="mt-5 flex gap-2">
            <button type="button" autoFocus data-dialog-autofocus onClick={() => {
              if (recap) useGame.getState().setCharacter(recap.character);
              useGame.getState().start(diff);
            }} className="btn btn-primary flex-1">
              Play again
            </button>
            <button type="button" onClick={() => useGame.getState().openMenu()} className="btn btn-secondary">
              Menu
            </button>
          </div>

          <div className="mt-6 border-t border-white/10 pt-4">
            <Leaderboard initialDiff={diff} limit={5} refreshKey={claimState.k === "done" ? 1 : 0} />
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
}
