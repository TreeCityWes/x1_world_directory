"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { SITE_GOAL } from "@/lib/game/scale";
import { UPGRADES, upgradeView, useGame } from "@/lib/gameStore";
import { SoundToggles } from "@/components/game/hud/SoundToggles";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { EvolutionGuide } from "./EvolutionGuide";

const TOTAL_SITES = SITE_GOAL;

/** Pause menu — resume, your build, sound, and the only way out of a run. */
export function PauseScreen() {
  const hud = useGame((s) => s.hud);
  const practice = useGame((s) => !!s.practicePhase);
  const dialog = useDialogFocus();
  const [confirming, setConfirming] = useState(false);
  const owned = Object.entries(hud.upgrades).filter(([id]) => UPGRADES.some((u) => u.id === id));

  return (
    <motion.div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-title"
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12 }}
      className="pointer-events-auto absolute inset-0 z-50 grid place-items-center overflow-y-auto bg-space/70 p-4 backdrop-blur-sm max-md:fixed"
    >
      <div className="panel w-full max-w-sm p-6">
        <h2 id="pause-title" className="font-display text-3xl font-bold tracking-tight">Paused</h2>
        <p className="mt-1 text-sm text-ink-dim">
          {practice ? "Practice · safe and unranked" : <>Lv {hud.level} · {hud.kills} kills · {hud.captured}/{TOTAL_SITES} sites</>}
        </p>

        <p className="label mt-5">Build</p>
        {owned.length === 0 ? (
          <p className="mt-2 text-sm text-ink-dim">{practice ? "Practice uses your starting weapon. Full runs unlock upgrades as you collect coins." : "No upgrades yet — collect coins to level up."}</p>
        ) : (
          <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            {owned.map(([id, lv]) => (
              <li key={id} className="flex justify-between gap-2">
                <span className="truncate">{upgradeView(id).name}</span>
                <span className="tabular-nums text-ink-dim">{lv}</span>
              </li>
            ))}
          </ul>
        )}

        <EvolutionGuide />
        <SoundToggles className="mt-5" />

        <button
          type="button"
          autoFocus
          data-dialog-autofocus
          onClick={() => useGame.getState().resume()}
          className="btn btn-primary mt-5 w-full"
        >
          Resume
        </button>
        {confirming ? (
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => useGame.getState().openMenu()}
              className="btn btn-secondary flex-1 !border-danger/70 !text-danger-bright"
            >
              Quit run
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="btn btn-ghost">
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="btn btn-ghost mt-2 w-full">
            Abandon run
          </button>
        )}
        <p className="mt-3 text-center text-xs text-ink-dim/70">Esc or P to resume</p>
      </div>
    </motion.div>
  );
}
