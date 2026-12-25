import { PublicKey, type Connection } from "@solana/web3.js";

// Only public identifiers are saved. Never store transaction bytes or signing keys.
export type Action = { kind: "start" | "close"; player: PublicKey; session: PublicKey };
type Pending = { signature: string; expiry: number; session: string; kind: Action["kind"] };
const memory = new Map<string, Pending>();
const damaged = Symbol("damaged receipt");
const DAMAGED = "Local receipt damaged. No new payments allowed. Check Recover run again after confirmation or use another browser with the same wallet.";
export const UNCERTAIN = "Transaction pending. Use Recover run again after confirmation or expiry. Do not start another run yet.";

export class Settlement {
  // Only a fresh chain lookup may authorize replacing a damaged receipt with a close.
  private recoverable = new Map<string, string>();
  constructor(private readonly scope: string) {}
  private key(player: PublicKey) {
    return "omb.pending." + this.scope + "." + player.toBase58();
  }
  private get(player: PublicKey) {
    const key = this.key(player);
    let raw;
    try { raw = localStorage.getItem(key); } catch { return memory.get(key); }
    if (raw == null) return memory.get(key);
    try {
      const item: Pending = JSON.parse(raw);
      if (Number.isSafeInteger(item.expiry) && item.expiry > 0 && typeof item.signature === "string"
        && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(item.signature)
        && ["start", "close"].includes(item.kind) && typeof item.session === "string"
        && new PublicKey(item.session).toBase58() === item.session) return item;
    } catch { /* Leave the damaged record in place until recovery. */ }
    return memory.get(key) ?? damaged;
  }
  remember(a: Action, signature: string, expiry: number) {
    const key = this.key(a.player);
    const previous = this.get(a.player);
    if (previous === damaged) {
      if (a.kind !== "close" || this.recoverable.get(key) !== a.session.toBase58()) throw Error(DAMAGED);
    } else if (previous) throw Error(UNCERTAIN);
    if (!Number.isSafeInteger(expiry) || expiry <= 0) throw Error("Missing transaction expiry");
    this.recoverable.delete(key);
    const item = { kind: a.kind, session: a.session.toBase58(), signature, expiry };
    try {
      localStorage.setItem(key, JSON.stringify(item));
    } catch {
      // Storage must never be required to reclaim an existing balance.
      if (a.kind === "start") throw Error("Enable browser storage for payment receipts or choose Practice.");
      memory.set(key, item);
    }
  }
  clear(player: PublicKey, signature: string) {
    const item = this.get(player);
    if (item === damaged || item?.signature !== signature) return;
    const key = this.key(player);
    memory.delete(key);
    try { localStorage.removeItem(key); } catch { /* memory-only recovery */ }
  }
  async reconcile<T extends { session: PublicKey }>(c: Connection, player: PublicKey,
    read: (minSlot?: number) => Promise<T | null>) {
    const item = this.get(player);
    if (item === damaged) {
      const key = this.key(player);
      this.recoverable.delete(key);
      const prior = await read(await c.getSlot("finalized"));
      if (!prior) throw Error(DAMAGED);
      this.recoverable.set(key, prior.session.toBase58());
      return prior;
    }
    if (!item) return read();
    const { value: [status] } = await c.getSignatureStatuses([item.signature], { searchTransactionHistory: true });
    const confirmed = status?.confirmationStatus === "finalized" || status?.confirmationStatus === "confirmed";
    if (!confirmed && await c.getBlockHeight("finalized") <= item.expiry) throw Error(UNCERTAIN);
    // After expiry a lagging node must not be allowed to report an older empty account.
    const minSlot = confirmed ? status.slot : await c.getSlot("finalized");
    const run = await read(minSlot);
    if (confirmed && !status.err && run?.session.toBase58() === item.session && item.kind === "close")
      throw Error(UNCERTAIN);
    if (confirmed && !status.err && !run && item.kind === "start" &&
        await c.getBalance(new PublicKey(item.session), { minContextSlot: minSlot })) throw Error(UNCERTAIN);
    this.clear(player, item.signature);
    return run;
  }
}

// The session is the closing transaction's fee payer. Use its pre-balance at
// execution so that late move fees and the final fee are both included.
export async function confirmedFees(c: Connection, start: string, finish: string, session: PublicKey, budget: number) {
  const receipt = async (sig: string) => {
    for (let i = 0; i < 3; i++) {
      const tx = await c.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
        .catch(() => null);
      if (tx?.meta && !tx.meta.err) return tx;
      if (i < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (i + 1)));
    }
  };
  const [opened, closed] = await Promise.all([receipt(start), receipt(finish)]);
  if (!opened?.meta || !closed?.meta ||
      !closed.transaction.message.getAccountKeys().get(0)?.equals(session)) return NaN;
  const prior = closed.meta.preBalances[0];
  if (!Number.isSafeInteger(prior) || prior > budget || prior < closed.meta.fee || closed.meta.postBalances[0] !== 0)
    return NaN;
  return opened.meta.fee + budget - prior + closed.meta.fee;
}
