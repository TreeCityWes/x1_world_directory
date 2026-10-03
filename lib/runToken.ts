/**
 * Server-issued run tokens (SEC-01).
 *
 * Every run mints a token at start — wallet or not — so a player can connect
 * at the end and still claim. The token binds difficulty + weekly mutator +
 * world (big / classic) + start time + a random run id (`rid`) so the POST
 * handler can:
 *   1. reject scores that never started a run on this server
 *   2. recompute score from claimed stats with the server's mutator
 *   3. compare claimed game-time against wall clock since issue
 *   4. accept each run exactly once (rid is consumed on claim)
 *
 * Tokens are HMAC-signed and expire after the run clock plus a buffer.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { SECRET_OK, deriveKey } from "@/lib/serverSecret";
import {
  RUN_SECONDS,
  activeMutator,
  isWorld,
  mutatorById,
  type DifficultyId,
  type WorldId,
} from "@/lib/scoreFormula";

const RUN_KEY = deriveKey("x1world/run-token/v1");

/** Pause / end-screen buffer beyond the run clock before the token expires. */
const PAUSE_BUFFER_SEC = 30 * 60;

export type RunClaims = {
  v: 2;
  rid: string;
  startedAt: number;
  difficulty: DifficultyId;
  mutatorId: string;
  exp: number;
  /** absent on tokens minted before worlds existed → classic */
  world?: WorldId;
};

/** The world a token was minted for (pre-world tokens are classic). */
export const claimsWorld = (c: RunClaims): WorldId => c.world ?? "classic";

const DIFFS: readonly string[] = ["normal", "hard", "cursed"];

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array | null {
  try {
    const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function sign(payload: string): string {
  return bytesToHex(hmac(sha256, RUN_KEY, utf8ToBytes(payload))).slice(0, 32);
}

export function issueRunToken(
  difficulty: DifficultyId,
  now = Date.now(),
  world: WorldId = "classic",
): {
  token: string;
  claims: RunClaims;
} | null {
  if (!SECRET_OK) return null;
  if (!DIFFS.includes(difficulty)) return null;
  if (!isWorld(world)) return null;
  const mutator = activeMutator(new Date(now));
  const ttlSec = RUN_SECONDS * mutator.timeMult + PAUSE_BUFFER_SEC;
  const claims: RunClaims = {
    v: 2,
    rid: bytesToHex(randomBytes(8)),
    startedAt: now,
    difficulty,
    mutatorId: mutator.id,
    exp: now + ttlSec * 1000,
    world,
  };
  const body = b64url(utf8ToBytes(JSON.stringify(claims)));
  return { token: `${body}.${sign(body)}`, claims };
}

export function verifyRunToken(
  token: string,
  now = Date.now(),
): { claims: RunClaims; error?: undefined } | { claims?: undefined; error: string } {
  if (!SECRET_OK) return { error: "misconfigured" };
  const [body, sig] = String(token ?? "").split(".");
  if (!body || !sig || sign(body) !== sig) return { error: "invalid_token" };
  const raw = b64urlDecode(body);
  if (!raw) return { error: "invalid_token" };
  let claims: RunClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(raw)) as RunClaims;
  } catch {
    return { error: "invalid_token" };
  }
  if (claims.v !== 2 || !/^[0-9a-f]{16}$/.test(String(claims.rid))) return { error: "invalid_token" };
  if (!DIFFS.includes(claims.difficulty)) return { error: "invalid_token" };
  if (!mutatorById(claims.mutatorId)) return { error: "invalid_mutator" };
  if (claims.world !== undefined && !isWorld(claims.world)) return { error: "invalid_token" };
  if (!Number.isFinite(claims.startedAt) || !Number.isFinite(claims.exp)) return { error: "invalid_token" };
  if (now > claims.exp) return { error: "token_expired" };
  if (claims.startedAt > now + 5_000) return { error: "token_future" };
  return { claims };
}
