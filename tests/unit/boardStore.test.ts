import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let board: typeof import("@/lib/boardStore");
const row = { wallet: "wallet", name: "Ninja", score: 100, diff: "normal" as const, world: "big" as const, txSig: "sig" };
const missing = () => new Response(JSON.stringify({ code: "PGRST202" }), { status: 404 });

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_x1_world_new_SUPABASE_URL", "https://example.invalid");
  vi.stubEnv("x1_world_new_SUPABASE_SERVICE_ROLE_KEY", "test-key");
  board = await import("@/lib/boardStore");
  board.__resetBoardForTests();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("persistent leaderboard integrity", () => {
  it("refuses claims when replay protection has not been migrated", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => missing()));
    await expect(board.recordClaim("run", "fingerprint", row)).rejects.toBeInstanceOf(board.BoardSchemaError);
    await expect(board.recordClaim("run", "fingerprint", row)).rejects.toBeInstanceOf(board.BoardSchemaError);
  });
  it("does not report failed atomic commits as successful claims", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(board.recordClaim("run", "fingerprint", row)).rejects.toThrow("sb claim 503");
    // No application-side rollback request: the database owns the transaction.
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("also fails closed for classic claims when the RPC is missing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => missing()));
    await expect(board.recordClaim("run", "fingerprint", { ...row, world: "classic" })).rejects.toBeInstanceOf(board.BoardSchemaError);
  });
  it("uses a single RPC and rejects malformed acknowledgements", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    await expect(board.recordClaim("run", "fingerprint", row)).resolves.toBe(true);
    expect(fetcher.mock.calls[0][0]).toContain("/rpc/claim_score");
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ p_rid: "run", p_fingerprint: "fingerprint", p_world: "big", p_tx_sig: "sig" });
    await expect(board.recordClaim("run", "fingerprint", row)).rejects.toThrow("invalid claim receipt");
  });
  it("includes Normal scores in mixed ranking even when raw Cursed scores dominate", async () => {
    const fetcher = vi.fn(async (url: string) => {
      const diff = new URL(url).searchParams.get("diff");
      const rows = diff === "eq.normal"
        ? [{ name: "Normal", wallet: "normal", score: 100, diff: "normal" }]
        : diff === "eq.cursed"
          ? Array.from({ length: 25 }, (_, i) => ({ name: "Cursed", wallet: `c${i}`, score: 150, diff: "cursed" }))
          : [];
      return Response.json(rows);
    });
    vi.stubGlobal("fetch", fetcher);
    const rows = await board.topBoard(null, "big");
    expect(rows).toHaveLength(25);
    expect(rows[0].wallet).toBe("normal");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

it("retains wallet eligibility on every legacy read fallback", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(missing()).mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal("fetch", fetcher);
  await board.topBoard("normal", "classic");
  expect(fetcher).toHaveBeenCalledTimes(3);
  for (const [url] of fetcher.mock.calls) {
    const filters = new URL(url).searchParams;
    expect(filters.get("verified")).toBe("eq.true");
    expect(filters.get("member")).toBe("like.w:*");
  }
});

it("refuses to mint or acknowledge claims in production with only a service key", async () => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_x1_world_new_SUPABASE_URL", "");
  vi.stubEnv("POSTGREST_URL", "");
  const store = await import("@/lib/boardStore");
  expect(store.boardAvailable()).toBe(false);
  await expect(store.recordClaim("rid", "fingerprint", row)).rejects.toBeInstanceOf(store.BoardUnavailableError);
  await expect(store.removeWallet("wallet")).rejects.toBeInstanceOf(store.BoardUnavailableError);
  const run = await import("@/app/api/leaderboard/run/route");
  const res = await run.POST(new Request("http://localhost/api/leaderboard/run", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  }));
  expect(await res.json()).toEqual({ ok: false, error: "unavailable" });
});

it("restricts legacy removal to one exact guest member", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const route = await import("@/app/api/leaderboard/route");
  const remove = (deviceId: string) => route.DELETE(new Request("http://localhost/api/leaderboard", {
    method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId }),
  }));
  expect((await remove("w:wallet:hard")).status).toBe(401);
  expect((await remove("test-device")).status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(url).searchParams.get("member")).toBe("eq.d:test-device");
  expect(init.method).toBe("DELETE");
});
