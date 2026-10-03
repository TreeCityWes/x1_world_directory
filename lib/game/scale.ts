/**
 * World scale. The BIG world is the default game: a planet ~8x larger than
 * the original, so the horizon hides most of it and runs feel like travel
 * rather than circling a toy. `?world=classic` keeps the original small
 * planet (its own rules and leaderboard). Everything in the sim is angular, so every angle that
 * was tuned on the classic 2.4 planet goes through `arc()` to keep the same
 * surface distance (speeds, ranges, spawn rings) at the new radius.
 *
 * Client-only: the 3D tree and the run HUD never render on the server, so a
 * flag read from `location` at module load cannot cause a hydration mismatch.
 */
import { winTarget } from "@/lib/finale";
import { regions } from "@/lib/regions";
import { BIG_WIN_TARGET, ZONE_HOLD_SEC, type WorldId } from "@/lib/scoreFormula";

export const BIG =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("world") !== "classic";
/** The world this page plays — sent with every run token and board fetch. */
export const WORLD: WorldId = BIG ? "big" : "classic";

export const CLASSIC_R = 2.4;
export const R = BIG ? 20 : CLASSIC_R;
/** Linear scale factor vs the classic planet. */
export const K = R / CLASSIC_R;
/** An angle tuned on the classic planet → the same surface distance at R. */
export const arc = (rad: number) => rad / K;

/** Sites needed to win. Big-world sites are held for seconds under attack,
 *  so each one is an event — a dozen makes a full run. (Lives in
 *  scoreFormula: the server checks claims against it.) */
export { BIG_WIN_TARGET };

/** Sites a run must capture to win, for this world. */
export const SITE_GOAL = BIG ? Math.min(BIG_WIN_TARGET, regions.length) : winTarget(regions.length);

/** Big-world dash: 9 wu/s for 0.2 s ≈ 1.8 wu, then the normal glide resumes. */
export const DASH_SPEED = 9;
export const DASH_TIME = 0.2;
export const DASH_COOLDOWN = 1.3;

/** Big-world site capture: stand inside ZONE_RADIUS wu for ZONE_HOLD s; a
 *  wave is called on entry and every ZONE_WAVE_EVERY s while holding. */
export const ZONE_RADIUS = 1.3;
export const ZONE_HOLD = ZONE_HOLD_SEC;
export const ZONE_WAVE_EVERY = 2.5;

/** Big-world enemy roles: gremlins spit slow globs, rugs charge in a line. */
export const GLOB_SPEED = 2; // wu/s — a jog outruns it, a dash clears it
export const CHARGE_SPEED = 6.5; // wu/s
export const CHARGE_TIME = 0.55; // s → ~3.6 wu lane

/** Big-world art: mobs draw this much larger than their hitbox so the horde
 *  reads under the chase cam, and the fog takes the atmosphere's blue so the
 *  ground melts into the sky instead of into black. */
export const MOB_VIS_SCALE = BIG ? 1.25 : 1;
export const FOG_COLOR = "#14275a";
export const FOG_COLOR_FINALE = "#2a0b1c";
