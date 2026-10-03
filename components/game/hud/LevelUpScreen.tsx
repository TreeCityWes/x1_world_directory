"use client";

import { useEffect } from "react";
import { motion } from "framer-motion";
import { UPGRADES, upgradeView, useGame } from "@/lib/gameStore";

// dingbat glyphs (not emoji) so upgrade cards read at a glance
const UPGRADE_ICON: Record<string, string> = {
  damage: "✦",
  firerate: "≫",
  multishot: "⁂",
  speed: "➤",
  magnet: "◎",
  vitality: "✚",
  katana: "⚔",
  arcnode: "↯",
  halo: "◉",
  armor: "⛨",
  lifesteal: "❖",
  regen: "↻",
  crit: "◈",
  bladestorm: "❂",
  tempest: "✺",
  whirlwind: "❋",
  chainreaction: "⌁",
  meltdown: "♨",
};

/** Level-up: pick one of three. Number keys 1–3 pick too. */
export function LevelUpScreen() {
  const level = useGame((s) => s.hud.level);
  const upgrades = useGame((s) => s.hud.upgrades);
  const choices = useGame((s) => s.choices);
  const pick = useGame((s) => s.pick);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= choices.length) pick(choices[n - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choices, pick]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12 }}
      className="pointer-events-auto absolute inset-0 z-50 grid place-items-center overflow-y-auto bg-space/60 p-4 backdrop-blur-[2px] max-md:fixed"
    >
      <div className="w-full max-w-2xl text-center">
        <p className="label !text-gold">Level {level}</p>
        <h2 className="font-display text-3xl font-bold tracking-tight">Choose an upgrade</h2>
        <div className="mt-5 grid grid-cols-3 gap-3 max-md:grid-cols-1">
          {choices.map((id, i) => {
            const u = UPGRADES.find((x) => x.id === id);
            if (!u) return null;
            const view = upgradeView(id);
            const nextLv = (upgrades[id] ?? 0) + 1;
            const isEvo = !!u.requires;
            return (
              <motion.button
                key={id}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05, duration: 0.15 }}
                onClick={() => pick(id)}
                className={`panel p-4 text-left transition-colors hover:bg-[rgba(20,28,52,0.95)] ${
                  isEvo ? "!border-gold/70" : "hover:!border-white/30"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-2xl leading-none ${isEvo ? "text-gold" : "text-cyan"}`}>
                    {UPGRADE_ICON[id] ?? "✦"}
                  </span>
                  <span className="label">{isEvo ? "Evolution" : `Lv ${nextLv}/${u.maxLevel}`}</span>
                </div>
                <p className={`mt-2 text-base font-semibold ${isEvo ? "text-gold" : ""}`}>{view.name}</p>
                <p className="mt-1 text-sm leading-snug text-ink-dim">{view.desc(nextLv)}</p>
                <p className="mt-3 text-xs text-ink-dim/60 max-md:hidden">Press {i + 1}</p>
              </motion.button>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}
