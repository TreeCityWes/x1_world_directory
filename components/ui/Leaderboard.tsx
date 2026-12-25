"use client";

import { useEffect, useState } from "react";
import { fetchBoard, removeMe, type BoardEntry } from "@/lib/leaderboard";
import { WORLD } from "@/lib/game/scale";
import { shortAddr, useProfile } from "@/lib/profile";
import { explorerTx } from "@/lib/x1";
import { normalizedScore, type DifficultyId } from "@/lib/scoreFormula";

const TABS = ["normal", "hard", "cursed", "all"] as const;
type Tab = (typeof TABS)[number];

/** Mixed board: rank by difficulty-normalized score, keep raw score shown. */
function rankNormalized(entries: BoardEntry[]): BoardEntry[] {
  return [...entries]
    .sort((a, b) => normalizedScore(b.score, b.diff) - normalizedScore(a.score, a.diff) || b.score - a.score)
    .map((e, i) => ({ ...e, rank: i + 1 }));
}

/**
 * Global top scores. A ✓ means the score is inscribed on X1 — it links to the
 * transaction. `refreshKey` changes force a cache-busting refetch (after the
 * player's own claim lands).
 */
export default function Leaderboard({
  initialDiff = "normal",
  limit = 25,
  refreshKey = 0,
}: {
  initialDiff?: DifficultyId;
  limit?: number;
  refreshKey?: number;
}) {
  const [tab, setTab] = useState<Tab>(initialDiff);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: BoardEntry[]; error?: string } | null>(null);
  const requestKey = `${tab}:${refreshKey}:${attempt}`;
  const board = result?.key === requestKey ? result.rows : null;
  const error = result?.key === requestKey ? result.error : undefined;
  const wallet = useProfile((s) => s.wallet);
  const [removeState, setRemoveState] = useState<"idle" | "armed" | "busy" | "done">("idle");

  useEffect(() => {
    let stale = false;
    // (WORLD is read in the effect, never during render: it comes from the URL
    // and the server render has no URL to read)
    void fetchBoard(tab, WORLD, refreshKey > 0 || attempt > 0).then(({ board: rows, error }) => {
      if (stale) return;
      setResult({ key: requestKey, rows: tab === "all" ? rankNormalized(rows) : rows, error });
    });
    return () => {
      stale = true;
    };
  }, [tab, refreshKey, attempt, requestKey]);

  const onRemove = async () => {
    if (removeState === "idle") return setRemoveState("armed");
    if (removeState !== "armed") return;
    setRemoveState("busy");
    const ok = await removeMe(wallet);
    setRemoveState(ok ? "done" : "idle");
    if (ok) setResult((r) => r ? { ...r, rows: r.rows.filter((e) => e.wallet !== wallet) } : r);
  };

  const rows = board?.slice(0, limit) ?? [];
  const mineListed = !!wallet && !!board?.some((e) => e.wallet === wallet);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="label">Leaderboard</p>
        <div className="flex gap-1" role="tablist">
          {TABS.map((d) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={tab === d}
              onClick={() => setTab(d)}
              className={`rounded-md px-2 py-1 text-xs font-semibold capitalize transition-colors ${
                tab === d ? "bg-white/10 text-ink" : "text-ink-dim hover:text-ink"
              }`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      {error && <p role="status" className="mt-2 text-sm text-ink-dim">{error}{" "}
        <button type="button" className="underline hover:text-ink" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
      </p>}
      <ol className="mt-2 space-y-0.5 text-sm" aria-live="polite">
        {board === null && <li className="py-2 text-ink-dim">Loading…</li>}
        {!error && board !== null && rows.length === 0 && (
          <li className="py-2 text-ink-dim">No scores yet — be the first.</li>
        )}
        {rows.map((e) => {
          const mine = !!wallet && e.wallet === wallet;
          return (
            <li
              key={`${e.wallet}-${e.diff}`}
              className={`flex items-center gap-3 rounded-md px-2 py-1.5 ${mine ? "bg-gold/10" : ""}`}
            >
              <span className={`w-5 shrink-0 text-right tabular-nums ${e.rank <= 3 ? "text-gold" : "text-ink-dim"}`}>
                {e.rank}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {e.name}
                {mine && <span className="ml-1.5 text-xs text-gold">you</span>}
              </span>
              {tab === "all" && <span className="shrink-0 text-xs capitalize text-ink-dim">{e.diff}</span>}
              {e.verified && e.txSig ? (
                <a
                  href={explorerTx(e.txSig)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Inscribed on X1 by ${shortAddr(e.wallet)}`}
                  className="shrink-0 text-xs text-success hover:underline"
                >
                  ✓ X1
                </a>
              ) : (
                <span className="shrink-0 font-mono text-xs text-ink-dim/60" title="Signed by this wallet">
                  {shortAddr(e.wallet)}
                </span>
              )}
              <span className="w-16 shrink-0 text-right font-semibold tabular-nums">{e.score.toLocaleString()}</span>
            </li>
          );
        })}
      </ol>

      {mineListed && removeState !== "done" && (
        <button
          type="button"
          onClick={() => void onRemove()}
          onBlur={() => removeState === "armed" && setRemoveState("idle")}
          disabled={removeState === "busy"}
          className={`mt-2 text-xs ${removeState === "armed" ? "text-danger-bright" : "text-ink-dim/70 hover:text-ink-dim"}`}
        >
          {removeState === "armed"
            ? "Click again to remove your scores"
            : removeState === "busy"
              ? "Removing…"
              : "Remove my scores"}
        </button>
      )}
    </div>
  );
}
