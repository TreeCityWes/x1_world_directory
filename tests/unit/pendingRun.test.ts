import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPending, pendingKey, savePending, type PendingRun } from "@/lib/pendingRun";

const pending = (world: "big" | "classic"): PendingRun => ({ world, score: 15, diff: "normal",
  stats: { t: 10, kills: 4, damage: 80, captured: 0, win: false }, proof: null });
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

describe("pending-run recovery", () => {
  it("retains independent unclaimed worlds, including retry transaction signatures", () => {
    savePending("big", { ...pending("big"), txSig: "landed-big-transaction" });
    savePending("classic", pending("classic"));
    expect(loadPending("big")?.txSig).toBe("landed-big-transaction");
    savePending("classic", null);
    expect(loadPending("classic")).toBeNull();
    expect(loadPending("big")?.score).toBe(15);
  });
  it("migrates legacy runs only into the world in their token", () => {
    const old = { ...pending("big"), proof: { token: `${btoa(JSON.stringify({ world: "big" }))}.signature` } };
    storage.set("x1world_pending_run", JSON.stringify(old));
    expect(loadPending("classic")).toBeNull();
    expect(storage.has("x1world_pending_run")).toBe(true);
    expect(loadPending("big")?.world).toBe("big");
    expect(storage.has("x1world_pending_run")).toBe(false);
    expect(storage.has(pendingKey("big"))).toBe(true);
  });
  it("leaves unsigned legacy data intact instead of guessing its world", () => {
    storage.set("x1world_pending_run", JSON.stringify(pending("big")));
    expect(loadPending("big")).toBeNull();
    expect(loadPending("classic")).toBeNull();
    expect(storage.has("x1world_pending_run")).toBe(true);
  });
  it("ignores malformed, non-finite, mismatched and inaccessible storage", () => {
    for (const raw of ["{bad", JSON.stringify({ ...pending("big"), score: null }), JSON.stringify(pending("classic"))]) {
      storage.set(pendingKey("big"), raw);
      expect(loadPending("big")).toBeNull();
    }
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } });
    expect(loadPending("big")).toBeNull();
    expect(() => savePending("big", pending("big"))).not.toThrow();
  });
});
