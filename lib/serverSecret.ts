import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * One server secret, many derived keys. The raw service-role key is never
 * used directly as an HMAC secret (SEC-05). Production without a secret fails
 * closed: callers check `SECRET_OK` and refuse to sign or verify (SEC-03).
 */
const RAW =
  process.env["x1_world_new_SUPABASE_SERVICE_ROLE_KEY"] ??
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "";

export const SECRET_OK = !!RAW || process.env.NODE_ENV !== "production";

export function deriveKey(purpose: string): Uint8Array {
  return hmac(sha256, utf8ToBytes(RAW || "x1world-dev-nonce-key"), utf8ToBytes(purpose));
}
