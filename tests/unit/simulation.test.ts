import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Quaternion, Vector3 } from "three";

vi.mock("@/lib/sound", () => ({ sfx: new Proxy({}, { get: () => () => undefined }), duckMusic: () => undefined }));

describe.each([false, true])("simulation (big=%s)", (big) => {
  let game: typeof import("@/lib/gameStore");
  let sim: typeof import("@/lib/game/sim");
  let world: typeof import("@/lib/game/world").world;
  let scale: typeof import("@/lib/game/scale");
  const q = new Quaternion();
  beforeEach(async () => {
    vi.resetModules();
    vi.doMock("@/lib/game/scale", async () => {
      const real = await vi.importActual<typeof import("@/lib/game/scale")>("@/lib/game/scale");
      return { ...real, BIG: big, WORLD: big ? "big" : "classic", R: big ? 20 : 2.4,
        K: big ? 20 / 2.4 : 1, SITE_GOAL: big ? 12 : real.SITE_GOAL,
        arc: (n: number) => n / (big ? 20 / 2.4 : 1) };
    });
    game = await import("@/lib/gameStore");
    sim = await import("@/lib/game/sim");
    ({ world } = await import("@/lib/game/world"));
    scale = await import("@/lib/game/scale");
    game.resetRun("normal", "ninja");
    game.useGame.setState({ mode: "play" });
    sim.beginWorld();
    sim.orient(q);
    world.spawnAt = Infinity;
    world.siteRespawnAt = Infinity;
    world.siteIds = [];
  });
  afterEach(() => vi.doUnmock("@/lib/game/scale"));

  it.skipIf(!big)("teaches real mechanics without scores, bosses, damage or replacing an unclaimed run", async () => {
    game.run.t = 10;
    game.useGame.getState().endRun("timeup");
    const pending = game.useGame.getState().pending;
    const best = game.useGame.getState().best;
    const { moveState } = await import("@/lib/gameState");
    game.useGame.getState().startPractice();
    sim.beginWorld();
    sim.orient(q);
    expect(world.siteIds).toEqual([]);
    for (let i = 0; i < 60; i++) sim.step(1 / 120, q);
    expect(world.enemies.some(e => e.alive)).toBe(false);
    expect(game.useGame.getState().practicePhase).toBe("move");
    moveState.inputActive = true;
    for (let i = 0; i < 100; i++) {
      world.pLocal.set(Math.sin(i * 0.002), Math.cos(i * 0.002), 0);
      sim.step(1 / 120, q);
    }
    moveState.inputActive = false;
    expect(game.useGame.getState().practicePhase).toBe("attack");
    // Stand still and let the actual telegraph, auto-aim, weapon, enemy and
    // pickup systems run. No synthetic kill or XP assignment.
    for (let i = 0; i < 2400 && game.useGame.getState().practicePhase !== "pickup"; i++) sim.step(1 / 120, q);
    expect(game.run.hp).toBe(game.run.maxHp);
    expect(game.run.kills).toBe(1);
    expect(game.useGame.getState().practicePhase).toBe("pickup");
    world.pLocal.copy(world.gems.find(g => g.alive)!.dir);
    for (let i = 0; i < 370; i++) sim.step(1 / 120, q);
    expect(game.useGame.getState().practicePhase).toBe("dash");
    game.run.dashAt = game.run.t;
    sim.step(1 / 120, q);
    expect(game.useGame.getState().practicePhase).toBe("capture");
    const { regions } = await import("@/lib/regions");
    const { siteDir } = await import("@/lib/game/sitePos");
    world.pLocal.set(...siteDir(regions.find(r => r.id === world.siteIds[0])!));
    for (let i = 0; i < 610 && game.useGame.getState().mode === "play"; i++) sim.step(1 / 120, q);
    expect(game.useGame.getState().practicePhase).toBe("done");
    expect(game.useGame.getState().mode).toBe("paused");
    expect(game.useGame.getState().pending).toBe(pending);
    expect(game.useGame.getState().best).toBe(best);
    expect(game.useGame.getState().earnedMilestones).toEqual([]);
    expect(world.finalWanted).toBe(false);
    game.useGame.getState().openMenu();
    expect(game.useGame.getState().pending).toBe(pending);
  });

  it("freezes game time, health and entities while paused", () => {
    game.useGame.getState().pause();
    expect(sim.step(1 / 120, q)).toBe(false);
    expect(game.run.t).toBe(0);
    expect(game.run.hp).toBe(100);
    expect(world.enemies.every((e) => !e.alive)).toBe(true);
  });
  it("collects an active site on entry without stopping, and only once", async () => {
    const { regions } = await import("@/lib/regions");
    const { setSiteDir } = await import("@/lib/game/sitePos");
    const id = regions[0].id;
    const radius = big ? scale.ZONE_RADIUS : 0.12 * 2.4;
    setSiteDir(id, [0, 1, 0]);
    world.siteIds = [id];
    game.useGame.getState().setActiveSites([id]);
    const outside = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (radius + 0.1) / scale.R);
    sim.orient(outside);
    sim.step(1 / 120, outside);
    expect(game.run.captured).toBe(0);
    const inside = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (radius - 0.05) / scale.R);
    sim.orient(inside);
    sim.step(1 / 120, inside);
    expect(game.run.captured).toBe(1);
    expect(game.useGame.getState().activeSites).not.toContain(id);
    expect(world.captureFx.some(fx => fx.active)).toBe(true);
    for (let i = 0; i < 20; i++) sim.step(1 / 120, inside);
    expect(game.run.captured).toBe(1);
  });
  it("ends exactly at the bell before granting another capture or kill", () => {
    game.run.t = game.effectiveRunSeconds() - 0.001;
    world.enemies[0].alive = true;
    world.enemies[0].hp = 0;
    expect(sim.step(1 / 120, q)).toBe(false);
    expect(game.useGame.getState().mode).toBe("timeup");
    expect(game.run.t).toBe(game.effectiveRunSeconds());
    expect(game.run.kills).toBe(0);
  });
  it("resolves lethal contact before lifesteal or nearby XP can rescue the player", () => {
    game.run.hp = 1;
    game.run.upgrades = { lifesteal: 3, halo: 4 };
    const e = world.enemies[0];
    Object.assign(e, { alive: true, hp: 1000, maxHp: 1000, dmg: 100, radius: 0.055, speed: 0, biteAt: 0, lungeAt: Infinity });
    e.dir.copy(world.pLocal);
    expect(sim.step(1 / 120, q)).toBe(false);
    expect(game.useGame.getState().mode).toBe("dead");
    expect(game.run.hp).toBe(0);
  });
  it("offers a level-up when enough XP is collected", () => {
    game.run.xp = game.run.xpNext;
    sim.step(1 / 120, q);
    expect(game.useGame.getState().mode).toBe("levelup");
    expect(game.useGame.getState().choices.length).toBeGreaterThan(0);
    const t = game.run.t;
    expect(sim.step(1 / 120, q)).toBe(false);
    expect(game.run.t).toBe(t);
  });
  it("pierces distinct enemies instead of spending both hits on one overlapping enemy", () => {
    world.fireAt = Infinity;
    const first = world.enemies[0];
    Object.assign(first, { alive: true, hp: 100, maxHp: 100, radius: 0.055, speed: 0, lungeAt: Infinity });
    first.dir.set(0, 0, 1);
    const shot = world.shurikens[0];
    Object.assign(shot, { alive: true, ttl: 1, dmg: 10, pierce: 2, kind: "shuriken" });
    shot.pos.copy(first.dir);
    shot.axis.copy(first.dir);
    sim.step(1 / 120, q);
    expect(first.hp).toBe(90);
    sim.step(1 / 120, q);
    expect(first.hp).toBe(90);
    expect(shot.alive).toBe(true);
    first.dir.set(0, -1, 0);
    const second = world.enemies[1];
    Object.assign(second, { alive: true, hp: 100, maxHp: 100, radius: 0.055, speed: 0, lungeAt: Infinity });
    second.dir.copy(shot.pos);
    sim.step(1 / 120, q);
    expect(second.hp).toBe(90);
    expect(shot.alive).toBe(false);
  });
  it("preserves the Ninja's starting damage after deduplicating piercing hits", () => {
    // Previously both pierce hits landed on the first enemy: 20 damage per
    // throw. Preventing repeat hits must not halve the starter weapon's power.
    const e = world.enemies[0];
    Object.assign(e, { alive: true, hp: 22, maxHp: 22, radius: 0.055, speed: 0,
      dmg: 0, xp: 2, gemSplit: 1, lungeAt: Infinity });
    e.dir.set(0, Math.cos(0.6 / scale.R), -Math.sin(0.6 / scale.R));
    game.run.rng = () => 0.5;
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      // Two throws, including travel time, must kill an ordinary starting mob.
      for (let i = 0; i < 100; i++) sim.step(1 / 120, q);
      expect(game.run.kills).toBe(1);
      expect(e.alive).toBe(false);
    } finally {
      random.mockRestore();
    }
  });
  it("keeps the finale telegraph pending until a boss slot frees, then requires its defeat", () => {
    world.finalWanted = true;
    for (const e of world.enemies.slice(52)) {
      Object.assign(e, { alive: true, type: "boss", hp: 1000, maxHp: 1000, speed: 0, lungeAt: Infinity });
      e.dir.set(0, -1, 0);
    }
    const pending = world.bossPending[0];
    Object.assign(pending, { active: true, finale: true, at: 0 });
    pending.dir.copy(new Vector3(0, -1, 0));
    sim.step(1 / 120, q);
    expect(pending.active).toBe(true);
    expect(world.finalSpawned).toBe(false);
    world.enemies[52].alive = false;
    sim.step(1 / 120, q);
    expect(world.finalSpawned).toBe(true);
    expect(game.run.finalBossAlive).toBe(true);
    expect(game.useGame.getState().mode).toBe("play");
    for (let i = 0; i < scale.SITE_GOAL; i++) world.captured.add(`site-${i}`);
    game.run.captured = world.captured.size;
    world.enemies[world.finalIdx].hp = 0;
    sim.step(1 / 120, q);
    expect(game.useGame.getState().mode).toBe("won");
    expect(game.useGame.getState().pending?.stats.win).toBe(true);
  });
});
