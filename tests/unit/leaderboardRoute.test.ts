import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, base64 } from "@scure/base";
import { MEMO_PROGRAM } from "@/lib/x1";

type LeaderboardRoute = typeof import("@/app/api/leaderboard/route");
type RunRoute = typeof import("@/app/api/leaderboard/run/route");
type NonceModule = typeof import("@/lib/nonce");
type ScoreModule = typeof import("@/lib/scoreFormula");
type MsgModule = typeof import("@/lib/leaderboardMessage");

let route: LeaderboardRoute;
let runRoute: RunRoute;
let nonces: NonceModule;
let score: ScoreModule;
let msg: MsgModule;

beforeAll(async () => {
  process.env["NEXT_PUBLIC_x1_world_new_SUPABASE_URL"] = "";
  process.env.SUPABASE_URL = "";
  process.env["x1_world_new_SUPABASE_SERVICE_ROLE_KEY"] = "";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "";
  route = await import("@/app/api/leaderboard/route");
  runRoute = await import("@/app/api/leaderboard/run/route");
  nonces = await import("@/lib/nonce");
  score = await import("@/lib/scoreFormula");
  msg = await import("@/lib/leaderboardMessage");
});

afterEach(() => {
  vi.restoreAllMocks();
});

let ip = 10;
function jsonRequest(method: "POST" | "DELETE", body: unknown, path = "http://localhost/api/leaderboard") {
  return new Request(path, {
    method,
    // fresh IP per request so the per-IP rate limiter never trips in tests
    headers: { "Content-Type": "application/json", "x-forwarded-for": `203.0.113.${ip++}` },
    body: JSON.stringify(body),
  });
}

type Proof = { token: string; rid: string; startedAt: number; mutatorId: string };

async function mint(difficulty: "normal" | "hard" | "cursed", world?: "big" | "classic"): Promise<Proof> {
  const res = await runRoute.POST(jsonRequest("POST", { difficulty, world }, "http://localhost/api/leaderboard/run"));
  expect(res.status).toBe(200);
  const proof = (await res.json()) as Proof;
  expect(proof.rid).toMatch(/^[0-9a-f]{16}$/);
  return proof;
}

function wallet(seed: number) {
  const secret = new Uint8Array(32).fill(seed);
  return { secret, address: base58.encode(ed25519.getPublicKey(secret)) };
}

const STATS = { t: 2, kills: 5, damage: 400, captured: 1, win: false };

function expectedScore(
  proof: Proof,
  diff: "normal" | "hard" | "cursed",
  stats = STATS,
  world: "big" | "classic" = "classic",
) {
  const m = score.mutatorById(proof.mutatorId)!;
  return score.clampBoardScore(
    score.computeRunScore({ ...stats, difficulty: diff, mutatorScoreMult: m.scoreMult, timeMult: m.timeMult, world }),
  );
}

function sigClaim(
  w: ReturnType<typeof wallet>,
  proof: Proof,
  diff: "normal" | "hard" | "cursed",
  opts: { score?: number; stats?: typeof STATS; name?: string; world?: "big" | "classic" } = {},
) {
  const stats = opts.stats ?? STATS;
  const s = opts.score ?? expectedScore(proof, diff, stats, opts.world);
  const message = new TextEncoder().encode(msg.runSignMessage({ score: s, diff, stats, rid: proof.rid }));
  return {
    kind: "sig",
    name: opts.name ?? "signed",
    wallet: w.address,
    score: s,
    diff,
    stats,
    runToken: proof.token,
    sig: base64.encode(ed25519.sign(message, w.secret)),
  };
}

/** A confirmed getTransaction result carrying `memo`, paid by `payer`. */
function rpcTx(payer: string, memo: string, err: unknown = null) {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      blockTime: Math.floor(Date.now() / 1000),
      meta: { err },
      transaction: {
        message: {
          accountKeys: [payer, MEMO_PROGRAM],
          instructions: [{ programIdIndex: 1, data: base58.encode(new TextEncoder().encode(memo)) }],
        },
      },
    },
  };
}

const FAKE_SIG = base58.encode(new Uint8Array(64).fill(9));

describe("leaderboard route", () => {
  it("rejects claims without a wallet", async () => {
    const res = await route.POST(jsonRequest("POST", { name: "guest", score: 500_000, diff: "cursed" }));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ ok: false, error: "wallet_proof_required" });
  });

  it("rejects a signed claim without a run token", async () => {
    const w = wallet(3);
    const proof = await mint("hard");
    const body = { ...sigClaim(w, proof, "hard"), runToken: undefined };
    const res = await route.POST(jsonRequest("POST", body));
    expect(res.status).toBe(401);
  });

  it("acknowledges exact retries, rejects altered claims and inflated scores, and allows removal", async () => {
    const w = wallet(7);
    const proof = await mint("hard");

    const ok = await route.POST(jsonRequest("POST", sigClaim(w, proof, "hard")));
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toMatchObject({ ok: true, verified: false });

    // An exact retry acknowledges the original receipt without a second write.
    const replay = await route.POST(jsonRequest("POST", sigClaim(w, proof, "hard")));
    expect(replay.status).toBe(200);
    const changed = await route.POST(jsonRequest("POST", { ...sigClaim(w, proof, "hard"), name: "Changed" }));
    expect(changed.status).toBe(409);
    await expect(changed.json()).resolves.toMatchObject({ error: "run_already_claimed" });

    // a signature over an inflated score still fails the server recompute
    const proof2 = await mint("hard");
    const lie = expectedScore(proof2, "hard") + 50_000;
    const forged = await route.POST(jsonRequest("POST", sigClaim(w, proof2, "hard", { score: lie })));
    expect(forged.status).toBe(400);
    await expect(forged.json()).resolves.toMatchObject({ error: "score_mismatch" });

    const board = (await (await route.GET(new Request("http://localhost/api/leaderboard?world=classic"))).json()) as {
      board: { wallet: string; score: number; verified: boolean }[];
    };
    expect(board.board).toContainEqual(
      expect.objectContaining({ wallet: w.address, score: expectedScore(proof, "hard"), verified: false }),
    );

    const ts = String(Date.now());
    const nonce = nonces.nonceFor(ts);
    const removeSig = base64.encode(
      ed25519.sign(new TextEncoder().encode(`x1.world · remove my entries · ${nonce}`), w.secret),
    );
    const removed = await route.DELETE(jsonRequest("DELETE", { wallet: w.address, ts, nonce, sig: removeSig }));
    expect(removed.status).toBe(200);
  });

  it("rejects a signature made for a different run", async () => {
    const w = wallet(8);
    const a = await mint("normal");
    const b = await mint("normal");
    // signed over run a's rid, but presents run b's token
    const body = { ...sigClaim(w, a, "normal"), runToken: b.token };
    const res = await route.POST(jsonRequest("POST", body));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ error: "invalid_wallet_proof" });
  });

  it("verifies an on-chain claim against X1 and marks it verified", async () => {
    const w = wallet(21);
    const proof = await mint("normal");
    const s = expectedScore(proof, "normal");
    const memo = msg.claimMemo({ score: s, diff: "normal", captured: 1, total: 67, name: "chain", rid: proof.rid });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(rpcTx(w.address, memo))));

    const res = await route.POST(
      jsonRequest("POST", {
        kind: "tx",
        name: "chain",
        wallet: w.address,
        score: s,
        diff: "normal",
        stats: STATS,
        runToken: proof.token,
        txSig: FAKE_SIG,
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, verified: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const board = (await (await route.GET(new Request("http://localhost/api/leaderboard?diff=normal&world=classic"))).json()) as {
      board: { wallet: string; verified: boolean; txSig: string | null }[];
    };
    expect(board.board).toContainEqual(expect.objectContaining({ wallet: w.address, verified: true, txSig: FAKE_SIG }));
  });

  it("rejects an on-chain claim whose memo names another run or was paid by someone else", async () => {
    const w = wallet(22);
    const other = wallet(23);
    const proof = await mint("normal");
    const s = expectedScore(proof, "normal");
    const body = {
      kind: "tx",
      name: "chain",
      wallet: w.address,
      score: s,
      diff: "normal",
      stats: STATS,
      runToken: proof.token,
      txSig: FAKE_SIG,
    };

    const wrongRun = msg.claimMemo({ score: s, diff: "normal", captured: 1, total: 67, name: "x", rid: "0123456789abcdef" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(rpcTx(w.address, wrongRun))));
    const a = await route.POST(jsonRequest("POST", body));
    expect(a.status).toBe(400);
    await expect(a.json()).resolves.toMatchObject({ error: "tx_wrong_run" });

    vi.restoreAllMocks();
    const rightMemo = msg.claimMemo({ score: s, diff: "normal", captured: 1, total: 67, name: "x", rid: proof.rid });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(rpcTx(other.address, rightMemo))));
    const b = await route.POST(jsonRequest("POST", body));
    expect(b.status).toBe(400);
    await expect(b.json()).resolves.toMatchObject({ error: "tx_wrong_signer" });

    // the failed attempts didn't burn the run — a valid tx still claims it
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(rpcTx(w.address, rightMemo))));
    const c = await route.POST(jsonRequest("POST", body));
    expect(c.status).toBe(200);
  });

  it("keeps separate personal bests per difficulty for the same wallet", async () => {
    const w = wallet(11);
    const hard = await mint("hard");
    const cursed = await mint("cursed");
    const cursedStats = { ...STATS, kills: 20, damage: 2000 };
    expect((await route.POST(jsonRequest("POST", sigClaim(w, hard, "hard", { name: "multi" })))).status).toBe(200);
    expect(
      (await route.POST(jsonRequest("POST", sigClaim(w, cursed, "cursed", { name: "multi", stats: cursedStats })))).status,
    ).toBe(200);

    const all = (await (await route.GET(new Request("http://localhost/api/leaderboard?world=classic"))).json()) as {
      board: { wallet: string; diff: string }[];
    };
    // the mixed board keeps one row per wallet: its best normalized score
    expect(all.board.filter((e) => e.wallet === w.address)).toEqual([
      expect.objectContaining({ wallet: w.address, diff: "cursed" }),
    ]);

    const hardOnly = (await (await route.GET(new Request("http://localhost/api/leaderboard?diff=hard&world=classic"))).json()) as {
      board: { wallet: string; diff: string }[];
    };
    expect(hardOnly.board.filter((e) => e.wallet === w.address)).toEqual([
      expect.objectContaining({ wallet: w.address, diff: "hard" }),
    ]);
  });

  describe("big world", () => {
    const board = async (q: string) =>
      (
        (await (await route.GET(new Request(`http://localhost/api/leaderboard?${q}`))).json()) as {
          board: { wallet: string; score: number }[];
        }
      ).board;
    // pretend the claim arrives `sec` seconds into the run (wall-clock check)
    const at = (proof: Proof, sec: number) => vi.spyOn(Date, "now").mockReturnValue(proof.startedAt + sec * 1000);
    afterEach(() => vi.restoreAllMocks());

    it("ranks a big run on the big board only, and the board defaults to big", async () => {
      const w = wallet(31);
      const proof = await mint("normal", "big");
      at(proof, 12);
      // A beacon collected on contact during a normal run.
      const stats = { t: 9, kills: 12, damage: 900, captured: 1, win: false };
      const res = await route.POST(jsonRequest("POST", sigClaim(w, proof, "normal", { name: "giant", stats, world: "big" })));
      expect(res.status).toBe(200);
      expect((await board("world=big")).some((e) => e.wallet === w.address)).toBe(true);
      expect((await board("")).some((e) => e.wallet === w.address)).toBe(true);
      expect((await board("world=classic")).some((e) => e.wallet === w.address)).toBe(false);
    });

    it("rejects more beacon captures than replacement spawns allow", async () => {
      const w = wallet(32);
      const proof = await mint("normal", "big");
      at(proof, 20);
      // Three initial beacons + at most six replacements in 15 seconds.
      const stats = { t: 15, kills: 30, damage: 3000, captured: 10, win: false };
      const res = await route.POST(jsonRequest("POST", sigClaim(w, proof, "normal", { stats, world: "big" })));
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({ error: "captures_too_fast" });
    });

    it("accepts a 12-zone win scored with the big win bonus; classic rules refuse it", async () => {
      const w = wallet(33);
      const stats = { t: 200, kills: 400, damage: 90_000, captured: 12, win: true };
      // the classic formula (bonus scaled to 65 sites) doesn't match a big claim
      const big = await mint("hard", "big");
      at(big, 210);
      const wrong = expectedScore(big, "hard", stats, "classic");
      const mism = await route.POST(jsonRequest("POST", sigClaim(w, big, "hard", { stats, world: "big", score: wrong })));
      await expect(mism.json()).resolves.toMatchObject({ error: "score_mismatch" });
      vi.restoreAllMocks();

      const big2 = await mint("hard", "big");
      at(big2, 210);
      const ok = await route.POST(jsonRequest("POST", sigClaim(w, big2, "hard", { stats, world: "big", name: "zones" })));
      expect(ok.status).toBe(200);
      expect(score.winBonus(12, score.BIG_WIN_TARGET)).toBe(1000);
      vi.restoreAllMocks();

      // classic still wants a serious clear before a win counts
      const classic = await mint("hard", "classic");
      at(classic, 210);
      const res = await route.POST(jsonRequest("POST", sigClaim(w, classic, "hard", { stats })));
      await expect(res.json()).resolves.toMatchObject({ error: "win_without_captures" });
    });
  });
});
