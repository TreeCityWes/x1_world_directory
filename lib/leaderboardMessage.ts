import type { DifficultyId, RunStats } from "@/lib/scoreFormula";

/**
 * Canonical claim payloads shared by the client and the API. Both are bound
 * to the run token's single-use `rid`, so neither needs a separate nonce.
 */

/** Message signed with `signMessage` for an off-chain (unverified) claim. */
export function runSignMessage(opts: {
  score: number;
  diff: string;
  stats: RunStats;
  rid: string;
}): string {
  const { score, diff, stats, rid } = opts;
  return (
    `x1.world run · score:${score} · diff:${diff}` +
    ` · t:${Math.round(stats.t)} · k:${stats.kills} · d:${Math.round(stats.damage)}` +
    ` · c:${stats.captured} · w:${stats.win ? 1 : 0} · rid:${rid}`
  );
}

/** Leaderboard display names: letters, digits, space, - _ . only. */
export function cleanName(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[^\w \-.]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20);
}

/** On-chain memo for a verified claim. Human-readable on the explorer and
 *  machine-checkable by the API (score, difficulty, rid). */
export function claimMemo(o: {
  score: number;
  diff: DifficultyId;
  captured: number;
  total: number;
  name: string;
  rid: string;
}): string {
  const name = cleanName(o.name) || "anon";
  return `x1.world ninja · ${o.score} ${o.diff} · ${o.captured}/${o.total} sites · ${name} · rid:${o.rid}`;
}

const MEMO_RE = /^x1\.world ninja · (\d{1,7}) (normal|hard|cursed) · \d+\/\d+ sites · [\w \-.]{1,20} · rid:([0-9a-f]{16})$/;

export function parseClaimMemo(memo: string): { score: number; diff: DifficultyId; rid: string } | null {
  const m = MEMO_RE.exec(memo);
  if (!m) return null;
  return { score: Number(m[1]), diff: m[2] as DifficultyId, rid: m[3] };
}
