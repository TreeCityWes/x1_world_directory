"use client";

import { useSyncExternalStore } from "react";
import {
  isMuted,
  isMusicMuted,
  subscribeMute,
  subscribeMusicMute,
  toggleMute,
  toggleMusicMute,
} from "@/lib/sound";

/** Sound + music on/off — lives in the pause menu and the title screen. */
export function SoundToggles({ className = "" }: { className?: string }) {
  const muted = useSyncExternalStore(subscribeMute, isMuted, () => false);
  const musicMuted = useSyncExternalStore(subscribeMusicMute, isMusicMuted, () => false);

  return (
    <div className={`flex gap-2 ${className}`}>
      <button
        type="button"
        onClick={() => toggleMute()}
        aria-pressed={!muted}
        className="btn btn-secondary flex-1"
      >
        Sound {muted ? "off" : "on"}
      </button>
      <button
        type="button"
        onClick={() => toggleMusicMute()}
        aria-pressed={!musicMuted}
        className="btn btn-secondary flex-1"
      >
        Music {musicMuted ? "off" : "on"}
      </button>
    </div>
  );
}
