import { normalizedScore, type DifficultyId, type WorldId } from "@/lib/scoreFormula";

/**
 * Leaderboard persistence, server-only. Supabase via PostgREST (service-role
 * key, RLS deny-all) with an in-memory fallback for local demos.
 *
 * Schema: supabase/migrations/0002_onchain_claims.sql adds `tx_sig` and the
 * `run_claims` table. Until it is applied the code degrades: no ✓ marks, and
 * single-use run ids are enforced per server instance only.
 * 0003_world.sql adds `world` (big / classic boards). Until it is applied the
 * classic board keeps working on legacy rows and big claims are refused
 * (`BoardSchemaError`) rather than written onto the classic board.
 */

const SB_URL =
  process.env["NEXT_PUBLIC_x1_world_new_SUPABASE_URL"] ?? process.env.SUPABASE_URL;
const SB_KEY =
  process.env["x1_world_new_SUPABASE_SERVICE_ROLE_KEY"] ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

export const persistent = () => !!(SB_URL && SB_KEY);

export type BoardRow = {
  name: string;
  wallet: string;
  score: number;
  diff: DifficultyId;
  txSig: string | null;
  world: WorldId;
};

/** A big-world row can't be stored until 0003_world.sql adds the column. */
export class BoardSchemaError extends Error {}

type MemRow = BoardRow & { member: string };
type Mem = { rows: Map<string, MemRow>; claims: Set<string>; warned: boolean };
const g = globalThis as unknown as { __x1board?: Mem };
const mem: Mem = (g.__x1board ??= { rows: new Map(), claims: new Set(), warned: false });

function sb(path: string, init?: RequestInit) {
  return fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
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
  const hit = /PGRST20[45]|42P01|42703|does not exist|Could not find/.test(body);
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
  let rows: BoardRow[];
  const limit = diff ? 25 : 90;
  if (persistent()) {
    const byDiff = diff ? `&diff=eq.${diff}` : "";
    let res = await sb(`leaderboard?select=name,wallet,score,diff,tx_sig&order=score.desc&limit=${limit}${byDiff}&world=eq.${world}`);
    if (await missingSchema(res)) {
      // pre-0003 every stored row is a classic row; no big rows can exist
      if (world !== "classic") return [];
      res = await sb(`leaderboard?select=name,wallet,score,diff,tx_sig&order=score.desc&limit=${limit}${byDiff}`);
      if (await missingSchema(res)) {
        res = await sb(`leaderboard?select=name,wallet,score,diff&order=score.desc&limit=${limit}${byDiff}`);
      }
    }
    if (!res.ok) throw new Error(`sb ${res.status}`);
    const raw = (await res.json()) as { name: string; wallet: string; score: number; diff: DifficultyId; tx_sig?: string | null }[];
    rows = raw.map((r) => ({ name: r.name, wallet: r.wallet, score: r.score, diff: r.diff, txSig: r.tx_sig ?? null, world }));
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

/** Consume a run id. Returns false if it was already claimed. */
export async function consumeRun(rid: string, wallet: string): Promise<boolean> {
  if (persistent()) {
    const res = await sb("run_claims?on_conflict=rid", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify([{ rid, wallet }]),
    });
    if (!(await missingSchema(res))) {
      if (!res.ok) throw new Error(`sb claim ${res.status}`);
      const inserted = (await res.json()) as unknown[];
      return inserted.length > 0;
    }
  }
  if (mem.claims.has(rid)) return false;
  mem.claims.add(rid);
  if (mem.claims.size > 50_000) mem.claims.clear();
  return true;
}

/** Undo consumeRun when the write it guarded failed, so the player can retry. */
export async function releaseRun(rid: string): Promise<void> {
  mem.claims.delete(rid);
  if (persistent()) await sb(`run_claims?rid=eq.${rid}`, { method: "DELETE" }).catch(() => undefined);
}

/** Keep the best score per wallet × difficulty × world; rename all of the wallet's rows. */
export async function saveBest(row: BoardRow): Promise<void> {
  const member = memberKey(row.wallet, row.diff, row.world);
  if (!persistent()) {
    const prev = mem.rows.get(member);
    if (!prev || prev.score < row.score || (prev.score === row.score && !prev.txSig && row.txSig)) {
      mem.rows.set(member, { ...row, member });
    }
    for (const [k, r] of mem.rows) if (r.wallet === row.wallet) mem.rows.set(k, { ...r, name: row.name });
    return;
  }
  const full = {
    member,
    name: row.name,
    wallet: row.wallet,
    score: row.score,
    diff: row.diff,
    world: row.world,
    verified: !!row.txSig,
    tx_sig: row.txSig,
    updated_at: new Date().toISOString(),
  };
  const write = async (body: Record<string, unknown>) => {
    // insert without replacing, then promote only when the stored score is
    // lower — the predicate stops concurrent submits lowering a best
    const ins = await sb("leaderboard?on_conflict=member", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify([body]),
    });
    if (await missingSchema(ins)) return false;
    if (!ins.ok) throw new Error(`sb insert ${ins.status}`);
    const up = await sb(`leaderboard?member=eq.${encodeURIComponent(member)}&score=lt.${row.score}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    if (!up.ok) throw new Error(`sb promote ${up.status}`);
    if (row.txSig) {
      // same score, now proven on-chain — attach the proof
      await sb(`leaderboard?member=eq.${encodeURIComponent(member)}&score=eq.${row.score}&tx_sig=is.null`, {
        method: "PATCH",
        body: JSON.stringify({ tx_sig: row.txSig, verified: true }),
      });
    }
    return true;
  };
  if (!(await write(full))) {
    // a big row written without its world column would land on the classic
    // board — refuse it until 0003 is applied
    if (row.world !== "classic") throw new BoardSchemaError("world column missing");
    const noWorld: Record<string, unknown> = { ...full };
    delete noWorld.world;
    if (!(await write(noWorld))) {
      const legacy: Record<string, unknown> = { ...noWorld, verified: false };
      delete legacy.tx_sig;
      await write(legacy);
    }
  }
  const renamed = await sb(`leaderboard?wallet=eq.${encodeURIComponent(row.wallet)}&name=neq.${encodeURIComponent(row.name)}`, {
    method: "PATCH",
    body: JSON.stringify({ name: row.name }),
  });
  if (!renamed.ok) throw new Error(`sb rename ${renamed.status}`);
}

export async function removeWallet(wallet: string): Promise<void> {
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
  mem.claims.clear();
}
