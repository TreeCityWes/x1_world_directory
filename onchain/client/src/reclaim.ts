import { Chain, currency, Live, type Wallet } from "./net.ts";
import { xnt } from "./fees.ts";
import { PHASE } from "./sim.ts";

export async function reclaim(ch: Chain, wallet: Wallet, prior: NonNullable<Awaited<ReturnType<Chain["pending"]>>>,
  confirm: (summary: string, label: string) => Promise<boolean>) {
  const phase = prior.game[41];
  const bank = phase === PHASE.DRAFT && prior.game[40] > 0;
  const finished = phase === PHASE.BANKED || phase === PHASE.DEAD;
  const score = new DataView(prior.game.buffer, prior.game.byteOffset).getUint32(8, true);
  const label = finished ? "Post score" : bank ? "Bank & close" : "Close unfinished run";
  const unit = currency(ch.net);
  const review = (fee: number, balance: number) => confirm([
    `X1 ${ch.net.name} · ${wallet.provider}`, wallet.publicKey.toBase58(),
    `Wave ${prior.game[40]} · ${finished || bank ? "Save" : "Discard"} ${score.toLocaleString("en-US")} points`,
    `Session ${xnt(balance)} + rent ${xnt(prior.rent)} ${unit}`,
    `Wallet fee ${xnt(fee)} ${unit}`,
    `Estimated net return ${xnt(balance + prior.rent - fee)} ${unit}`,
  ].join("\n"), label);
  if (wallet.local && !await review(0, await ch.c.getBalance(prior.session)))
    throw new DOMException("Cancelled", "AbortError");
  return Live.recover(ch, wallet, prior, review);
}
