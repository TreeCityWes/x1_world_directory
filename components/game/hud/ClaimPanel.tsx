"use client";

import { useProfile } from "@/lib/profile";
import { useGame } from "@/lib/gameStore";
import { explorerTx } from "@/lib/x1";

/**
 * Post the last run to the leaderboard: a name and one button. The button
 * connects the wallet if needed, then asks for exactly one approval — an X1
 * memo when the wallet holds XNT (verified on-chain), else a signed message.
 * Success is only shown after the server has accepted the claim.
 */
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
            Verified on X1 — view transaction ↗
          </a>
        ) : (
          <p className="mt-0.5 text-sm text-ink-dim">
            Signed by your wallet. Hold a little XNT next time to verify it on X1.
          </p>
        )}
      </div>
    );
  }

  const busy = claimState.k === "busy";
  const canPost = name.trim().length > 0 && !busy;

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
          disabled={busy}
          className="min-h-[44px] min-w-0 flex-1 rounded-[10px] bg-black/40 px-3 text-base text-ink outline-none ring-1 ring-white/15 placeholder:text-ink-dim/60 focus:ring-gold"
        />
        <button type="submit" disabled={!canPost} className="btn btn-primary">
          {busy ? "Check your wallet…" : pending.txSig ? "Retry post" : "Post score"}
        </button>
      </div>
      {claimState.k === "error" ? (
        <p role="alert" className="mt-2 text-sm text-danger-bright">
          {claimState.msg}
        </p>
      ) : (
        <p className="mt-2 text-xs text-ink-dim">
          One wallet approval. With a little XNT the score is written to X1 and marked verified.
        </p>
      )}
    </form>
  );
}
