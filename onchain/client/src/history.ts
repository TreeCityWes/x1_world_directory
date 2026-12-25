/** Build a tape from confirmed program instructions. Fail closed on incomplete history. */
import { Buffer } from "buffer";
import { PublicKey, type Connection, type VersionedTransactionResponse } from "@solana/web3.js";
import { SLACK, type Entry, type Protocol } from "./chain.ts";
import { PHASE, type Sim } from "./sim.ts";

type Step = {
  choice: number;
  cards: number[];
  seed: [number, number];
  fresh: [number, number];
  inputs: Uint8Array;
  late: boolean;
};
type Ix = { op: number; data: Uint8Array; logs: Uint8Array[]; slot: number };
export type Tape = { champion: string; shadow: Uint8Array; steps: Step[]; txs: number };
const pair = (b: Uint8Array): [number, number] => {
  const v = new DataView(b.buffer, b.byteOffset, 8);
  return [v.getInt32(0, true), v.getInt32(4, true)];
};
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("This recording is incomplete or malformed. Playback stopped.");
}

function instructions(t: VersionedTransactionResponse, program: PublicKey, run: PublicKey) {
  const m = t.transaction.message;
  const keys = m.getAccountKeys({ accountKeysFromLookups: t.meta?.loadedAddresses });
  const records: Uint8Array[][] = [];
  const stack: string[] = [];
  for (const line of t.meta?.logMessages ?? []) {
    const invoke = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (invoke) stack.push(invoke[1]);
    else if (/^Program \w+ (success|failed:)/.test(line)) stack.pop();
    else if (stack.length === 1 && stack[0] === program.toBase58() && line.startsWith("Program data: ")) {
      records.push(
        line
          .slice(14)
          .split(" ")
          .map((b) => new Uint8Array(Buffer.from(b, "base64"))),
      );
    }
  }
  const out: Ix[] = [];
  for (const x of m.compiledInstructions) {
    if (!keys.get(x.programIdIndex)?.equals(program)) continue;
    const op = x.data[0],
      data = x.data.slice(1);
    const logs = op === 1 || (op === 2 && data[0] < 3) ? (records.shift() ?? []) : [];
    if (keys.get(x.accountKeyIndexes[1])?.equals(run)) out.push({ op, data, logs, slot: t.slot });
  }
  return out;
}

export async function recall(
  c: Connection,
  p: Protocol,
  e: Entry,
  say: (n: number) => void = () => {},
  signal?: AbortSignal,
): Promise<Tape> {
  const run = p.run(new PublicKey(e.player)),
    parts: Ix[] = [];
  let before: string | undefined,
    inside = false,
    txs = 0;
  for (;;) {
    signal?.throwIfAborted();
    const sigs = await c.getSignaturesForAddress(run, { limit: 200, before }, "confirmed");
    if (!sigs.length) break;
    const cursor = sigs[sigs.length - 1].signature;
    if (cursor === before) throw Error("The history server stopped advancing. Try again.");
    before = cursor;
    const want = sigs.filter((s) => !s.err && s.slot <= e.slot);
    for (let i = 0; i < want.length; i += 8) {
      signal?.throwIfAborted();
      const batch = want.slice(i, i + 8);
      const got = await Promise.allSettled(
        batch.map((s) =>
          c.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }),
        ),
      );
      for (let j = 0; j < got.length; j++) {
        signal?.throwIfAborted();
        const item = got[j];
        let t = item.status === "fulfilled" ? item.value : null;
        for (let retry = 1; !t && retry <= 3; retry++) {
          signal?.throwIfAborted();
          await new Promise((resolve) => setTimeout(resolve, 300 * retry));
          t = await c
            .getTransaction(batch[j].signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
            .catch(() => null);
        }
        if (!t) throw Error("X1 history is incomplete. Replay could not be checked. Try again later.");
        const mine = instructions(t, p.id, run);
        if (!mine.length) continue;
        if (!inside && (t.slot !== e.slot || !mine.some((x) => x.op === 4))) continue;
        txs++;
        for (const x of mine.reverse()) {
          if (!inside && x.op !== 4) continue;
          inside = true;
          parts.push(x);
          if (x.op === 1) return read(parts.reverse(), txs);
        }
      }
      say(txs);
    }
  }
  throw Error("The available history does not include the whole run.");
}

export function read(ixs: Ix[], txs: number): Tape {
  const start = ixs[0];
  check(start?.op === 1 && start.logs[0]?.length === 16 && start.logs[1]?.length === 32 && ixs.at(-1)?.op === 4);
  const tape: Tape = { champion: new PublicKey(start.logs[1]).toBase58(), shadow: start.logs[0], steps: [], txs };
  let tick = 0,
    began = 0,
    target = start.slot + 2,
    inputs: number[] = [];
  for (const x of ixs.slice(1, -1)) {
    const last = tape.steps.at(-1);
    check(!last?.late && last?.choice !== 3);
    const data = x.data,
      view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (x.op === 2) {
      check(data.length === 12 && data[0] <= 3 && Number(view.getBigUint64(1, true)) === target);
      if (last) last.inputs = Uint8Array.from(inputs);
      inputs = [];
      began = x.slot;
      const bank = data[0] === 3;
      check(bank || (x.logs[0]?.length === 8 && x.logs[1]?.length === 8));
      tape.steps.push({
        choice: data[0],
        cards: Array.from(data.slice(9)),
        seed: bank ? [0, 0] : pair(x.logs[0]),
        fresh: bank ? [0, 0] : pair(x.logs[1]),
        inputs: new Uint8Array(),
        late: false,
      });
    } else {
      check(last && x.op === 3 && data.length >= 6 && !(data.length % 2) && view.getUint32(0, true) === tick);
      if (x.slot - began > Math.floor(inputs.length / 11) + SLACK) {
        last.late = true;
        continue;
      }
      for (let j = 4; j < data.length; j += 2) {
        const count = data[j];
        check(count && inputs.length + count <= 1350);
        tick += count;
        for (let n = 0; n < count; n++) inputs.push(data[j + 1]);
      }
      target = x.slot + 2;
    }
  }
  const end = tape.steps.at(-1);
  check(end);
  end.inputs = Uint8Array.from(inputs);
  return tape;
}

export function verify(g: Sim, t: Tape, entry?: Entry) {
  function check(ok: unknown): asserts ok {
    if (!ok) throw Error("Replay does not match the game rules or published result. Playback stopped.");
  }
  g.init(t.shadow);
  for (const s of t.steps) {
    check(g.phase === PHASE.DRAFT);
    if (s.choice === 3) {
      check(g.bank() && s === t.steps.at(-1));
      break;
    }
    g.deal(...s.seed);
    check(g.cards.join() === s.cards.join() && g.pick(s.choice, ...s.fresh));
    for (const i of s.inputs) {
      check(Number(g.phase) === PHASE.FIGHT);
      g.step(i);
    }
    if (s.late) {
      check(Number(g.phase) === PHASE.FIGHT);
      g.late();
    }
  }
  check(g.phase === PHASE.DEAD || g.phase === PHASE.BANKED);
  if (entry)
    check(
      g.score === entry.score &&
        g.kills === entry.kills &&
        g.wave === entry.wave &&
        g.bestCombo === entry.bestCombo &&
        g.hearts === entry.hearts &&
        g.ups.join() === entry.build.join(),
    );
  return { score: g.score, kills: g.kills, wave: g.wave };
}
