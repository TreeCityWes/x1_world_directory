import { describe, expect, it } from "vitest";
import { base58 } from "@scure/base";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { checkClaimTx, isMemoOnly, verifyClaimTx } from "@/lib/onchain";
import { claimMemo, cleanName, parseClaimMemo } from "@/lib/leaderboardMessage";
import { mapServerError, mapWalletError } from "@/lib/leaderboard";
import { MEMO_PROGRAM } from "@/lib/x1";

const WALLET = Keypair.generate().publicKey.toBase58();
const RID = "00ff00ff00ff00ff";
const want = { wallet: WALLET, rid: RID, score: 4321, diff: "hard" as const, startedAt: Date.now() - 300_000 };

function tx(memo: string, opts: { payer?: string; err?: unknown; blockTime?: number; program?: string } = {}) {
  return {
    blockTime: opts.blockTime ?? Math.floor(Date.now() / 1000),
    meta: { err: opts.err ?? null },
    transaction: {
      message: {
        accountKeys: [opts.payer ?? WALLET, opts.program ?? MEMO_PROGRAM],
        instructions: [{ programIdIndex: 1, data: base58.encode(new TextEncoder().encode(memo)) }],
      },
    },
  };
}

const memo = (over: Partial<Parameters<typeof claimMemo>[0]> = {}) =>
  claimMemo({ score: 4321, diff: "hard", captured: 12, total: 67, name: "wes", rid: RID, ...over });

describe("claim memo", () => {
  it("round-trips through the parser", () => {
    expect(memo()).toBe("x1.world ninja · 4321 hard · 12/67 sites · wes · rid:00ff00ff00ff00ff");
    expect(parseClaimMemo(memo())).toEqual({ score: 4321, diff: "hard", rid: RID });
  });

  it("falls back to anon and strips characters the parser would reject", () => {
    expect(parseClaimMemo(memo({ name: "" }))).not.toBeNull();
    expect(cleanName("  w<e>s!! ")).toBe("wes");
    expect(parseClaimMemo(memo({ name: cleanName("ninja · 9999 cursed") }))).not.toBeNull();
  });
});

describe("checkClaimTx", () => {
  it("accepts a matching memo from the claiming wallet", () => {
    expect(checkClaimTx(tx(memo()), want)).toBeNull();
  });

  it("names exactly what is wrong", () => {
    expect(checkClaimTx(null, want)).toBe("tx_not_found");
    expect(checkClaimTx(tx(memo(), { err: { InstructionError: [0, "x"] } }), want)).toBe("tx_failed");
    expect(checkClaimTx(tx(memo(), { payer: Keypair.generate().publicKey.toBase58() }), want)).toBe("tx_wrong_signer");
    expect(checkClaimTx(tx(memo(), { blockTime: Math.floor((want.startedAt - 3_600_000) / 1000) }), want)).toBe(
      "tx_before_run",
    );
    expect(checkClaimTx(tx(memo({ rid: "1111111111111111" })), want)).toBe("tx_wrong_run");
    expect(checkClaimTx(tx(memo({ score: 9999 })), want)).toBe("tx_wrong_score");
    expect(checkClaimTx(tx(memo({ diff: "normal" })), want)).toBe("tx_wrong_score");
    expect(checkClaimTx(tx("hello"), want)).toBe("tx_no_memo");
    expect(checkClaimTx(tx(memo(), { program: SystemProgram.programId.toBase58() }), want)).toBe("tx_no_memo");
  });
});

describe("verifyClaimTx", () => {
  it("retries while the RPC hasn't indexed the tx yet", async () => {
    let calls = 0;
    const sig = base58.encode(new Uint8Array(64).fill(1));
    const err = await verifyClaimTx(sig, want, async () => (++calls < 2 ? null : tx(memo())), 3);
    expect(err).toBeNull();
    expect(calls).toBe(2);
  });

  it("reports an unreachable RPC distinctly from a bad tx", async () => {
    const sig = base58.encode(new Uint8Array(64).fill(1));
    const err = await verifyClaimTx(
      sig,
      want,
      async () => {
        throw new Error("down");
      },
      0,
    );
    expect(err).toBe("rpc_unreachable");
    expect(await verifyClaimTx("nope", want)).toBe("tx_invalid");
  });
});

describe("isMemoOnly (relay guard)", () => {
  const payer = Keypair.generate();
  const build = (...ixs: TransactionInstruction[]) => {
    const t = new Transaction({ feePayer: payer.publicKey, recentBlockhash: base58.encode(new Uint8Array(32).fill(4)) });
    t.add(...ixs);
    t.sign(payer);
    return t.serialize();
  };
  const memoIx = new TransactionInstruction({
    keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }],
    programId: new PublicKey(MEMO_PROGRAM),
    data: Buffer.from(memo()),
  });

  it("accepts a single memo instruction", () => {
    expect(isMemoOnly(build(memoIx))).toBe(true);
  });
  it("refuses arbitrary memos unrelated to a game score", () => {
    const arbitrary = new TransactionInstruction({
      keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }],
      programId: new PublicKey(MEMO_PROGRAM),
      data: Buffer.from("unrelated message"),
    });
    expect(isMemoOnly(build(arbitrary))).toBe(false);
  });

  it("refuses anything that moves funds or bundles extra instructions", () => {
    const transfer = SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: Keypair.generate().publicKey,
      lamports: 1,
    });
    expect(isMemoOnly(build(transfer))).toBe(false);
    expect(isMemoOnly(build(memoIx, transfer))).toBe(false);
    expect(isMemoOnly(new Uint8Array([1, 2, 3]))).toBe(false);
  });
});

describe("error copy", () => {
  it("maps wallet and server failures to something a player can act on", () => {
    expect(mapWalletError({ message: "User rejected the request" })).toBe("cancelled in wallet");
    expect(mapWalletError({ message: "Attempt to debit an account but found no record of a prior credit" })).toBe(
      "need a little XNT in this wallet for the network fee",
    );
    expect(mapWalletError({ message: "Blockhash not found" })).toBe("took too long to approve — try again");
    expect(mapServerError("run_already_claimed")).toBe("this run is already on the board");
    expect(mapServerError("tx_wrong_run")).toBe("the X1 transaction didn't match this run");
  });
});
