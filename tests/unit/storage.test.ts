import { afterEach, describe, expect, it, vi } from "vitest";
import { readLocal, writeLocal, readBest } from "@/lib/storage";

afterEach(() => vi.unstubAllGlobals());

describe("optional browser storage", () => {
  it("survives denied reads and quota errors", () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("SecurityError"); } });
    expect(readLocal("x")).toBeNull();
    expect(() => writeLocal("x", "1")).not.toThrow();
    vi.stubGlobal("window", { localStorage: { setItem() { throw new Error("QuotaExceededError"); } } });
    expect(() => writeLocal("x", "1")).not.toThrow();
  });
  it.each(["NaN", "Infinity", "-1", "broken"])("ignores corrupt best score %s", (value) => {
    vi.stubGlobal("window", { localStorage: { getItem: () => value } });
    expect(readBest("best")).toBe(0);
  });
});
