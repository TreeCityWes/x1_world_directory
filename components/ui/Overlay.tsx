"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useWorld } from "@/lib/store";
import { useGame } from "@/lib/gameStore";
import { watchWalletProvider } from "@/lib/profile";
import {
  isMuted,
  isMusicMuted,
  startMusic,
  subscribeMute,
  subscribeMusicMute,
  toggleMute,
  toggleMusicMute,
} from "@/lib/sound";
import { isTyping } from "@/lib/useKeyboard";
import FocusHeader from "@/components/ui/FocusHeader";
import ArrivalIntro from "@/components/ui/ArrivalIntro";
import TouchPad from "@/components/ui/TouchPad";
import GameHUD from "@/components/game/GameHUD";
import { BigWorldHUD } from "@/components/game/hud/BigWorldHUD";
import { BIG } from "@/lib/game/scale";
import { moveState } from "@/lib/gameState";
import { touchStick, touchDrag } from "@/lib/touchInput";

/** Explore-mode chrome: back to the game, sound, wordmark, directory link. */
function ExploreChrome() {
  const muted = useSyncExternalStore(subscribeMute, isMuted, () => false);
  const musicMuted = useSyncExternalStore(subscribeMusicMute, isMusicMuted, () => false);

  return (
    <>
      <div className="pointer-events-auto absolute left-4 top-3 flex items-center gap-3">
        <button type="button" onClick={() => useGame.getState().openMenu()} className="btn btn-primary">
          ⚔ Play the game
        </button>
        <p className="text-xs text-ink-dim max-md:hidden">WASD to walk · drag to spin · E to lock</p>
      </div>
      <div className="pointer-events-auto absolute right-4 top-3 flex gap-1">
        <button
          type="button"
          onClick={() => toggleMute()}
          aria-pressed={!muted}
          className="btn btn-ghost !min-h-9 text-sm"
        >
          Sound {muted ? "off" : "on"}
        </button>
        <button
          type="button"
          onClick={() => toggleMusicMute()}
          aria-pressed={!musicMuted}
          className="btn btn-ghost !min-h-9 text-sm"
        >
          Music {musicMuted ? "off" : "on"}
        </button>
      </div>

      <div className="absolute bottom-4 left-5 max-md:bottom-3">
        <p className="font-display text-5xl font-bold leading-none tracking-tighter max-md:text-2xl">
          x1<span className="text-gold">.world</span>
        </p>
        <p className="mt-1 text-xs text-ink-dim/70 max-md:hidden">
          Unofficial fan experience · not affiliated with the X1 Foundation
        </p>
      </div>
      <a
        href="#directory"
        className="pointer-events-auto absolute bottom-4 left-1/2 -translate-x-1/2 text-xs text-ink-dim transition-colors hover:text-ink max-md:hidden"
      >
        Ecosystem directory ↓
      </a>
      <a
        href="https://x1.ninja"
        target="_blank"
        rel="noopener noreferrer"
        className="pointer-events-auto absolute bottom-4 right-5 text-xs text-ink-dim transition-colors hover:text-ink max-md:hidden"
      >
        x1.ninja ↗
      </a>
      <FocusHeader />
    </>
  );
}

/**
 * Everything drawn over the world canvas. Keys: E locks a project (explore),
 * P/Esc pause and resume, Esc leaves the results screen.
 */
export default function Overlay() {
  const mode = useGame((s) => s.mode);

  // ambient bed starts once the player leaves the title (the Play button also
  // calls startMusic() so the AudioContext unlocks on a real gesture)
  useEffect(() => {
    if (mode !== "menu") startMusic();
  }, [mode]);

  // one wallet listener for the whole app (account switches, disconnects)
  useEffect(() => watchWalletProvider(), []);

  useEffect(() => {
    const suspend = () => {
      touchStick.x = touchStick.y = 0;
      touchStick.active = touchDrag.globe = false;
      moveState.dashReq = false;
      useGame.getState().pause();
    };
    const visibility = () => { if (document.hidden) suspend(); };
    window.addEventListener("blur", suspend);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", suspend);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const world = useWorld.getState();
      const game = useGame.getState();
      if (e.code === "KeyE" && game.mode === "explore" && world.nearId) world.select(world.nearId);
      if (e.code === "KeyP" || e.code === "Escape") {
        if (game.mode === "play") game.pause();
        else if (game.mode === "paused") game.resume();
        else if (e.code === "Escape") {
          if (game.mode === "won" || game.mode === "dead" || game.mode === "timeup") game.openMenu();
          else if (game.mode === "explore") world.select(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {mode === "explore" && <ExploreChrome />}
      <ArrivalIntro />
      <GameHUD />
      <TouchPad />
      {BIG && <BigWorldHUD />}
    </div>
  );
}
