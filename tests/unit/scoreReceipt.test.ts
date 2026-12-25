import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Connection, Keypair, Transaction } from "@solana/web3.js";
import { claimRun, scoreReceipts, type ClaimInput } from "@/lib/leaderboard";
import { MEMO_PROGRAM } from "@/lib/x1";

const profile = vi.hoisted(() => ({
  ensureWalletSession: vi.fn(), getWalletProvider: vi.fn(), signWithWallet: vi.fn(),
}));
vi.mock("@/lib/profile", () => profile);

const input: ClaimInput = {
  name: "Player", score: 100, diff: "normal", totalSites: 12,
  stats: { t: 90, kills: 4, damage: 2, captured: 1, win: false },
  proof: { rid: "run1", token: "local", startedAt: 1, difficulty: "normal", mutatorId: "none" },
};
const wallet = Keypair.generate();
const sign = vi.fn(async (tx: Transaction) => {
  tx.sign(wallet);
  return tx;
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", new EventTarget());
  const storage: Record<string, string> = {};
  vi.stubGlobal("localStorage", Object.assign(storage, {
    getItem: (key: string) => storage[key] ?? null,
    setItem: (key: string, value: string) => { storage[key] = value; },
    removeItem: (key: string) => { delete storage[key]; },
  }));
  profile.ensureWalletSession.mockResolvedValue(wallet.publicKey.toBase58());
  profile.getWalletProvider.mockReturnValue({ signTransaction: sign });
  profile.signWithWallet.mockResolvedValue("message");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, verified: true })));
  vi.spyOn(Connection.prototype, "getBalance").mockResolvedValue(100000000);
  vi.spyOn(Connection.prototype, "getLatestBlockhash").mockResolvedValue({
    blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 50,
  });
  vi.spyOn(Connection.prototype, "sendRawTransaction").mockImplementation(async () => {
    expect(scoreReceipts()).toHaveLength(1);
    return scoreReceipts()[0].txSig;
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("defaults to a free signed message even when funded and rejects invalid names before connecting", async () => {
  expect((await claimRun({ ...input, name: "!!!" }, true)).ok).toBe(false);
  expect(profile.ensureWalletSession).not.toHaveBeenCalled();
  expect(await claimRun(input)).toMatchObject({ ok: true, verified: false });
  expect(sign).not.toHaveBeenCalled();
});

it("saves a payer-only memo before sending and rechecks a timeout without signing again", async () => {
  vi.spyOn(Connection.prototype, "confirmTransaction").mockRejectedValue(Error("timeout"));
  const result = await claimRun(input, true);
  expect(result.ok).toBe(false);
  expect(result.txSig).toBeTruthy();
  const ix = sign.mock.calls[0][0].instructions[0];
  expect(ix.programId.toBase58()).toBe(MEMO_PROGRAM);
  expect(ix.keys).toEqual([{ pubkey: wallet.publicKey, isSigner: true, isWritable: false }]);
  expect(scoreReceipts()[0].txSig).toBe(result.txSig);
  expect(await claimRun(input, true)).toMatchObject({ ok: true, txSig: result.txSig });
  expect(sign).toHaveBeenCalledTimes(1);
  expect(scoreReceipts()).toHaveLength(0);
});

it("never reports a failed execution as a successful post", async () => {
  vi.spyOn(Connection.prototype, "confirmTransaction").mockResolvedValue({
    context: { slot: 123 }, value: { err: "ProgramAccountNotFound" },
  });
  expect(await claimRun(input, true)).toMatchObject({ ok: false });
  expect(fetch).not.toHaveBeenCalled();
});
