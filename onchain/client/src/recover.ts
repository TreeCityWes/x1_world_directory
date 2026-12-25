import { Chain, connect } from "./net.ts";
import { reclaim } from "./reclaim.ts";
import { TESTNET } from "./testnet.ts";
import type { Deployment } from "./release.ts";

declare const __MAINNET__: Deployment | null;
const request = new URLSearchParams(location.search).get("net");
const net = request === "testnet" ? TESTNET : request === "mainnet" ? __MAINNET__ : __MAINNET__ ?? TESTNET;
const check = document.querySelector<HTMLButtonElement>("#check")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
const status = document.querySelector<HTMLElement>("#status")!;
if (!net) status.textContent = "Mainnet recovery is unavailable in this build.";
else {
  document.getElementById("network")!.textContent = "X1 " + net.name;
  document.querySelector<HTMLAnchorElement>("#back")!.href = import.meta.env.BASE_URL + "?net=" + net.name;
  status.textContent = "Check the network and review the refund before signing.";
  const chain = new Chain(net);
  const inspect = async () => {
    check.disabled = true;
    status.textContent = "Verifying X1 and the game program…";
    try {
      await chain.board(true);
      const wallet = await connect(net);
      const prior = await chain.reviewRun(wallet.publicKey);
      if (!prior) {
        status.textContent = "No open run visible. If you just signed in another browser, check again after confirmation.";
        return;
      }
      await reclaim(chain, wallet, prior, (summary, label) => new Promise((resolve) => {
        status.textContent = summary;
        check.textContent = label;
        check.disabled = false;
        cancel.hidden = false;
        check.onclick = () => {
          check.disabled = true;
          cancel.hidden = true;
          status.textContent = "Review the closure in your wallet. Waiting for confirmation…";
          resolve(true);
        };
        cancel.onclick = () => resolve(false);
      }));
      status.textContent = "Run closed. Remaining funds and run rent returned to your wallet.";
    } catch (error) {
      status.textContent = error instanceof DOMException && error.name === "AbortError"
        ? "Cancelled. You can come back later." : error instanceof Error ? error.message : "Unable to verify the run.";
    } finally {
      check.disabled = false;
      cancel.hidden = true;
      check.textContent = "Check my wallet";
      check.onclick = inspect;
    }
  };
  check.disabled = false;
  check.onclick = inspect;
}
