"use client";

import { navigateRadios } from "@/lib/useKeyboard";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { DIFFICULTIES, useGame, getPb, activeMutator, type DifficultyId } from "@/lib/gameStore";
import { sfx, startMusic } from "@/lib/sound";
import { CharacterSelect } from "@/components/game/hud/CharacterSelect";
import { ClaimPanel, SavedScores } from "@/components/game/hud/ClaimPanel";
import Leaderboard from "@/components/ui/Leaderboard";
import { BIG, SITE_GOAL } from "@/lib/game/scale";
import { Milestones } from "./Milestones";

const DIFF_IDS = Object.keys(DIFFICULTIES) as DifficultyId[];

/** Title screen: pick a hero, pick a difficulty, play. */
export function MenuScreen() {
  const character = useGame((s) => s.character);
  const pb = useGame((s) => s.pb);
  const pending = useGame((s) => s.pending);
  const mutator = activeMutator();
  const [diff, setDiff] = useState<DifficultyId>(() => pending?.diff ?? "normal");
  const [showBoard, setShowBoard] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (BIG && url.searchParams.get("practice") === "1") {
      url.searchParams.delete("practice");
      window.history.replaceState(null, "", url);
      useGame.getState().startPractice();
    }
  }, []);

  // keep the store's per-character/difficulty PB in sync with the selection
  useEffect(() => {
    useGame.setState({ pb: getPb(character, diff) });
  }, [character, diff]);

  const play = () => {
    // user gesture — unlocks the AudioContext
    startMusic();
    sfx.ui();
    useGame.getState().start(diff);
  };
  const unclaimed = !!pending && pending.score > 0 && !pending.claimed;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="pointer-events-auto absolute inset-0 z-50 overflow-y-auto bg-space/55 backdrop-blur-[2px] max-md:fixed"
    >
      <div className="grid min-h-full place-items-center p-4">
        <div className="panel w-full max-w-lg p-6 max-sm:p-4">
          <p className="label">x1.world</p>
          <h1 className="font-display text-4xl font-bold leading-none tracking-tight max-sm:text-3xl">
            Ninja Survivors
          </h1>
          <p className="mt-2 text-sm text-ink-dim">
            Survive the horde, {BIG ? `collect ${SITE_GOAL} project beacons` : "capture every project"}, then slay the boss.
          </p>

          <SavedScores />
          {unclaimed && (
            <div className="mt-4 rounded-xl bg-white/[0.04] p-3">
              <p className="mb-2 text-sm">
                Last run: <span className="font-semibold tabular-nums">{pending.score.toLocaleString()}</span>
              </p>
              {pending.recap && <button type="button" className="btn btn-ghost mb-2 !px-0" onClick={() => useGame.getState().reviewPending()}>Review run</button>}
              <ClaimPanel />
            </div>
          )}

          <div className="mt-5">
            <CharacterSelect />
          </div>

          <p className="label mt-5">Difficulty</p>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl bg-black/30 p-1" role="radiogroup" onKeyDown={navigateRadios} aria-label="Difficulty">
            {DIFF_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                tabIndex={id === diff ? 0 : -1}
                aria-checked={id === diff}
                onClick={() => {
                  if (id === diff) return;
                  sfx.ui();
                  setDiff(id);
                }}
                className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                  id === diff ? "bg-white/10 text-ink" : "text-ink-dim hover:text-ink"
                }`}
              >
                {DIFFICULTIES[id].name}
                <span className="ml-1 text-xs font-normal text-ink-dim">{DIFFICULTIES[id].scoreMult}×</span>
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-ink-dim">{DIFFICULTIES[diff].desc}</p>

          {mutator.id !== "none" && (
            <p className="mt-3 text-sm">
              <span className="label !text-cyan">This week</span>{" "}
              <span className="font-semibold">{mutator.name}</span>{" "}
              <span className="text-ink-dim">— {mutator.desc}</span>
            </p>
          )}

          {/* the world is fixed at page load (lib/game/scale.ts), so switching is a
              plain navigation; each world keeps its own rules and leaderboard */}
          <p className="mt-3 text-xs text-ink-dim">
            {BIG ? "Big world" : "Classic world"} · own leaderboard ·{" "}
            <a href={BIG ? "/?world=classic" : "/"} className="underline underline-offset-2 hover:text-ink">
              {BIG ? "play the original small planet" : "play the big world"}
            </a>
          </p>

          <div className="sticky bottom-0 -mx-1 mt-5 bg-gradient-to-t from-[rgba(8,12,26,0.95)] from-60% px-1 pb-1 pt-2">
            <p className="mb-2 text-center text-xs text-ink-dim game-keyboard">
              WASD / arrows to move · auto-attack{BIG ? " · Space to dash" : ""}
            </p>
            <p className="mb-2 text-center text-xs text-ink-dim game-touch">
              Drag the stick to move · attacks are automatic
            </p>
            <button type="button" onClick={play} className="btn btn-primary w-full !min-h-[52px] !text-lg">
              Play
            </button>
            {BIG ? <button type="button" className="btn btn-secondary mt-2 w-full" onClick={() => {
              startMusic(); useGame.getState().startPractice();
            }}>Practice controls · safe &amp; unranked</button> : <button type="button" className="btn btn-secondary mt-2 w-full" onClick={() => {
              // World scale is fixed when modules load, so switching requires a full navigation.
              // eslint-disable-next-line @next/next/no-location-assign-relative-destination
              window.location.href = "/?practice=1";
            }}>Practice controls in the big world</button>}
            <div className="mt-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  startMusic();
                  useGame.getState().quit();
                }}
                className="btn btn-ghost !px-0"
              >
                Explore the world
              </button>
              {pb > 0 && <span className="text-sm text-ink-dim">Best {pb.toLocaleString()}</span>}
              <button type="button" onClick={() => setShowBoard((v) => !v)} className="btn btn-ghost !px-0">
                {showBoard ? "Hide leaderboard" : "Leaderboard"}
              </button>
            </div>
          </div>

          <Milestones />

          <a
            href="/one-more-block"
            className="mt-3 inline-flex min-h-11 items-center rounded-md px-3 font-mono text-xs text-cyan underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-cyan"
          >
            Play One More Block · X1 testnet →
          </a>

          {showBoard && (
            <div className="mt-3 border-t border-white/10 pt-4">
              <Leaderboard initialDiff={diff} limit={10} />
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
