import { NextResponse } from "next/server";
import { readJsonObject, RequestBodyError } from "@/lib/requestBody";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base58, base64 } from "@scure/base";
import { nonceValid } from "@/lib/nonce";
import { rateLimited } from "@/lib/ratelimit";
import { claimsWorld, verifyRunToken } from "@/lib/runToken";
import { verifyClaimTx } from "@/lib/onchain";
import { cleanName, runSignMessage } from "@/lib/leaderboardMessage";
import {
  BoardSchemaError,
  BoardUnavailableError,
  removeGuest,
  recordClaim,
  persistent,
  removeWallet,
  topBoard,
} from "@/lib/boardStore";
import { regions } from "@/lib/regions";
import { isBase58Address } from "@/lib/x1";
import {
  clampBoardScore,
  computeRunScore,
  isWorld,
  mutatorById,
  statsPlausible,
  type DifficultyId,
  type RunStats,
} from "@/lib/scoreFormula";

/**
 * Global leaderboards — one per world (big is the default game, classic the
 * original small planet). One row per wallet × difficulty × world (personal best).
 *
 * A claim is one of:
 *   - kind "tx":  an X1 memo transaction the server re-fetches and checks
 *                 → stored with `tx_sig`, shown as verified on-chain
 *   - kind "sig": a wallet-signed message (no fee) → ranked, unverified
 * Both must present the run token minted at run start; its rid is consumed so
 * each run can be claimed once.
 */

const DIFFS: readonly string[] = ["normal", "hard", "cursed"];
const SITE_COUNT = regions.length;

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function GET(request: Request) {
  try {
    const d = new URL(request.url).searchParams.get("diff");
    const diff = d && DIFFS.includes(d) ? (d as DifficultyId) : null;
    const w = new URL(request.url).searchParams.get("world");
    const world = isWorld(w) ? w : "big";
    const rows = await topBoard(diff, world);
    const board = rows.map((r, i) => ({
      rank: i + 1,
      name: r.name,
      wallet: r.wallet,
      score: r.score,
      diff: r.diff,
      verified: !!r.txSig,
      txSig: r.txSig,
    }));
    return NextResponse.json(
      { ok: true, board, world, persistent: persistent() },
      { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } },
    );
  } catch {
    return NextResponse.json({ ok: false, board: [] }, { status: 500 });
  }
}

type ClaimBody = {
  kind?: "tx" | "sig";
  name?: string;
  wallet?: string;
  score?: number;
  diff?: string;
  stats?: Partial<RunStats>;
  runToken?: string;
  txSig?: string;
  sig?: string;
};

export async function POST(req: Request) {
  try {
    if (rateLimited(req, "post", 12)) return fail("rate", 429);
    const body = (await readJsonObject(req)) as ClaimBody;
    const name = cleanName(body.name);
    const wallet = isBase58Address(String(body.wallet ?? "")) ? String(body.wallet) : "";
    const claimedScore = Math.round(Number(body.score) || 0);
    const diff = (DIFFS.includes(String(body.diff)) ? String(body.diff) : "normal") as DifficultyId;
    if (!name) return fail("name_required");
    if (claimedScore <= 0) return fail("bad_score");
    if (!wallet) return fail("wallet_proof_required", 401);

    const tokenCheck = verifyRunToken(String(body.runToken ?? ""));
    if (!tokenCheck.claims) return fail(tokenCheck.error ?? "run_token_required", 401);
    const claims = tokenCheck.claims;
    if (claims.difficulty !== diff) return fail("difficulty_mismatch");
    const mutator = mutatorById(claims.mutatorId);
    if (!mutator) return fail("invalid_mutator");
    // the token, not the body, says which world was played: rules and board follow it
    const world = claimsWorld(claims);

    const stats: RunStats = {
      t: Number(body.stats?.t) || 0,
      kills: Math.round(Number(body.stats?.kills) || 0),
      damage: Number(body.stats?.damage) || 0,
      captured: Math.round(Number(body.stats?.captured) || 0),
      win: !!body.stats?.win,
    };
    if (stats.captured > SITE_COUNT) return fail("captures_impossible");
    const bad = statsPlausible(stats, {
      timeMult: mutator.timeMult,
      wallElapsedSec: (Date.now() - claims.startedAt) / 1000,
      world,
    });
    if (bad) return fail(bad);

    const expected = clampBoardScore(
      computeRunScore({ ...stats, difficulty: diff, mutatorScoreMult: mutator.scoreMult, timeMult: mutator.timeMult, world }),
    );
    const score = clampBoardScore(claimedScore);
    if (score !== expected) return fail("score_mismatch");

    let txSig: string | null = null;
    if (body.kind === "tx") {
      txSig = String(body.txSig ?? "");
      const err = await verifyClaimTx(txSig, { wallet, rid: claims.rid, score, diff, startedAt: claims.startedAt });
      if (err) return fail(err, err === "rpc_unreachable" ? 502 : 400);
    } else {
      const msg = new TextEncoder().encode(runSignMessage({ score, diff, stats, rid: claims.rid }));
      let ok = false;
      try {
        ok = ed25519.verify(base64.decode(String(body.sig ?? "")), msg, base58.decode(wallet));
      } catch {
        ok = false;
      }
      if (!ok) return fail("invalid_wallet_proof", 401);
    }

    // Canonical verified content, independent of JSON key order or signature
    // encoding. Only an identical authenticated retry can acknowledge a receipt.
    const fingerprint = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify({
      wallet, name, score, diff, world, txSig, stats,
    }))));
    if (!(await recordClaim(claims.rid, fingerprint, { name, wallet, score, diff, txSig, world }))) {
      return fail("run_already_claimed", 409);
    }
    return NextResponse.json({ ok: true, verified: !!txSig });
  } catch (e) {
    if (e instanceof BoardUnavailableError) return fail("unavailable", 503);
    if (e instanceof RequestBodyError) return fail(e.message, e.status);
    if (e instanceof BoardSchemaError) return fail("board_migration_pending", 503);
    return fail("server_error", 500);
  }
}

/** Wallet removal requires a nonce signature. Legacy guests supply their device ID. Not a ban — the next claim re-adds them. */
export async function DELETE(req: Request) {
  try {
    if (rateLimited(req, "del", 5)) return fail("rate", 429);
    const b = (await readJsonObject(req)) as { wallet?: string; ts?: string; nonce?: string; sig?: string; deviceId?: string };
    if (!b.wallet && typeof b.deviceId === "string" && /^[\w-]{8,64}$/.test(b.deviceId)) {
      await removeGuest(b.deviceId);
      return NextResponse.json({ ok: true });
    }
    const wallet = isBase58Address(String(b.wallet ?? "")) ? String(b.wallet) : "";
    if (!wallet || !(b.ts && b.nonce && b.sig && nonceValid(b.ts, b.nonce))) return fail("proof_required", 401);
    const msg = new TextEncoder().encode(`x1.world · remove my entries · ${b.nonce}`);
    let proven = false;
    try {
      proven = ed25519.verify(base64.decode(b.sig), msg, base58.decode(wallet));
    } catch {
      proven = false;
    }
    if (!proven) return fail("invalid_wallet_proof", 401);
    await removeWallet(wallet);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BoardUnavailableError) return fail("unavailable", 503);
    if (e instanceof RequestBodyError) return fail(e.message, e.status);
    return fail("server_error", 500);
  }
}
