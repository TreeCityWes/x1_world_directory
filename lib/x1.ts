/**
 * X1 chain constants shared by the browser claim flow and the API routes.
 * Keep this module free of React / "use client".
 */

export const X1_RPC = "https://rpc.mainnet.x1.xyz";

/** SPL Memo v2. Every account passed to it must be a signer, so score memos
 *  carry the fee payer only — never a readonly "tag" account. */
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** Legacy Memo v1 — accepted when verifying, never used when building. */
export const MEMO_PROGRAM_V1 = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";

export const explorerTx = (sig: string) => `https://explorer.x1.xyz/tx/${sig}`;

/** Wallet address / tx signature shape (base58). */
export const isBase58Address = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export const isBase58Signature = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s);
