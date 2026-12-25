"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useGame } from "@/lib/gameStore";
import { RunHUD } from "@/components/game/hud/RunHUD";
import { CaptureBanner } from "@/components/game/hud/CaptureFX";
import { MenuScreen } from "@/components/game/hud/MenuScreen";
import { LevelUpScreen } from "@/components/game/hud/LevelUpScreen";
import { PauseScreen } from "@/components/game/hud/PauseScreen";
import { ResultsScreen } from "@/components/game/hud/ResultsScreen";
import { TutorialOverlay } from "@/components/game/hud/TutorialOverlay";
import { PracticeHUD } from "@/components/game/hud/PracticeHUD";

/**
 * Game UI over the world pane: Title → Play (HUD) → Results, with pause and
 * level-up as modal layers. Renders nothing in explore mode.
 */
export default function GameHUD() {
  const mode = useGame((s) => s.mode);
  const practicePhase = useGame((s) => s.practicePhase);
  const hit = useGame((s) => s.hud.hit);
  const time = useGame((s) => s.hud.time);
  const bossCard = useGame((s) => s.bossCard);
  const bossCardAt = useGame((s) => s.bossCardAt);

  if (mode === "explore") return null;
  const inRun = mode === "play" || mode === "levelup" || mode === "paused";
  // timed on run.t so it survives pauses
  const bossCardVisible = mode === "play" && !!bossCard && bossCardAt > 0 && time >= bossCardAt && time - bossCardAt < 2.5;

  return (
    <>
      {inRun && <RunHUD />}
      {mode === "play" && !practicePhase && <TutorialOverlay />}
      {practicePhase && <PracticeHUD />}
      {mode === "play" && <CaptureBanner />}

      {/* damage edge flash */}
      <AnimatePresence>
        {hit && mode === "play" && (
          <motion.div
            key="hit"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.06 } }}
            exit={{ opacity: 0, transition: { duration: 0.25 } }}
            className="pointer-events-none absolute inset-0 z-30"
            style={{ boxShadow: "inset 0 0 60px 16px rgba(224, 86, 63, 0.3)" }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {bossCardVisible && (
          <motion.div
            key={bossCardAt}
            initial={{ opacity: 0, scale: 1.08 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-none absolute inset-x-0 top-20 z-40 grid place-items-center max-md:top-24"
          >
            <div className="panel px-5 py-2 text-center ring-1 ring-danger-bright/50">
              <p className="label !text-danger-bright">Boss</p>
              <p className="font-display text-xl font-bold text-danger-bright">{bossCard}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>{mode === "paused" && practicePhase !== "done" && <PauseScreen key="pause" />}</AnimatePresence>
      <AnimatePresence>{mode === "menu" && <MenuScreen key="menu" />}</AnimatePresence>
      <AnimatePresence>{mode === "levelup" && <LevelUpScreen key="levelup" />}</AnimatePresence>
      <AnimatePresence>
        {(mode === "won" || mode === "dead" || mode === "timeup") && <ResultsScreen key="results" />}
      </AnimatePresence>
    </>
  );
}
