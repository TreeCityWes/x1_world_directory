/** Instruction builders and account readers for the ONE MORE BLOCK program. */
import { Buffer } from "buffer";
import {
  ComputeBudgetProgram,
  SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { GAME_SIZE, UPS } from "./sim.ts";

/** Slots of grace before the program calls a run dead: `SLACK` in program/src/lib.rs. */
export const SLACK = 80;
export const SLOT_HASHES = new PublicKey("SysvarS1otHashes111111111111111111111111111");
export const RUN_HEADER = 128;
export const RUN_SIZE = RUN_HEADER + GAME_SIZE;
const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });

export type Entry = {
  player: string;
  score: number;
  kills: number;
  shadowKills: number;
  bestCombo: number;
  wave: number;
  hearts: number;
  build: Uint8Array;
  slot: number;
};
export type Board = { runs: number; kills: number; ticks: number; top: Entry[] };

export class Protocol {
  readonly board: PublicKey;
  readonly id: PublicKey;
  constructor(id: PublicKey) {
    this.id = id;
    this.board = PublicKey.findProgramAddressSync([Buffer.from("board")], id)[0];
  }
  run(player: PublicKey) {
    return PublicKey.findProgramAddressSync([Buffer.from("run"), player.toBuffer()], this.id)[0];
  }
  private ix(op: number, keys: TransactionInstruction["keys"], data: Uint8Array = new Uint8Array()) {
    return new TransactionInstruction({ programId: this.id, keys, data: Buffer.from([op, ...data]) });
  }
  initBoard(payer: PublicKey) {
    return this.ix(0, [w(payer, true), w(this.board), r(SystemProgram.programId)]);
  }
  start(player: PublicKey, session: PublicKey) {
    return this.ix(1, [
      w(player, true),
      w(this.run(player)),
      r(this.board),
      r(session),
      r(SystemProgram.programId),
    ]);
  }
  /** choice 0..=2 takes a card; 3 banks. */
  pick(player: PublicKey, session: PublicKey, choice: number, target: number, cards: number[] = [0, 0, 0]) {
    const data = new Uint8Array(12);
    data[0] = choice;
    new DataView(data.buffer).setBigUint64(1, BigInt(target), true);
    data.set(cards, 9);
    return this.ix(2, [r(session, true), w(this.run(player)), r(SLOT_HASHES)], data);
  }
  advance(player: PublicKey, session: PublicKey, firstTick: number, inputs: number[]) {
    return this.ix(3, [r(session, true), w(this.run(player))], packInputs(firstTick, inputs));
  }
  private refund(session?: PublicKey) {
    return session
      ? [w(session), r(SYSVAR_RECENT_BLOCKHASHES_PUBKEY), r(SYSVAR_RENT_PUBKEY), r(SystemProgram.programId)]
      : [];
  }
  finish(player: PublicKey, signer: PublicKey, funded?: PublicKey) {
    return this.ix(4, [r(signer, true), w(this.run(player)), w(player), w(this.board), ...this.refund(funded)]);
  }
  abandon(player: PublicKey, funded?: PublicKey) {
    return this.ix(5, [w(player, true), w(this.run(player)), ...this.refund(funded)]);
  }

  static readRun(d: Uint8Array) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (d.length !== RUN_SIZE || Buffer.from(d.subarray(0, 8)).toString() !== "OMBRUN01")
      throw Error("Unrecognized run account");
    const funded = v.getBigUint64(120, true);
    if (funded > 1n) throw Error("Unsupported session funding type");
    return {
      funded: funded === 1n,
      player: new PublicKey(d.subarray(8, 40)),
      session: new PublicKey(d.subarray(40, 72)),
      targetSlot: Number(v.getBigUint64(72, true)),
      waveSlot: Number(v.getBigUint64(80, true)),
      champion: new PublicKey(d.subarray(88, 120)),
      game: d.subarray(RUN_HEADER, RUN_SIZE),
    };
  }
  static readBoard(d: Uint8Array): Board {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength),
      top: Entry[] = [];
    if (d.length !== 832 || Buffer.from(d.subarray(0, 8)).toString() !== "OMBBRD01")
      throw Error("Unrecognized scoreboard");
    for (let o = 32; o + 80 <= d.length; o += 80) {
      if (!v.getUint32(o + 32, true)) break;
      top.push({
        player: new PublicKey(d.subarray(o, o + 32)).toBase58(),
        score: v.getUint32(o + 32, true),
        kills: v.getUint32(o + 36, true),
        shadowKills: v.getUint32(o + 40, true),
        bestCombo: v.getUint16(o + 44, true),
        wave: d[o + 46],
        hearts: d[o + 47],
        build: d.slice(o + 48, o + 48 + UPS),
        slot: Number(v.getBigUint64(o + 64, true)),
      });
    }
    return {
      runs: Number(v.getBigUint64(8, true)),
      kills: Number(v.getBigUint64(16, true)),
      ticks: Number(v.getBigUint64(24, true)),
      top,
    };
  }
}
export const computeLimit = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

/** Run-length encode one byte per tick behind the first tick's index. */
export function packInputs(firstTick: number, inputs: number[]): Uint8Array {
  const out = [firstTick & 255, (firstTick >> 8) & 255, (firstTick >> 16) & 255, (firstTick >>> 24) & 255];
  for (let i = 0; i < inputs.length; ) {
    let n = 1;
    while (n < 255 && inputs[i + n] === inputs[i]) n++;
    out.push(n, inputs[i]);
    i += n;
  }
  return Uint8Array.from(out);
}
/** The first block hash at or after `target`: null if not produced yet, "gone" if the data no longer reaches back that far. */
export function hashAt(d: Uint8Array, target: number): Uint8Array | null | "gone" {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength),
    n = Math.min(Number(v.getBigUint64(0, true)), Math.floor((d.length - 8) / 40));
  const slot = (i: number) => Number(v.getBigUint64(8 + i * 40, true));
  if (!n || slot(0) < target) return null;
  if (slot(n - 1) > target) return "gone";
  let hit = 0;
  while (hit + 1 < n && slot(hit + 1) >= target) hit++;
  return d.slice(16 + hit * 40, 48 + hit * 40);
}
