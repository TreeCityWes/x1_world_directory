import { base58 } from "@scure/base";
import { VersionedTransaction } from "@solana/web3.js";
import { parseClaimMemo } from "@/lib/leaderboardMessage";
import { MEMO_PROGRAM, MEMO_PROGRAM_V1, X1_RPC, isBase58Signature } from "@/lib/x1";
import type { DifficultyId } from "@/lib/scoreFormula";

/**
 * Server-side proof that a claim was inscribed on X1: fetch the transaction
 * from the X1 RPC and check it succeeded, was paid + signed by the claiming
 * wallet, and carries a memo naming exactly this run, score and difficulty.
 */

type RpcTx = {
  blockTime?: number | null;
  meta?: { err: unknown } | null;
  transaction?: {
    message?: {
      accountKeys?: (string | { pubkey: string })[];
      header?: { numRequiredSignatures?: number };
      instructions?: { programIdIndex: number; data: string }[];
    };
  };
};

export type ClaimExpectation = {
  wallet: string;
  rid: string;
  score: number;
  diff: DifficultyId;
  startedAt: number;
};

export type FetchTx = (sig: string) => Promise<RpcTx | null>;

export const fetchX1Tx: FetchTx = async (sig) => {
  const res = await fetch(X1_RPC, {
    signal: AbortSignal.timeout(8000),
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`rpc ${res.status}`);
  const j = (await res.json()) as { result?: RpcTx | null; error?: { message?: string } };
  if (j.error) throw new Error(j.error.message ?? "rpc error");
  return j.result ?? null;
};

const keyOf = (k: string | { pubkey: string } | undefined) =>
  typeof k === "string" ? k : (k?.pubkey ?? "");

/** Pure check of an already-fetched transaction — exported for tests. */
export function checkClaimTx(tx: RpcTx | null, want: ClaimExpectation): string | null {
  if (!tx) return "tx_not_found";
  if (!tx.meta || tx.meta.err != null) return "tx_failed";
  const msg = tx.transaction?.message;
  const keys = (msg?.accountKeys ?? []).map(keyOf);
  // account 0 is always the fee payer and a required signer
  if (keys[0] !== want.wallet) return "tx_wrong_signer";
  if (tx.blockTime && tx.blockTime * 1000 < want.startedAt - 60_000) return "tx_before_run";
  for (const ix of msg?.instructions ?? []) {
    const program = keys[ix.programIdIndex];
    if (program !== MEMO_PROGRAM && program !== MEMO_PROGRAM_V1) continue;
    let memo = "";
    try {
      memo = new TextDecoder().decode(base58.decode(ix.data));
    } catch {
      continue;
    }
    const parsed = parseClaimMemo(memo);
    if (!parsed) continue;
    if (parsed.rid !== want.rid) return "tx_wrong_run";
    if (parsed.score !== want.score || parsed.diff !== want.diff) return "tx_wrong_score";
    return null;
  }
  return "tx_no_memo";
}

/** Fetch + check, retrying briefly while the RPC catches up to `confirmed`. */
export async function verifyClaimTx(
  sig: string,
  want: ClaimExpectation,
  fetchTx: FetchTx = fetchX1Tx,
  retries = 4,
): Promise<string | null> {
  if (!isBase58Signature(sig)) return "tx_invalid";
  let last = "tx_not_found";
  for (let i = 0; i <= retries; i++) {
    try {
      const err = checkClaimTx(await fetchTx(sig), want);
      if (err !== "tx_not_found") return err;
      last = err;
    } catch {
      last = "rpc_unreachable";
    }
    if (i < retries) await new Promise((r) => setTimeout(r, 1200));
  }
  return last;
}

/** Relay guard: a single score Memo v2 instruction and nothing else. */
export function isMemoOnly(raw: Uint8Array): boolean {
  try {
    const tx = VersionedTransaction.deserialize(raw);
    const keys = tx.message.staticAccountKeys;
    const ixs = tx.message.compiledInstructions;
    return ixs.length === 1 && keys[ixs[0].programIdIndex]?.toBase58() === MEMO_PROGRAM &&
      parseClaimMemo(new TextDecoder("utf-8", { fatal: true }).decode(ixs[0].data)) !== null;
  } catch {
    return false;
  }
}
