import type { CharacterId } from "@/lib/characters";
import type { RunProof } from "@/lib/leaderboard";
import type { DifficultyId, RunStats, WorldId } from "@/lib/scoreFormula";

export type RunRecap = {
  character: CharacterId;
  upgrades: Record<string, number>;
  siteBonuses: Record<string, number>;
  deathCause: string;
  ending: "dead" | "timeup" | "won";
  previousBest: number;
};

/** Finished score and immutable recap; retained per world until a new scored
 * run replaces it. Practice leaves it intact. */
export type PendingRun = {
  world: WorldId;
  score: number;
  diff: DifficultyId;
  stats: RunStats;
  proof: RunProof | null;
  recap?: RunRecap;
  txSig?: string;
  claimed?: { verified: boolean; txSig?: string };
};

const LEGACY_KEY = "x1world_pending_run";
export const pendingKey = (world: WorldId) => `x1world_pending_run_v2_${world}`;

// This decoding only routes legacy UI recovery. The server still verifies the
// signature, expiry and world before accepting any claim.
function tokenWorld(proof: RunProof | null): WorldId | null {
  try {
    if (!proof) return null;
    const body = proof.token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(body.padEnd(Math.ceil(body.length / 4) * 4, "=")));
    return claims.world === "big" ? "big" : claims.world === undefined || claims.world === "classic" ? "classic" : null;
  } catch { return null; }
}

function valid(p: PendingRun | null): p is PendingRun {
  if (!p || !Number.isFinite(p.score) || p.score < 0 || !["normal", "hard", "cursed"].includes(p.diff)) return false;
  const s = p.stats;
  return !!s && [s.t, s.kills, s.damage, s.captured].every(n => Number.isFinite(n) && n >= 0) && typeof s.win === "boolean";
}

function sanitizeRecap(p: PendingRun): PendingRun {
  const r = p.recap;
  const numbers = (value: unknown) => !!value && typeof value === "object" && !Array.isArray(value)
    && Object.values(value).every(n => typeof n === "number" && Number.isFinite(n) && n >= 0);
  if (r && (!["ninja", "jack", "theo", "capy"].includes(r.character)
    || !numbers(r.upgrades) || !numbers(r.siteBonuses) || typeof r.deathCause !== "string"
    || !["dead", "timeup", "won"].includes(r.ending) || !Number.isFinite(r.previousBest))) delete p.recap;
  return p;
}

export function savePending(world: WorldId, pending: PendingRun | null) {
  try {
    if (pending && pending.world === world) sessionStorage.setItem(pendingKey(world), JSON.stringify(pending));
    else if (!pending) sessionStorage.removeItem(pendingKey(world));
  } catch { /* In-memory recovery still works when browser storage is blocked. */ }
}

export function loadPending(world: WorldId): PendingRun | null {
  try {
    const current = JSON.parse(sessionStorage.getItem(pendingKey(world)) ?? "null") as PendingRun | null;
    if (valid(current) && current.world === world) return sanitizeRecap(current);
    const legacy = JSON.parse(sessionStorage.getItem(LEGACY_KEY) ?? "null") as PendingRun | null;
    if (!valid(legacy) || tokenWorld(legacy.proof) !== world) return null;
    const migrated = sanitizeRecap({ ...legacy, world });
    // Remove the old key only after a successful write; never guess the world
    // of an unsigned legacy run or overwrite another world's saved score.
    sessionStorage.setItem(pendingKey(world), JSON.stringify(migrated));
    sessionStorage.removeItem(LEGACY_KEY);
    return migrated;
  } catch { return null; }
}
