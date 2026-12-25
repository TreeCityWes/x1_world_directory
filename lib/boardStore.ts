import { normalizedScore, type DifficultyId, type WorldId } from "@/lib/scoreFormula";

/**
 * Leaderboard persistence, server-only. Supabase via PostgREST (service-role
 * key, RLS deny-all) with an in-memory fallback for local demos.
 *
 * Apply all supabase/migrations before accepting persistent claims.
 * The atomic claim RPC commits both the receipt and leaderboard update;
 * missing migrations fail closed. Reads retain legacy classic compatibility.
 */

const SB_URL =
  process.env["NEXT_PUBLIC_x1_world_new_SUPABASE_URL"] ?? process.env.SUPABASE_URL;
const SB_KEY =
  process.env["x1_world_new_SUPABASE_SERVICE_ROLE_KEY"] ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
// A standalone local PostgREST server serves tables at its root.
const REST_URL = process.env.POSTGREST_URL ?? (SB_URL ? `${SB_URL}/rest/v1` : "");

export const persistent = () => !!(REST_URL.trim() && SB_KEY?.trim());
export const boardAvailable = () => persistent() || process.env.NODE_ENV !== "production";
export class BoardUnavailableError extends Error {}

export type BoardRow = {
  name: string;
  wallet: string;
  score: number;
  diff: DifficultyId;
  txSig: string | null;
  world: WorldId;
};

/** Required persistence schema or RPC is not installed. */
export class BoardSchemaError extends Error {}

type MemRow = BoardRow & { member: string };
type Mem = { rows: Map<string, MemRow>; receipts: Map<string, { wallet: string; fingerprint: string }>; warned: boolean };
const g = globalThis as unknown as { __x1boardAtomic?: Mem };
const mem: Mem = (g.__x1boardAtomic ??= { rows: new Map(), receipts: new Map(), warned: false });

function sb(path: string, init?: RequestInit) {
  return fetch(`${REST_URL}/${path}`, {
    ...init,
    signal: AbortSignal.timeout(8000),
    headers: {
      apikey: SB_KEY!,
      Authorization: `Bearer ${SB_KEY}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });
}

/** PostgREST "relation/column does not exist" — migration not applied yet. */
async function missingSchema(res: Response): Promise<boolean> {
  if (res.ok) return false;
  const body = await res.clone().text();
  const hit = /PGRST20[245]|42P01|42703|does not exist|Could not find/.test(body);
  if (hit && !mem.warned) {
    mem.warned = true;
    console.warn("[leaderboard] apply supabase/migrations/0002_onchain_claims.sql and 0003_world.sql — running degraded");
  }
  return hit;
}

// classic keeps the original key, so existing personal bests carry over
export const memberKey = (wallet: string, diff: DifficultyId, world: WorldId = "classic") =>
  world === "classic" ? `w:${wallet}:${diff}` : `w:${wallet}:${diff}:${world}`;

/** Top 25 of one world. "all" keeps one row per wallet (best normalized score). */
export async function topBoard(diff: DifficultyId | null, world: WorldId = "classic"): Promise<BoardRow[]> {
  if (!boardAvailable()) return [];
  let rows: BoardRow[];
  const limit = 25;
  if (persistent()) {
    if (!diff) {
      // Normalize AFTER taking the top of each difficulty. A raw-score cutoff
      // can otherwise hide every Normal run behind higher-multiplier runs.
      const boards = await Promise.all((["normal", "hard", "cursed"] as const)
        .map((d) => topBoard(d, world)));
      rows = boards.flat();
    } else {
      const byDiff = diff ? `&diff=eq.${diff}` : "";
      let res = await sb(`leaderboard?verified=eq.true&member=like.w:*&select=name,wallet,score,diff,tx_sig&order=score.desc&limit=${limit}${byDiff}&world=eq.${world}`);
      if (await missingSchema(res)) {
        // pre-0003 every stored row is a classic row; no big rows can exist
        if (world !== "classic") return [];
        res = await sb(`leaderboard?verified=eq.true&member=like.w:*&select=name,wallet,score,diff,tx_sig&order=score.desc&limit=${limit}${byDiff}`);
        if (await missingSchema(res)) {
          res = await sb(`leaderboard?verified=eq.true&member=like.w:*&select=name,wallet,score,diff&order=score.desc&limit=${limit}${byDiff}`);
        }
      }
      if (!res.ok) throw new Error(`sb ${res.status}`);
      const raw = (await res.json()) as { name: string; wallet: string; score: number; diff: DifficultyId; tx_sig?: string | null }[];
      rows = raw.map((r) => ({ name: r.name, wallet: r.wallet, score: r.score, diff: r.diff, txSig: r.tx_sig ?? null, world }));
    }
  } else {
    rows = [...mem.rows.values()]
      .filter((r) => r.world === world && (diff ? r.diff === diff : true))
      .sort((a, b) => b.score - a.score)
      .map((r) => ({ name: r.name, wallet: r.wallet, score: r.score, diff: r.diff, txSig: r.txSig, world: r.world }));
  }
  if (diff) return rows.slice(0, 25);
  const best = new Map<string, BoardRow>();
  for (const r of rows) {
    const prev = best.get(r.wallet);
    if (!prev || normalizedScore(r.score, r.diff) > normalizedScore(prev.score, prev.diff)) best.set(r.wallet, r);
  }
  return [...best.values()]
    .sort((a, b) => normalizedScore(b.score, b.diff) - normalizedScore(a.score, a.diff))
    .slice(0, 25);
}

/** Atomically record a verified claim and promote the wallet's best. An exact
 * retry is a successful acknowledgement, never a second write. */
export async function recordClaim(rid: string, fingerprint: string, row: BoardRow): Promise<boolean> {
  if (persistent()) {
    const res = await sb("rpc/claim_score", {
      method: "POST",
      body: JSON.stringify({ p_rid: rid, p_fingerprint: fingerprint, p_wallet: row.wallet,
        p_name: row.name, p_score: row.score, p_diff: row.diff, p_world: row.world, p_tx_sig: row.txSig }),
    });
    if (await missingSchema(res)) throw new BoardSchemaError("atomic claim migration missing");
    if (!res.ok) throw new Error(`sb claim ${res.status}`);
    const accepted: unknown = await res.json();
    if (typeof accepted !== "boolean") throw new Error("invalid claim receipt");
    return accepted;
  }
  if (!boardAvailable()) throw new BoardUnavailableError();
  const previous = mem.receipts.get(rid);
  if (previous) return previous.wallet === row.wallet && previous.fingerprint === fingerprint;
  if (mem.receipts.size >= 50_000) throw new Error("demo claim capacity reached; configure persistent storage");
  // Entire memory transaction runs synchronously, including the receipt.
  const member = memberKey(row.wallet, row.diff, row.world);
  const best = mem.rows.get(member);
  if (!best || best.score < row.score || (best.score === row.score && !best.txSig && row.txSig)) {
    mem.rows.set(member, { ...row, member });
  }
  for (const [key, existing] of mem.rows) if (existing.wallet === row.wallet) {
    mem.rows.set(key, { ...existing, name: row.name });
  }
  mem.receipts.set(rid, { wallet: row.wallet, fingerprint });
  return true;
}

/** Legacy guest records are private. Accept only their exact device key. */
export async function removeGuest(deviceId: string): Promise<void> {
  if (!/^[\w-]{8,64}$/.test(deviceId)) throw new Error("invalid device");
  if (!persistent()) {
    if (!boardAvailable()) throw new BoardUnavailableError();
    return;
  }
  const res = await sb(`leaderboard?member=eq.${encodeURIComponent("d:" + deviceId)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`sb delete ${res.status}`);
}

export async function removeWallet(wallet: string): Promise<void> {
  if (!boardAvailable()) throw new BoardUnavailableError();
  if (!persistent()) {
    for (const [k, r] of mem.rows) if (r.wallet === wallet) mem.rows.delete(k);
    return;
  }
  const res = await sb(`leaderboard?wallet=eq.${encodeURIComponent(wallet)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`sb delete ${res.status}`);
}

/** Test helper. */
export function __resetBoardForTests() {
  mem.rows.clear();
  mem.receipts.clear();
}
