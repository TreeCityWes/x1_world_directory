"use client";

import { useProfile } from "@/lib/profile";
import { useGame } from "@/lib/gameStore";
import { explorerTx } from "@/lib/x1";

import { useEffect, useState } from "react";
import { claimRun, scoreReceipts, type ScoreReceipt } from "@/lib/leaderboard";
import { cleanName } from "@/lib/leaderboardMessage";

export function SavedScores() {
  const current = useGame(s => s.pending?.proof?.rid);
  const [rows, setRows] = useState<ScoreReceipt[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const refresh = () => setRows(scoreReceipts());
    const id = window.setTimeout(refresh, 0);
    window.addEventListener("storage", refresh);
    window.addEventListener("score-receipt", refresh);
    return () => {
      clearTimeout(id);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("score-receipt", refresh);
    };
  }, [current]);
  return <>
    {rows.filter(row => row.proof.rid !== current).map(row =>
      <div className="mt-3 text-sm" key={row.txSig}>
        <a className="underline" href={explorerTx(row.txSig)} target="_blank" rel="noopener noreferrer">
          X1 receipt ? {row.score} ? {row.wallet.slice(0, 6)}?
        </a>
        <button type="button" className="btn btn-ghost" onClick={async () => {
          setMessage("Checking receipt?");
          const result = await claimRun(row);
          setRows(scoreReceipts());
          setMessage(result.ok ? "Score recorded" : result.error);
        }}>Retry post without payment</button>
      </div>
    )}
    {message && <p role="status">{message}</p>}
  </>;
}

export function ClaimPanel() {
  const pending = useGame((s) => s.pending);
  const claimState = useGame((s) => s.claimState);
  const name = useProfile((s) => s.name);
  const setName = useProfile((s) => s.setName);

  if (!pending || pending.score <= 0) return null;

  if (pending.claimed) {
    const { verified, txSig } = pending.claimed;
    return (
      <div className="rounded-xl bg-success/10 px-4 py-3 text-left ring-1 ring-success/40">
        <p className="font-semibold text-success">✓ Posted to the leaderboard</p>
        {verified && txSig ? (
          <a
            href={explorerTx(txSig)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-0.5 inline-block text-sm text-ink-dim underline decoration-dotted underline-offset-2 hover:text-ink"
          >
            Recorded on X1 — view transaction ↗
          </a>
        ) : (
          <p className="mt-0.5 text-sm text-ink-dim">
            Wallet signed ? no network fee.
          </p>
        )}
      </div>
    );
  }

  const busy = claimState.k === "busy";
  const canPost = !!cleanName(name) && cleanName(name) === name.trim() && !busy;

  return (
    <form
      className="text-left"
      onSubmit={(e) => {
        e.preventDefault();
        if (canPost) void useGame.getState().claim();
      }}
    >
      <label htmlFor="claim-name" className="label">
        Name on the leaderboard
      </label>
      <div className="mt-1.5 flex gap-2 max-sm:flex-col">
        <input
          id="claim-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
          maxLength={20}
          autoComplete="nickname"
          disabled={busy || !!pending.txSig}
          className="min-h-[44px] min-w-0 flex-1 rounded-[10px] bg-black/40 px-3 text-base text-ink outline-none ring-1 ring-white/15 placeholder:text-ink-dim/60 focus:ring-gold"
        />
        <button type="submit" disabled={!canPost} className="btn btn-primary">
          {busy ? "Check your wallet…" : pending.txSig ? "Retry post" : "Post free"}
        </button>
      </div>
      {!pending.txSig ? <>
        <p className="mt-2 text-xs text-ink-dim">
          Use A?Z, digits, single spaces, dots, hyphens or underscores. Free posting uses a wallet signature.
        </p>
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">Optional X1 mainnet inscription</summary>
          <p className="my-2">A network fee in XNT applies. Your name, wallet, score, difficulty,
            captures and run ID become permanent public records, even if the leaderboard post fails.
            The browser saves a receipt for retries.</p>
          <button type="button" className="btn btn-ghost" disabled={!canPost}
            onClick={() => void useGame.getState().claim(true)}>Pay network fee and inscribe</button>
        </details>
      </> : <a className="underline" href={explorerTx(pending.txSig)} target="_blank" rel="noopener noreferrer">
        Check X1 receipt ? retrying requires no new payment
      </a>}
      {claimState.k === "error" && <p role="alert" className="mt-2 text-sm text-danger-bright">{claimState.msg}</p>}
    </form>
  );
}
