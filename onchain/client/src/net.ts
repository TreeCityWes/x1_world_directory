/**
 * One run, played two ways. `Practice` keeps everything on this machine.
 * `Live` streams every move to X1 and never tells the program a score.
 */
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { Protocol, computeLimit, hashAt, RUN_SIZE, SLACK, SLOT_HASHES, type Board, type Entry } from "./chain.ts";
import { TESTNET } from "./testnet.ts";
import type { Tape } from "./history.ts";
import { PHASE, type Sim } from "./sim.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type Stats = {
  sent: number;
  proven: number;
  ms: number;
  slot: number;
  spent: number;
  state: "ok" | "slow" | "lost";
  note: string;
};
export interface Run {
  readonly live: boolean;
  readonly stats: Stats;
  /** Put three cards in the sim. */ deal(): Promise<void>;
  pick(i: number): Promise<void>;
  push(input: number, slots: number): void;
  /** Resolves once everything played so far is settled. */ settle(): Promise<void>;
  bank(): Promise<void>;
  finish(report?: (text: string) => void): Promise<void>;
}
const fresh = (): Stats => ({ sent: 0, proven: 0, ms: 0, slot: 0, spent: 0, state: "ok", note: "" });
const r32 = () => crypto.getRandomValues(new Int32Array(2));

export class Practice implements Run {
  quit = false;
  readonly live = false;
  readonly stats = fresh();
  private readonly g: Sim;
  constructor(g: Sim, champion?: Uint8Array) {
    this.g = g;
    g.init(champion ?? Uint8Array.of(1, 1, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0));
  }
  async deal() {
    const [a, b] = r32();
    this.g.deal(a, b);
  }
  async pick(i: number) {
    const [a, b] = r32();
    this.g.pick(i, a, b);
  }
  push() {}
  async settle() {}
  async bank() {
    this.g.bank();
  }
  async finish() {}
}

/** Someone else's run, rebuilt from X1's history. */
export class Replay implements Run {
  readonly live = false;
  readonly stats = fresh();
  quit = false;
  private at = -1;
  private i = 0;
  readonly entry: Entry;
  readonly tape: Tape;
  private readonly g: Sim;
  constructor(g: Sim, entry: Entry, tape: Tape) {
    this.g = g;
    this.entry = entry;
    this.tape = tape;
    g.init(tape.shadow);
  }
  get choice() {
    return this.tape.steps[this.at].choice;
  }
  async deal() {
    this.i = 0;
    const s = this.tape.steps[++this.at];
    if (!s) throw Error("This recording stops before the run does");
    if (s.choice < 3) this.g.deal(...s.seed);
  }
  async pick(i: number) {
    this.g.pick(i, ...this.tape.steps[this.at].fresh);
  }
  /** The next recorded move, or null when the tape runs out. */
  next(): number | null {
    const s = this.tape.steps[this.at];
    if (this.i < s.inputs.length) return s.inputs[this.i++];
    if (s.late) {
      this.g.late();
      this.stats.note = "Their next moves reached X1 too late, so the run ended there. ";
    }
    return null;
  }
  push() {}
  async settle() {}
  async bank() {
    this.g.bank();
  }
  async finish() {}
}

export type Wallet = { publicKey: PublicKey; sign(tx: Transaction): Promise<Transaction>; local: boolean };
export type Net = { name: string; rpc: string; program: string | null; faucet: boolean };

export class Chain {
  readonly c: Connection;
  readonly p: Protocol;
  readonly net: Net;
  constructor(net: Net) {
    if (!net.program) throw Error("Not deployed");
    this.net = net;
    this.c = new Connection(net.rpc, {
      commitment: "confirmed",
      disableRetryOnRateLimit: true,
      fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(5500) }),
    });
    this.p = new Protocol(new PublicKey(net.program));
  }
  async board(): Promise<Board | null> {
    const [genesis, [program, a]] = await Promise.all([
      this.net.name === "testnet" ? this.c.getGenesisHash() : null,
      this.c.getMultipleAccountsInfo([this.p.id, this.p.board]),
    ]);
    if (genesis !== null && genesis !== TESTNET.genesis) throw Error("Unexpected testnet network");
    if (!program?.executable) return null;
    if (!a) return null;
    if (!a.owner.equals(this.p.id)) throw Error("Unexpected scoreboard owner");
    return Protocol.readBoard(a.data);
  }
  async pending(player: PublicKey) {
    const a = await this.c.getAccountInfo(this.p.run(player));
    if (!a || (a.owner.equals(SystemProgram.programId) && a.data.length === 0)) return null;
    if (!a.owner.equals(this.p.id)) throw Error("Unexpected run owner");
    const run = Protocol.readRun(a.data);
    if (!run.player.equals(player)) throw Error("Wrong player");
    return run;
  }
  async send(
    ixs: TransactionInstruction[],
    sign: Wallet["sign"] | ((t: Transaction) => Transaction),
    payer: PublicKey,
    wait = 10000,
  ) {
    const { blockhash } = await this.c.getLatestBlockhash();
    const tx = new Transaction({ feePayer: payer, recentBlockhash: blockhash }).add(...ixs);
    const raw = (await sign(tx)).serialize();
    const t0 = performance.now();
    let last = t0;
    const submit = () => this.c.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 });
    const sig = await submit();
    while (performance.now() - t0 < wait) {
      await sleep(120);
      const status = (await this.c.getSignatureStatuses([sig])).value[0];
      if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
        return { err: status.err, slot: status.slot, ms: performance.now() - t0, sig };
      }
      if (performance.now() - last > 1200) {
        last = performance.now();
        await submit().catch(() => null);
      }
    }
    return null;
  }
}

const FUEL = LAMPORTS_PER_SOL;
const CHUNK = 40,
  MAX_CHUNK = 150;
// Allow a full 1,350 tick wave at peak crowd size plus bank, finish and retry headroom.
const WAVE_BUDGET = 0.3 * FUEL;
export class HandChanged extends Error {}
type Pending = NonNullable<Awaited<ReturnType<Chain["pending"]>>>;

export class Live implements Run {
  readonly live = true;
  readonly stats = fresh();
  readonly run: PublicKey;
  champion = "";
  private queue: { i: number; load: number }[] = [];
  private base = 0;
  private target = 0;
  private waveSlot = 0;
  private pumping: Promise<void> | null = null;
  private flush = false;
  private terminal = false;
  private fuel = 0;
  private generation = 0;
  private available = 0;
  private constructor(
    private readonly ch: Chain,
    private readonly w: Wallet,
    private readonly g: Sim,
    private readonly key: Keypair,
  ) {
    this.run = ch.p.run(w.publicKey);
  }
  get needsFuel() {
    return this.available < WAVE_BUDGET;
  }
  get balance() {
    return (this.available / FUEL).toFixed(3);
  }

  /** No browser secret is required to finish a previous run or reclaim funds. */
  static async recover(ch: Chain, w: Wallet, prior: Pending) {
    const me = w.publicKey,
      session = prior.funded ? prior.session : undefined;
    const phase = prior.game[41],
      bank = phase === PHASE.DRAFT && prior.game[40] > 0;
    const finish = bank || phase === PHASE.BANKED || phase === PHASE.DEAD;
    const ixs = [computeLimit(60000)];
    if (bank) ixs.push(ch.p.pick(me, me, 3, prior.targetSlot));
    ixs.push(finish ? ch.p.finish(me, me, session) : ch.p.abandon(me, session));
    const receipt = await ch.send(ixs, w.sign, me);
    if (!receipt || receipt.err || (await ch.pending(me)) || (session && (await ch.c.getBalance(session)))) {
      throw Error("Recovery unconfirmed. Reconnect to check the run before playing again.");
    }
    return finish;
  }

  static async start(ch: Chain, w: Wallet, g: Sim, say: (s: string) => void) {
    const c = ch.c,
      me = w.publicKey;
    if (await ch.pending(me)) throw Error("Recover the previous run first.");
    if (ch.net.faucet && w.local && (await c.getBalance(me)) < 2 * FUEL) {
      say("Filling your test wallet");
      const sig = await c.requestAirdrop(me, 5 * FUEL);
      for (let i = 0; i < 50 && (await c.getBalance(me)) < 2 * FUEL; i++) {
        if ((await c.getSignatureStatuses([sig])).value[0]?.err) throw Error("Local faucet failed");
        await sleep(180);
      }
    }
    say(w.local ? "Opening your local run" : "Approve the run in your wallet");
    const key = Keypair.generate(),
      r = new Live(ch, w, g, key);
    // A nonce account may pay transaction fees. Its withdrawal authority is the
    // run PDA, so closing the tab cannot strand its remaining balance.
    const fund = SystemProgram.createNonceAccount({
      fromPubkey: me,
      noncePubkey: key.publicKey,
      authorizedPubkey: r.run,
      lamports: FUEL,
    });
    const receipt = await ch.send(
      [computeLimit(100000), ...fund.instructions, ch.p.start(me, key.publicKey)],
      async (tx) => {
        if (!w.local) {
          const [balance, rent, fee] = await Promise.all([
            c.getBalance(me),
            c.getMinimumBalanceForRentExemption(RUN_SIZE),
            c.getFeeForMessage(tx.compileMessage()),
          ]);
          if (fee.value === null) throw Error("Could not confirm the opening fee. Try again.");
          const needed = FUEL + rent + fee.value;
          if (balance < needed)
            throw Error(`This run needs at least ${Math.ceil(needed / 1e6) / 1000} test XNT. Practice is free.`);
        }
        tx.partialSign(key);
        return w.sign(tx);
      },
      me,
      30000,
    );
    if (!receipt || receipt.err) throw Error("Start unconfirmed. Reconnect to check for a pending run.");
    const opened = await r.account();
    if (!opened.funded) throw Error("Unexpected session type");
    r.champion = opened.champion.toBase58();
    r.fuel = FUEL;
    r.stats.slot = receipt.slot;
    g.restore(opened.game);
    return r;
  }

  private async account() {
    const r = await this.ch.pending(this.w.publicKey);
    if (!r || !r.session.equals(this.key.publicKey)) throw Error("Run closed or replaced");
    return r;
  }
  private send(ixs: TransactionInstruction[], cu: number, wait?: number) {
    return this.ch.send(
      [computeLimit(cu), ...ixs],
      (t) => {
        t.sign(this.key);
        return t;
      },
      this.key.publicKey,
      wait,
    );
  }
  private async hand() {
    let full = false;
    const deadline = performance.now() + 20000;
    while (performance.now() < deadline) {
      const a = await this.ch.c.getAccountInfo(
        SLOT_HASHES,
        full ? {} : { dataSlice: { offset: 0, length: 1608 } },
      );
      const hash = a && hashAt(a.data, this.target);
      if (hash === "gone") {
        if (full) return this.run.toBytes();
        full = true;
        continue;
      }
      if (hash) return hash;
      await sleep(150);
    }
    throw Error("No new blocks. Reconnect to recover your run.");
  }
  async deal() {
    this.generation++;
    const [a, b, rent] = await Promise.all([
      this.account(),
      this.ch.c.getBalance(this.key.publicKey),
      this.ch.c.getMinimumBalanceForRentExemption(80),
    ]);
    this.available = Math.max(0, b - rent);
    if (this.needsFuel && a.game[40] === 0)
      throw Error("Insufficient funds to start a wave. Use Recover run to close this session.");
    this.target = a.targetSlot;
    this.g.dealFromHash(await this.hand(), this.run.toBytes());
  }
  async stale() {
    const current = this.generation;
    if ((await this.ch.c.getSlot()) < this.target + 480) return false;
    const hash = await this.hand();
    if (current !== this.generation) return false;
    const before = this.g.cards.join();
    this.g.dealFromHash(hash, this.run.toBytes());
    return this.g.cards.join() !== before;
  }
  async pick(i: number) {
    this.generation++;
    if (this.needsFuel) throw Error("Bank this run to protect the closing balance.");
    if (await this.stale()) throw new HandChanged();
    const ix = this.ch.p.pick(this.w.publicKey, this.key.publicKey, i, this.target, this.g.cards);
    const v = await this.send([ix], 30000);
    const a = await this.account();
    if (a.game[41] !== PHASE.FIGHT) {
      if (JSON.stringify(v?.err).includes('"Custom":6')) throw new HandChanged();
      throw Error("Card unconfirmed. Reconnect to check your run.");
    }
    this.stats.slot = a.waveSlot;
    this.waveSlot = a.waveSlot;
    this.g.restore(a.game);
    this.base = this.g.tick;
    this.queue = [];
    this.terminal = false;
  }
  push(i: number, load: number) {
    if (this.terminal || this.stats.state === "lost") return;
    this.queue.push({ i, load });
    this.stats.sent++;
    if (this.queue.length >= CHUNK) this.kick();
  }
  private ready() {
    return !this.terminal && this.stats.state !== "lost" && this.queue.length >= (this.flush ? 1 : CHUNK);
  }
  private kick() {
    if (this.pumping || !this.ready()) return;
    this.pumping = this.pump()
      .catch(() => {
        this.stats.state = "lost";
      })
      .finally(() => {
        this.pumping = null;
        if (this.ready()) this.kick();
      });
  }
  private reconcile(a: Pending) {
    if (a.waveSlot !== this.waveSlot) throw Error("Wave changed");
    const tick = new DataView(a.game.buffer, a.game.byteOffset).getUint32(12, true);
    if (tick < this.base || tick > this.base + this.queue.length) throw Error("Unexpected acknowledged tick");
    this.queue.splice(0, tick - this.base);
    this.stats.proven = this.base = tick;
    if (a.game[41] !== PHASE.FIGHT) {
      this.terminal = true;
      this.queue = [];
      if (a.game[58] === 6)
        this.stats.note = "Your moves reached X1 too late. The run ended at the last confirmed move.";
      else if (a.game.some((v, i) => v !== this.g.bytes[i]))
        this.stats.note = "The result was updated from the confirmed run.";
      this.g.restore(a.game);
    }
  }
  private async pump() {
    let misses = 0;
    while (this.ready()) {
      const part = this.queue.slice(0, MAX_CHUNK),
        boost = Math.min(3, 1.5 + misses * 0.5);
      let cu = 1500,
        n = 0;
      for (const q of part) {
        cu += 512 + 115 * q.load;
        n++;
        if (cu * boost > 1_300_000) break;
      }
      part.length = n;
      const prior = this.base;
      const v = await this.send(
        [
          this.ch.p.advance(
            this.w.publicKey,
            this.key.publicKey,
            prior,
            part.map((q) => q.i),
          ),
        ],
        Math.min(1_400_000, Math.ceil(cu * boost) + 3000),
        4000,
      ).catch(() => null);
      // A successful transaction may be a timeout with zero accepted inputs.
      const a = await this.account().catch(() => null);
      if (a) this.reconcile(a);
      if (this.base > prior || this.terminal) {
        if (v) {
          this.stats.slot = v.slot;
          this.stats.ms = v.ms;
        }
        misses = 0;
        this.stats.state = "ok";
      } else {
        if (++misses >= 4) {
          this.stats.state = "lost";
          return;
        }
        this.stats.state = "slow";
        await sleep(200 * misses);
      }
    }
  }
  async resume(retry = false) {
    if (this.pumping) await this.pumping;
    if (retry) this.stats.state = "ok";
    const a = await this.account();
    this.reconcile(a);
    if (this.terminal) return;
    const elapsed = (await this.ch.c.getSlot()) - a.waveSlot;
    const ticks = new DataView(a.game.buffer, a.game.byteOffset).getUint16(28, true);
    if (elapsed > SLACK + Math.floor(ticks / 11)) {
      // Have the program adjudicate elapsed time, including when paused at tick zero.
      await this.send([this.ch.p.advance(this.w.publicKey, this.key.publicKey, this.base, [0])], 30000);
      this.reconcile(await this.account());
      if (!this.terminal) throw Error("Waiting for the deadline verdict");
    } else this.kick();
  }
  async settle() {
    this.flush = true;
    try {
      this.kick();
      while (this.pumping) await this.pumping;
      if (!this.terminal || this.stats.state === "lost") throw Error("X1 has not confirmed this wave");
    } finally {
      this.flush = false;
    }
  }
  async bank() {
    this.generation++;
    const ix = this.ch.p.pick(this.w.publicKey, this.key.publicKey, 3, this.target);
    await this.send([ix], 30000);
    const a = await this.account();
    if (a.game[41] !== PHASE.BANKED) throw Error("Banking unconfirmed. Reconnect to check the run.");
    this.g.restore(a.game);
  }
  async finish(report?: (text: string) => void) {
    const me = this.w.publicKey,
      session = this.key.publicKey;
    const prior = await this.ch.c.getBalance(session);
    report?.(
      `Closing the session with ${(prior / FUEL).toFixed(5)} XNT before the final fee. Waiting for the refund and run rent.`,
    );
    const receipt = await this.send([this.ch.p.finish(me, session, session)], 60000);
    if (!receipt || receipt.err || (await this.ch.pending(me)) || (await this.ch.c.getBalance(session))) {
      throw Error("Score or refund unconfirmed. Use Recover run to check the remaining balance.");
    }
    const tx = await this.ch.c
      .getTransaction(receipt.sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
      .catch(() => null);
    this.stats.spent = tx?.meta ? (this.fuel - prior + tx.meta.fee) / FUEL : Number.NaN;
  }
}

type Injected = {
  publicKey?: { toBytes?(): Uint8Array; toString(): string } | null;
  connect(): Promise<{ publicKey?: PublicKey } | void>;
  signTransaction(t: Transaction): Promise<Transaction>;
};
/** A wallet extension if there is one; on a local chain, a throwaway key. */
export async function connect(net: Net): Promise<Wallet> {
  if (!net.program) throw Error("Network unavailable");
  if (net.faucet && net.name === "local" && new URL(net.rpc).hostname === "127.0.0.1") {
    const k = "omb.burner",
      s = localStorage.getItem(k),
      key = s ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.generate();
    localStorage.setItem(k, JSON.stringify([...key.secretKey]));
    return {
      publicKey: key.publicKey,
      local: true,
      sign: async (t) => {
        t.partialSign(key);
        return t;
      },
    };
  }
  const w = window as unknown as Record<string, Injected & { solana?: Injected }>;
  const p = [w.x1Wallet, w.x1wallet, w.X1Wallet, w.x1, w.backpack, w.solana]
    .flatMap((provider) => [provider?.solana, provider])
    .find((provider) => typeof provider?.connect === "function" && typeof provider.signTransaction === "function");
  if (!p) throw Error("No wallet found. Connect X1 Wallet or Backpack on X1 testnet, then reload.");
  const connected = await p.connect();
  const key = connected?.publicKey ?? p.publicKey;
  if (!key) throw Error("Wallet did not return an account.");
  const publicKey = new PublicKey(key.toString());
  return {
    publicKey,
    local: false,
    sign: (t) => {
      if (p.publicKey && p.publicKey.toString() !== publicKey.toBase58())
        throw Error("Wallet account changed. Reconnect to continue.");
      return p.signTransaction(t);
    },
  };
}
