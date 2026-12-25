import { NextResponse } from "next/server";
import { readJsonObject, RequestBodyError } from "@/lib/requestBody";
import { rateLimited } from "@/lib/ratelimit";
import { isMemoOnly } from "@/lib/onchain";
import { X1_RPC } from "@/lib/x1";

/**
 * Broadcast a wallet-signed score memo to X1 mainnet. Fallback for wallets /
 * extensions that block the browser's direct RPC send. Only single-instruction
 * Memo transactions are relayed — this is not a general-purpose X1 relay.
 */

const MAX_B64 = 2400; // ~1232-byte packet + base64 overhead

export async function POST(req: Request) {
  if (rateLimited(req, "inscribe", 8)) {
    return NextResponse.json({ error: "rate" }, { status: 429 });
  }
  try {
    const body = await readJsonObject(req, 4096);
    const tx = typeof body.tx === "string" ? body.tx.trim() : "";
    if (!tx || tx.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(tx)) {
      return NextResponse.json({ error: "invalid transaction" }, { status: 400 });
    }
    if (!isMemoOnly(Uint8Array.from(Buffer.from(tx, "base64")))) {
      return NextResponse.json({ error: "only score memos can be relayed" }, { status: 400 });
    }
    const res = await fetch(X1_RPC, {
      signal: AbortSignal.timeout(8000),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "sendTransaction",
        params: [tx, { encoding: "base64", preflightCommitment: "confirmed" }],
      }),
    });
    if (!res.ok) return NextResponse.json({ error: "couldn't reach X1 — try again" }, { status: 502 });
    const j = (await res.json()) as { result?: string; error?: { message?: string } };
    if (j.error?.message) return NextResponse.json({ error: j.error.message }, { status: 400 });
    if (!j.result) return NextResponse.json({ error: "rpc did not return a signature" }, { status: 502 });
    return NextResponse.json({ sig: j.result });
  } catch (e) {
    if (e instanceof RequestBodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "couldn't reach X1 — try again" }, { status: 502 });
  }
}
