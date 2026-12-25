// All checks and arithmetic are in integer lamports, including quotes shown to the player.
export const SESSION_BUDGET = 500_000_000;
export const WAVE_BUDGET = 300_000_000;
export const WALLET_FEE_LIMIT = 2_000_000;
export const xnt = (amount: number) => (amount / 1e9).toFixed(9).replace(/\.?0+$/, "");

export type Quote = { fee: number; rent: number; reserve: number; total: number };
export function quoteRun(fee: number | null, rent: number, nonceRent: number, walletRent: number): Quote {
  if (fee === null || fee > WALLET_FEE_LIMIT ||
      ![fee, rent, nonceRent, walletRent].every((v) => Number.isSafeInteger(v) && v > 0))
    throw Error("Unable to verify a safe opening fee. Try again later.");
  if (SESSION_BUDGET - nonceRent < WAVE_BUDGET) throw Error("Session rent is too high to start a wave.");
  const total = SESSION_BUDGET + rent + fee;
  // Leave the wallet rent-exempt even if it has to sign recovery after a reload.
  const reserve = walletRent + WALLET_FEE_LIMIT;
  return { fee, rent, reserve, total };
}

export function openingReview(mainnet: boolean, address: string, q: Quote) {
  const unit = mainnet ? "XNT" : "test XNT";
  return {
    owner: `${mainnet ? "Real XNT" : "Test funds only"} · ${address}`,
    total: `${xnt(q.total)} ${unit} upfront`,
    rows: [
      ["Move budget", xnt(SESSION_BUDGET)],
      ["Refundable rent", xnt(q.rent)],
      ["Opening fee", xnt(q.fee)],
    ],
    note: `A temporary key signs moves automatically. The budget includes nonce rent. Fees are nonrefundable. This client requires banking below ${xnt(WAVE_BUDGET)} ${unit} available above rent. Finish or recover for unused funds and rent. Keep ${xnt(q.reserve)} ${unit} for recovery.\nUpgradeable beta · No independent audit · Bots possible · No prizes`,
  };
}
