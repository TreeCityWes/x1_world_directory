"use client";

import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useGame } from "@/lib/gameStore";

export function navigateRadios(e: ReactKeyboardEvent<HTMLDivElement>) {
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
    : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const radios = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]:enabled'));
  const index = radios.findIndex(radio => radio === e.target);
  if (index < 0) return;
  e.preventDefault();
  const next = radios[(index + step + radios.length) % radios.length];
  next.focus();
  next.click();
}

export type Keys = {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
};

const MAP: Record<string, keyof Keys> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
};

/** True when the user is typing in a field — game keys must not interfere. */
export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

/** Tracks WASD/arrow state in a ref (no re-renders — read it in useFrame). */
export function useKeyboard() {
  const keys = useRef<Keys>({ forward: false, back: false, left: false, right: false });

  useEffect(() => {
    const held = new Set<string>();
    const reset = () => {
      held.clear();
      for (const k of Object.keys(keys.current) as (keyof Keys)[]) keys.current[k] = false;
    };
    const visibility = () => { if (document.hidden) reset(); };
    const down = (e: KeyboardEvent) => {
      const mode = useGame.getState().mode;
      if (e.defaultPrevented || (mode !== "play" && mode !== "explore")) return;
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = MAP[e.code];
      if (!k) return;
      e.preventDefault(); // keep arrows from scrolling anything
      held.add(e.code);
      keys.current[k] = true;
    };
    const up = (e: KeyboardEvent) => {
      const k = MAP[e.code];
      held.delete(e.code);
      if (k) keys.current[k] = [...held].some((code) => MAP[code] === k);
    };
    const unsubscribe = useGame.subscribe((state, previous) => {
      if (state.mode !== previous.mode) reset();
    });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", visibility);
      reset();
    };
  }, []);

  return keys;
}
