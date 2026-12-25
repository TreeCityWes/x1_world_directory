"use client";

import {
  ensureWalletSession,
  getWalletProvider,
  signWithWallet,
} from "@/lib/profile";
import { base58 } from "@scure/base";
import { cleanName, claimMemo, runSignMessage } from "@/lib/leaderboardMessage";
import { MEMO_PROGRAM, X1_RPC } from "@/lib/x1";
import { clampBoardScore, type DifficultyId, type RunStats, type WorldId } from "@/lib/scoreFormula";

export type BoardEntry = {
  rank: number;
  name: string;
  wallet: string;
  score: number;
  diff: string;
  verified?: boolean;
  txSig?: string | null;
};

export type RunProof = {
  token: string;
  rid: string;
  startedAt: number;
  difficulty: DifficultyId;
  mutatorId: string;
};

/** Mint a server run token. Called at the start of EVERY run. */
export async function beginRun(difficulty: DifficultyId, world: WorldId): Promise<RunProof | null> {
  try {
    const res = await fetch("/api/leaderboard/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ difficulty, world }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const j = (await res.json()) as Partial<RunProof> & { ok?: boolean };
    if (!j.ok || !j.token || !j.rid || !j.startedAt || !j.difficulty || !j.mutatorId) return null;
    return { token: j.token, rid: j.rid, startedAt: j.startedAt, difficulty: j.difficulty, mutatorId: j.mutatorId };
  } catch {
    return null;
  }
}

/** `fresh` skips the 15s CDN cache — used right after the player's own claim. */
export async function fetchBoard(
  diff: string | undefined,
  world: WorldId,
  fresh = false,
): Promise<{ board: BoardEntry[]; persistent: boolean; error?: string }> {
  try {
    const qs = new URLSearchParams({ world });
    if (diff && diff !== "all") qs.set("diff", diff);
    if (fresh) qs.set("t", String(Date.now()));
    const q = qs.toString();
    const res = await fetch(`/api/leaderboard${q ? `?${q}` : ""}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error("board unavailable");
    const j = (await res.json()) as { board: BoardEntry[]; persistent?: boolean };
    return { board: j.board ?? [], persistent: j.persistent ?? false };
  } catch {
    return { board: [], persistent: false, error: "Leaderboard unavailable. Try again in a moment." };
  }
}

// ---------------------------------------------------------------- claiming

export const NO_WALLET = "no wallet found — install X1 Wallet, Backpack or Phantom, then refresh";

export function mapWalletError(err: unknown): string {
  const raw =
    err && typeof err === "object" && "message" in err
      ? String((err as { message: unknown }).message)
      : String(err ?? "");
  const m = raw.toLowerCase();
  if (!m || m === "undefined" || m === "null") return "something went wrong — try again";
  if (/\b(user reject|rejected|denied|cancelled|canceled|declined|4001)\b/.test(m)) return "cancelled in wallet";
  if (/\b(insufficient|no funds|not enough)\b/.test(m) || /Attempt to debit an account/.test(raw)) {
    return "need a little XNT in this wallet for the network fee";
  }
  if (/\b(blockhash|expired|block height)\b/.test(m)) return "took too long to approve — try again";
  if (/\b(network|fetch|cors|429|timeout|timed out|503|502)\b/.test(m)) return "couldn't reach X1 — try again";
  return raw.length > 90 ? `${raw.slice(0, 87)}…` : raw;
}

const SERVER_ERRORS: Record<string, string> = {
  run_already_claimed: "this run is already on the board",
  token_expired: "this run is too old to claim",
  run_token_required: "this run wasn't registered — play another to rank",
  invalid_token: "this run wasn't registered — play another to rank",
  rate: "too many tries — wait a minute",
  rpc_unreachable: "couldn't reach X1 — try again",
  tx_failed: "Transaction failed on X1. No score was recorded.",
  tx_not_found: "X1 hasn't seen the transaction yet — try again",
  name_required: "pick a name first",
  invalid_wallet_proof: "wallet signature didn't check out — try again",
  server_error: "leaderboard is down — try again soon",
  board_migration_pending: "the board is being updated — your run stays claimable; try again later",
  captures_too_fast: "the server couldn't verify those captures",
};

export function mapServerError(code: string): string {
  if (SERVER_ERRORS[code]) return SERVER_ERRORS[code];
  if (code.startsWith("tx_")) return "the X1 transaction didn't match this run";
  return "the server couldn't verify this run";
}

type TxProvider = {
  signTransaction?: (tx: unknown) => Promise<{ serialize(): Uint8Array } | Uint8Array>;
};

const MIN_FEE_LAMPORTS = 10_000;

function toBytes(signed: unknown): Uint8Array {
  if (signed instanceof Uint8Array) return signed;
  const s = (signed as { serialize?: () => unknown })?.serialize?.();
  if (s instanceof Uint8Array) return s;
  if (s && typeof s === "object" && "length" in s) return Uint8Array.from(s as ArrayLike<number>);
  throw new Error("wallet did not return a signed transaction");
}

async function relayRawTx(rawB64: string): Promise<string> {
  const res = await fetch("/api/inscribe/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tx: rawB64 }),
  });
  const j = (await res.json()) as { sig?: string; error?: string };
  if (!res.ok || !j.sig) throw new Error(j.error || "relay failed");
  return j.sig;
}

/**
 * Sign + send one Memo v2 tx on X1 and wait for `confirmed`. The fee payer is
 * the only account on the instruction (Memo v2 rejects non-signer accounts).
 * The signed transaction ID must be durable before either transport runs.
 */
async function inscribe(wallet: string, memo: string, save: (sig: string) => void):
  Promise<{ sig: string } | { error: string; sig?: string } | null> {
  const p = getWalletProvider() as TxProvider | null;
  if (!p?.signTransaction) return null;
  const { Connection, PublicKey, Transaction, TransactionInstruction } = await import("@solana/web3.js");
  const { Buffer } = await import("buffer");
  const conn = new Connection(X1_RPC, "confirmed");
  const payer = new PublicKey(wallet);
  try {
    if ((await conn.getBalance(payer, "confirmed")) < MIN_FEE_LAMPORTS) return null;
  } catch {
    // flaky balance read — still try; the send will report real failures
  }
  try {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(
      new TransactionInstruction({
        keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
        programId: new PublicKey(MEMO_PROGRAM),
        data: Buffer.from(memo, "utf8"),
      }),
    );
    const expected = tx.serializeMessage();
    const raw = toBytes(await p.signTransaction(tx));
    const signed = Transaction.from(raw);
    if (!signed.signature || !signed.serializeMessage().equals(expected) || !signed.verifySignatures())
      return { error: "Wallet returned an unexpected transaction." };
    const sig = base58.encode(signed.signature);
    save(sig);
    try {
      try {
        await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed" });
      } catch {
        await relayRawTx(Buffer.from(raw).toString("base64"));
      }
      const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) return { error: "Transaction failed. Check the receipt before continuing.", sig };
      return { sig };
    } catch {
      return { error: "Confirmation unknown. Check this receipt again without paying twice.", sig };
    }
  } catch (err) {
    return { error: mapWalletError(err) };
  }
}

async function postClaim(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; verified?: boolean }> {
  try {
    const res = await fetch("/api/leaderboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; verified?: boolean };
    return res.ok && j.ok ? { ok: true, verified: !!j.verified } : { ok: false, error: j.error ?? "server_error" };
  } catch {
    return { ok: false, error: "server_error" };
  }
}

export type ClaimInput = {
  name: string;
  score: number;
  diff: DifficultyId;
  stats: RunStats;
  proof: RunProof;
  totalSites: number;
  /** a tx that already landed on a previous attempt — re-post, never re-sign */
  txSig?: string;
};

export type ClaimResult =
  | { ok: true; verified: boolean; txSig?: string }
  | { ok: false; error: string; txSig?: string };

export type ScoreReceipt = ClaimInput & { wallet: string; txSig: string };
const prefix = "x1world.x1-mainnet.score.";
const receiptKey = (c: ClaimInput) => prefix + c.proof.rid;

export function scoreReceipts(): ScoreReceipt[] {
  const rows: ScoreReceipt[] = [];
  try {
    for (const key of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      try {
        const c = JSON.parse(localStorage.getItem(key) ?? "null");
        if (c?.proof?.rid && key === receiptKey(c) && typeof c.wallet === "string" &&
            typeof c.name === "string" && typeof c.txSig === "string" &&
            /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(c.txSig) && Number.isFinite(c.score)) rows.push(c);
      } catch { /* Leave damaged entries intact and block signing for that run. */ }
    }
  } catch { /* Paid posting also checks storage before signing. */ }
  return rows;
}

export function forgetReceipt(c: ScoreReceipt) {
  const key = receiptKey(c);
  if (JSON.parse(localStorage.getItem(key) ?? "null")?.txSig === c.txSig) localStorage.removeItem(key);
}

export async function claimRun(c: ClaimInput, paid = false): Promise<ClaimResult> {
  if (!cleanName(c.name) || cleanName(c.name) !== c.name.trim())
    return { ok: false, error: "Use letters A-Z, digits, single spaces, hyphens, dots or underscores." };
  const saved = scoreReceipts().find(row => row.proof.rid === c.proof.rid);
  if (saved) c = saved;
  // A previously signed memo is already public proof. Reposting needs no wallet prompt.
  const wallet = saved?.wallet ?? await ensureWalletSession();
  if (!wallet) {
    return { ok: false, error: getWalletProvider() ? "approve the wallet connection, then try again" : NO_WALLET };
  }
  const score = clampBoardScore(c.score);
  const base = {
    name: c.name,
    wallet,
    score,
    diff: c.diff,
    stats: c.stats,
    runToken: c.proof.token,
  };

  let txSig = c.txSig;
  if (!txSig && paid) {
    try {
      if (localStorage.getItem(receiptKey(c)) !== null) throw Error();
    } catch {
      return { ok: false, error: "Receipt storage unavailable or damaged. Choose free posting." };
    }
    const memo = claimMemo({
      score,
      diff: c.diff,
      captured: c.stats.captured,
      total: c.totalSites,
      name: c.name,
      rid: c.proof.rid,
    });
    const ins = await inscribe(wallet, memo, sig => {
      const key = receiptKey(c);
      if (localStorage.getItem(key) !== null) throw Error("Receipt already exists. Check it before continuing.");
      localStorage.setItem(key, JSON.stringify({ ...c, wallet, txSig: sig }));
      window.dispatchEvent(new Event("score-receipt"));
    });
    if (!ins) return { ok: false, error: "Wallet cannot pay or sign this memo. Choose free posting." };
    if ("error" in ins) return { ok: false, error: ins.error, txSig: ins.sig };
    txSig = ins.sig;
  }

  if (txSig) {
    let r = await postClaim({ ...base, kind: "tx", txSig });
    if (!r.ok && (r.error === "rpc_unreachable" || r.error === "tx_not_found")) {
      await new Promise((res) => setTimeout(res, 2500));
      r = await postClaim({ ...base, kind: "tx", txSig });
    }
    if (r.ok) {
      try { forgetReceipt({ ...c, wallet, txSig }); } catch { /* A later retry is idempotent. */ }
    }
    if (r.ok && typeof window !== "undefined") window.dispatchEvent(new Event("score-receipt"));
    return r.ok ? { ok: true, verified: true, txSig } : { ok: false, error: mapServerError(r.error ?? ""), txSig };
  }

  const sig = await signWithWallet(runSignMessage({ score, diff: c.diff, stats: c.stats, rid: c.proof.rid }));
  if (!sig) return { ok: false, error: "cancelled in wallet" };
  const r = await postClaim({ ...base, kind: "sig", sig });
  return r.ok ? { ok: true, verified: false } : { ok: false, error: mapServerError(r.error ?? "") };
}

/** Self-serve removal: the wallet signs a nonce. */
export async function removeMe(wallet: string): Promise<boolean> {
  try {
    if (!wallet) return false;
    const { ts, nonce } = (await (await fetch("/api/leaderboard/nonce")).json()) as { ts: string; nonce: string };
    const sig = await signWithWallet(`x1.world · remove my entries · ${nonce}`);
    if (!sig) return false;
    const res = await fetch("/api/leaderboard", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, ts, nonce, sig }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
