"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useGame } from "@/lib/gameStore";
import { BIG, SITE_GOAL } from "@/lib/game/scale";

const TUTORIAL_KEY = "x1world_tutorial_v1";

const HINTS: Partial<Record<string, string>> = BIG
  ? {
      move: "Stand inside a gold ring to capture its site · Space to dash through danger",
      "capture-wait": "Stand inside a gold ring to capture its site · Space to dash through danger",
      levelup: `Collect coins to level up · hold ${SITE_GOAL} sites, then slay the boss`,
    }
  : {
      move: "Follow the arrows — walk into a glowing site to capture it",
      "capture-wait": "Follow the arrows — walk into a glowing site to capture it",
      levelup: "Collect coins to level up · capture every site, then slay the boss",
    };

/**
 * First-run hint: one line at the bottom of the screen, never blocking play.
 * Phase transitions are driven by GameLayer / gameStore; skipping lives here.
 */
export function TutorialOverlay() {
  const phase = useGame((s) => s.tutorialPhase);
  const completed = useGame((s) => s.tutorialCompleted);
  const setPhase = useGame((s) => s.setTutorialPhase);
  const hint = completed ? undefined : HINTS[phase];

  const finish = () => {
    try {
      localStorage.setItem(TUTORIAL_KEY, "1");
    } catch {
      // storage blocked — the hint just comes back next visit
    }
    setPhase("done");
  };

  return (
    <AnimatePresence>
      {hint && (
        <motion.div
          key={phase === "levelup" ? "levelup" : "move"}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className="pointer-events-none absolute inset-x-0 bottom-6 z-40 flex justify-center px-4 max-md:bottom-40"
        >
          <div className="panel pointer-events-auto flex items-center gap-3 px-4 py-2.5">
            <p className="text-sm">{hint}</p>
            <button type="button" onClick={finish} className="shrink-0 text-xs text-ink-dim hover:text-ink">
              Skip
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
