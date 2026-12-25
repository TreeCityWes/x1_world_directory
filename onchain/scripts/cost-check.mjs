/** Illustrative budget model only, excluding retries, network changes and refundable rent. */
import fs from "node:fs";
import { Sim, PHASE, botInput } from "../client/src/sim.ts";
import { SESSION_BUDGET, WAVE_BUDGET, xnt } from "../client/src/fees.ts";
const g = await Sim.load(fs.readFileSync(new URL("../client/public/omb.wasm", import.meta.url))),
  fee = (cu) => (cu * Number(process.env.CU_FEE ?? 10) + Number(process.env.TX_FEE ?? 1500)) / 1e9,
  CHUNK = 40,
  RUNS = 400,
  rows = {};
for (let n = 0; n < RUNS; n++) {
  let cost = 0,
    cu = 0,
    k = 0;
  const flush = () => {
    if (k) cost += fee(Math.min(1_400_000, Math.ceil((1500 + cu) * 1.5) + 3000));
    cu = k = 0;
  };
  g.init(Uint8Array.of(1, 1, 0, 1, 1, 0, 1, 0, 1));
  const skill = 1 + (n % 4) * 0.4;
  while (g.phase !== PHASE.DEAD && g.wave < Number(process.env.WAVES ?? 50)
    && SESSION_BUDGET - Number(process.env.NONCE_RENT ?? 1056640) - Math.round(cost * 1e9) >= WAVE_BUDGET) {
    g.deal(n * 7919 + g.wave, n);
    g.pick((n + g.wave) % 3, g.wave, n * 31);
    cost += fee(30000);
    while (g.phase === PHASE.FIGHT) {
      const hi = g.hi;
      g.step(botInput(g, skill));
      cu += 512 + 115 * Math.max(hi, g.hi);
      if (++k >= CHUNK) flush();
    }
    flush();
    if (g.phase === PHASE.DRAFT)
      (rows[g.wave] ??= []).push({ cost: cost + fee(100000) + 0.000003 + fee(30000) + fee(60000), s: g.tick / 30 });
  }
}
console.log(`Modeled XNT fees for a ${xnt(SESSION_BUDGET)} XNT session, ${xnt(WAVE_BUDGET)} required before each wave. Excludes retries and rent.`);
const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1];
for (const [w, r] of Object.entries(rows)) {
  const c = mid(r.map((x) => x.cost));
  console.log(
    `bank after wave ${w}`.padEnd(20),
    `${c.toFixed(3)} XNT`,
    `${Math.round(mid(r.map((x) => x.s)))} s of fighting`,
    `(${r.length} runs)`,
  );
}
