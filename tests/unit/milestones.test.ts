import { afterEach, expect, it, vi } from "vitest";
import { readMilestones, saveMilestones } from "@/lib/milestones";
import { resetRun, run, useGame } from "@/lib/gameStore";

afterEach(() => vi.unstubAllGlobals());

it("persists only known cosmetic milestones and tolerates denied storage", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => saved.get(key), setItem: (key: string, value: string) => saved.set(key, value) } });
  saveMilestones(["capture", "evolution"]);
  expect(readMilestones()).toEqual(["capture", "evolution"]);
  saved.set("x1world_milestones_v1", '["capture","capture","not-a-badge"]');
  expect(readMilestones()).toEqual(["capture"]);
  vi.stubGlobal("window", { get localStorage() { throw new Error("denied"); } });
  expect(readMilestones()).toEqual([]);
  expect(() => saveMilestones(["victory"])).not.toThrow();
});

it("awards badges once and never changes combat stats", () => {
  resetRun("normal", "ninja");
  useGame.setState({ milestones: [], earnedMilestones: [] });
  const stats = JSON.stringify(run);
  useGame.getState().unlockMilestone("capture");
  useGame.getState().unlockMilestone("capture");
  expect(useGame.getState().milestones).toEqual(["capture"]);
  expect(JSON.stringify(run)).toBe(stats);
  run.practice = true;
  useGame.getState().unlockMilestone("victory");
  expect(useGame.getState().milestones).toEqual(["capture"]);
});

it("earns evolution and victory from their game events", () => {
  resetRun("normal", "ninja");
  useGame.setState({ milestones: [], earnedMilestones: [], mode: "levelup", choices: ["whirlwind"] });
  run.upgrades = { speed: 3, magnet: 3 };
  useGame.getState().pick("whirlwind");
  expect(useGame.getState().milestones).toContain("evolution");
  useGame.getState().win();
  expect(useGame.getState().milestones).toContain("victory");
});
