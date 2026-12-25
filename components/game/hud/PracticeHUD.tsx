"use client";

import { useGame, type PracticePhase } from "@/lib/gameStore";
import { useDialogFocus } from "@/lib/useDialogFocus";

const STEPS: Record<Exclude<PracticePhase, "done">, [string, string]> = {
  move: ["1 / 5 · Move a few steps", "Use WASD or arrow keys. On touch screens, drag the movement stick. You are safe here."],
  attack: ["2 / 5 · Let your weapon work", "Face the marked enemy. Your attacks fire automatically — no attack button needed. This enemy cannot hurt you."],
  pickup: ["3 / 5 · Collect the gold coin", "Walk toward the coin. Coins give XP; in a full run, filling the XP bar lets you choose an upgrade."],
  dash: ["4 / 5 · Try a dash", "Move and press Space or Shift. On touch screens, tap Dash. The short burst lets you dodge through danger."],
  capture: ["5 / 5 · Run through the gold ring", "Follow the gold arrow and enter the glowing ring. The project is collected immediately — keep moving."],
};

function PracticeComplete() {
  const dialog = useDialogFocus();
  return <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="practice-done-title" tabIndex={-1}
    className="pointer-events-auto absolute inset-0 z-50 grid place-items-center overflow-y-auto bg-space/75 p-4 backdrop-blur-sm">
    <div className="panel w-full max-w-sm p-6">
      <p className="label !text-cyan">Practice complete · unranked</p>
      <h2 id="practice-done-title" className="mt-2 font-display text-3xl font-bold">Ready for the horde</h2>
      <p className="mt-3 text-sm text-ink-dim">Move, let your weapon attack, collect coins, dash through danger, and run through project beacons. Your first target: collect one project in a full run.</p>
      <button type="button" data-dialog-autofocus className="btn btn-primary mt-5 w-full" onClick={() => useGame.getState().start("normal")}>Start a real run</button>
      <div className="mt-2 flex gap-2">
        <button type="button" className="btn btn-secondary flex-1" onClick={() => useGame.getState().startPractice()}>Practice again</button>
        <button type="button" className="btn btn-ghost" onClick={() => useGame.getState().openMenu()}>Menu</button>
      </div>
    </div>
  </div>;
}

export function PracticeHUD() {
  const phase = useGame(s => s.practicePhase);
  const mode = useGame(s => s.mode);
  const kills = useGame(s => s.hud.kills);
  const xp = useGame(s => s.hud.xp);
  if (!phase) return null;
  if (phase === "done") return <PracticeComplete />;
  if (mode !== "play") return null;
  const [title, instruction] = STEPS[phase];
  const success = phase === "attack" && kills > 0 ? "Enemy cleared! Your weapon attacks for you." : phase === "pickup" && xp > 0 ? "Coin collected! That is how you earn XP." : null;
  return <section aria-label="Practice instructions" className="pointer-events-auto absolute inset-x-3 top-28 z-40 mx-auto max-w-sm rounded-xl border border-cyan/30 bg-space/90 p-3">
    <div role="status" aria-live="polite" aria-atomic="true">
      <h2 className="text-sm font-semibold text-cyan">{success ?? title}</h2>
      <p className="mt-1 text-sm">{instruction}</p>
    </div>
    <div className="mt-2 flex items-center justify-between">
      <span className="text-xs text-ink-dim">Practice · no score or time limit</span>
      <button type="button" className="btn btn-ghost !min-h-11 !px-2" onClick={() => useGame.getState().openMenu()}>Exit practice</button>
    </div>
  </section>;
}
