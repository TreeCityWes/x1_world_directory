import { NextResponse } from "next/server";
import { readJsonObject, RequestBodyError } from "@/lib/requestBody";
import { boardAvailable } from "@/lib/boardStore";
import { issueRunToken } from "@/lib/runToken";
import { rateLimited } from "@/lib/ratelimit";
import { isWorld, type DifficultyId } from "@/lib/scoreFormula";

/**
 * Mint a run token at the start of every run (SEC-01). The client presents
 * it when claiming the score; its rid makes each run claimable once.
 */
export async function POST(req: Request) {
  try {
    if (rateLimited(req, "run", 20)) {
      return NextResponse.json({ ok: false, error: "rate" }, { status: 429 });
    }
    const body = (await readJsonObject(req)) as { difficulty?: string; world?: string };
    const difficulty = (["normal", "hard", "cursed"].includes(String(body.difficulty))
      ? String(body.difficulty)
      : "normal") as DifficultyId;
    // (clients that predate worlds send none — they played classic)
    const world = isWorld(body.world) ? body.world : "classic";
    const issued = boardAvailable() && issueRunToken(difficulty, Date.now(), world);
    if (!issued) {
      // Misconfigured production (no HMAC secret) — ranked submits will also
      // fail closed. Return 200 so clients don't log a console network error
      // on every casual start (smoke / guests / local demos).
      return NextResponse.json({ ok: false, error: "unavailable" });
    }
    return NextResponse.json({
      ok: true,
      token: issued.token,
      rid: issued.claims.rid,
      startedAt: issued.claims.startedAt,
      difficulty: issued.claims.difficulty,
      mutatorId: issued.claims.mutatorId,
      exp: issued.claims.exp,
      world,
    });
  } catch (e) {
    if (e instanceof RequestBodyError) return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
