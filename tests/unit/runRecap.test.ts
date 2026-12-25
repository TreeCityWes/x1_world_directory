import { expect, it } from "vitest";
import { nearestEvolution, nextRunTarget } from "@/lib/runRecap";
import { resetRun, run, useGame } from "@/lib/gameStore";

it("records the finished build independently from the next run", () => {
  resetRun("normal", "jack");
  run.upgrades = { multishot: 3, firerate: 3 };
  run.killedBy = "rug";
  run.captured = 1;
  run.permAdd.dmg = 0.1;
  useGame.getState().endRun("dead");
  const pending = useGame.getState().pending!;
  resetRun("hard", "theo");
  expect(pending.recap).toMatchObject({ character: "jack", deathCause: "rug", upgrades: { multishot: 3, firerate: 3 }, siteBonuses: { dmg: 0.1 } });
  expect(nearestEvolution(pending.recap!.upgrades)).toMatchObject({ id: "bladestorm", remaining: 1 });
  expect(nextRunTarget(pending)).toContain("XEN Detonation");
});

it("distinguishes ready ingredients from an already acquired evolution", () => {
  expect(nearestEvolution({ speed: 3, magnet: 3 })).toMatchObject({ id: "whirlwind", remaining: 0 });
  expect(nearestEvolution({ speed: 3, magnet: 3, whirlwind: 1 })?.id).not.toBe("whirlwind");
  expect(nearestEvolution({ whirlwind: 1, bladestorm: 1, tempest: 1, meltdown: 1, chainreaction: 1 })).toBeNull();
});
