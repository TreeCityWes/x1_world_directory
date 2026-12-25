import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The end-of-run claim: every run gets a server token at start, the finished
 * run waits in `pending` until the player posts it, a failed post keeps the
 * landed tx so a retry never re-signs, and a new run supersedes the old one.
 */

const { claimRun, beginRun, profile } = vi.hoisted(() => ({
  claimRun: vi.fn(),
  beginRun: vi.fn(async (difficulty: "normal" | "hard" | "cursed" = "normal") => ({
    token: "test-token",
    rid: "0123456789abcdef",
    startedAt: 1_700_000_000_000,
    difficulty,
    mutatorId: "none",
  })),
  profile: { name: "" },
}));

vi.mock("@/lib/leaderboard", () => ({
  claimRun: (c: unknown) => claimRun(c),
  beginRun: (d: "normal" | "hard" | "cursed") => beginRun(d),
}));
vi.mock("@/lib/profile", () => ({
  useProfile: { getState: () => profile },
}));

import { useGame } from "@/lib/gameStore";

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  claimRun.mockReset();
  beginRun.mockClear();
  profile.name = "";
  useGame.setState({ pending: null, claimState: { k: "idle" } });
});

describe("run claim flow", () => {
  it("mints a run token at the start of every run, wallet or not", () => {
    useGame.getState().start("hard");
    expect(beginRun).toHaveBeenCalledWith("hard");
  });

  it("keeps the finished run pending with its proof until claimed", async () => {
    useGame.getState().start("hard");
    useGame.getState().die();
    await flush();
    const p = useGame.getState().pending;
    expect(p?.diff).toBe("hard");
    expect(p?.proof?.rid).toBe("0123456789abcdef");
  });

  it("asks for a name before opening the wallet", async () => {
    useGame.getState().start("normal");
    useGame.getState().timeUp();
    await useGame.getState().claim();
    expect(claimRun).not.toHaveBeenCalled();
    expect(useGame.getState().claimState).toEqual({ k: "error", msg: "pick a name first" });
  });

  it("marks the run claimed only after the server accepts it", async () => {
    profile.name = "wes";
    claimRun.mockResolvedValue({ ok: true, verified: true, txSig: "SIG" });
    useGame.getState().start("normal");
    useGame.getState().timeUp();
    await useGame.getState().claim();
    expect(claimRun).toHaveBeenCalledTimes(1);
    expect(claimRun.mock.calls[0][0]).toMatchObject({ name: "wes", diff: "normal" });
    expect(useGame.getState().pending?.claimed).toEqual({ verified: true, txSig: "SIG" });
    expect(useGame.getState().claimState.k).toBe("done");

    // already claimed → the button is a no-op
    await useGame.getState().claim();
    expect(claimRun).toHaveBeenCalledTimes(1);
  });

  it("keeps a landed tx after a failed post so the retry re-posts instead of re-signing", async () => {
    profile.name = "wes";
    claimRun.mockResolvedValueOnce({ ok: false, error: "couldn't reach X1 — try again", txSig: "LANDED" });
    useGame.getState().start("normal");
    useGame.getState().timeUp();
    await useGame.getState().claim();
    expect(useGame.getState().pending?.claimed).toBeUndefined();
    expect(useGame.getState().pending?.txSig).toBe("LANDED");
    expect(useGame.getState().claimState).toEqual({ k: "error", msg: "couldn't reach X1 — try again" });

    claimRun.mockResolvedValueOnce({ ok: true, verified: true, txSig: "LANDED" });
    await useGame.getState().claim();
    expect(claimRun.mock.calls[1][0]).toMatchObject({ txSig: "LANDED" });
    expect(useGame.getState().pending?.claimed?.verified).toBe(true);
  });

  it("a new run replaces the unclaimed one", () => {
    useGame.getState().start("normal");
    useGame.getState().die();
    expect(useGame.getState().pending).not.toBeNull();
    useGame.getState().start("normal");
    expect(useGame.getState().pending).toBeNull();
  });
});
