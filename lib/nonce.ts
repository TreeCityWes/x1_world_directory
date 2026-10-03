import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { SECRET_OK, deriveKey } from "@/lib/serverSecret";

/** Stateless signing nonce: HMAC(ts) with a server secret, valid 5 minutes.
 *  Only the self-serve DELETE uses it — score claims are bound to a
 *  single-use run id instead. */
const NONCE_KEY = deriveKey("x1world/nonce/v1");

export function nonceFor(ts: string) {
  return bytesToHex(hmac(sha256, NONCE_KEY, utf8ToBytes(`x1world-nonce:${ts}`))).slice(0, 32);
}

export function nonceValid(ts: string, nonce: string) {
  if (!SECRET_OK) return false; // misconfigured production → verification off
  const age = Date.now() - Number(ts);
  return Number.isFinite(age) && age >= 0 && age < 5 * 60_000 && nonceFor(ts) === nonce;
}
