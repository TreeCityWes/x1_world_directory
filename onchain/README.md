# One More Block

Cut through a pack to get your dash back. Every wave offers a choice between banking your score and taking another card. A defeat costs half of the score you are carrying. Every fifth wave brings the Shadow, a rival shaped by the leaderboard champion’s build at the start of the run.

![One More Block arena](docs/fight.jpg)

[Title screen](docs/menu.jpg) · [Upgrade draft](docs/cards.jpg) · [Phone combat](docs/phone.jpg)

**[Play One More Block](https://www.x1.world/one-more-block?net=testnet)** on X1 testnet or choose **Practice** to play free without a wallet. Mainnet is off by default. There are no prizes. This program has not had an independent security audit. See the [mainnet release checklist](MAINNET.md).

## X1 testnet

1. Use a test wallet with test XNT and [configure the X1 testnet RPC](https://docs.x1.xyz/build-on-x1/resources). Choose **X1 Testnet** on the game menu.
2. Check the wallet address, network and upfront amount before approving the start. This build reserves 0.5 test XNT for moves plus run rent and an opening fee. Keep enough in the wallet to recover after a reload. Unused funds and rent return when the run closes. Network fees are spent.
3. Bank after a wave or play until defeat. If you reload or lose the connection, use **Recover run** with the same wallet to settle or discard your unfinished run. A recorded score can be replayed from the leaderboard while the RPC retains the transaction history.

The browser checks the network, executable program, upgrade authority and leaderboard before enabling testnet play. If the service is unavailable, reload to retry or use [practice only](https://www.x1.world/one-more-block?net=practice).

The standalone testnet recovery page at `/one-more-block/recover.html?net=testnet` in this release works without the 3D renderer, game assets or browser storage. Use the original wallet. A bankable wave must be banked, even if a different tab had already asked to discard an unfinished fight. For an uncertain transaction, keep the same browser and check again after confirmation or expiry. A local receipt contains only public identifiers and expiry. Never enter a seed phrase.

| Account | X1 testnet explorer |
| --- | --- |
| Program | [`GMnCM3nyYU5nNP6oPd5hZNAMi8ghp4RUhTbnVbbm6kfm`](https://explorer.testnet.x1.xyz/address/GMnCM3nyYU5nNP6oPd5hZNAMi8ghp4RUhTbnVbbm6kfm) |
| Leaderboard | [`EDcY5CHH9eoAo3GZuWb3vfLZ3oepv82SrgwNGVUddTkm`](https://explorer.testnet.x1.xyz/address/EDcY5CHH9eoAo3GZuWb3vfLZ3oepv82SrgwNGVUddTkm) |

With Node 24, the root `npm run build` builds the client into `public/one-more-block/` before Next.js builds the site. Follow with `npm run test:release` for the production route, policy, manifest, Practice and recovery checks. For a local preview at `/one-more-block`, run `npm run build:game` from the repository root before `npm run dev`. Use the separate Vite server below for game development.

## Local development

Use Node 24. From the `onchain` directory, run

```sh
npm ci
npm run dev
```

Open [the local game](http://127.0.0.1:3333). The bundled models, fonts and WebAssembly are enough for practice.

| Action | Keyboard and mouse | Touch |
| --- | --- | --- |
| Move | WASD or arrows | Drag on the left |
| Dash | Click a target or press Space while moving | Swipe on the right, release to dash |
| Pick | 1, 2, 3 or click | Tap the card |
| Pause | Escape or P | Tap pause |

A gold card gives two levels. A killing dash returns a charge. Finish an enemy during its wind-up for double points. A Shadow may lunge again before throwing its fan of blades. Wait for the gold cue during recovery to deal double dash damage. Red Thirst heals once per wave after 36, 28 or 20 dash kills, depending on its level. After every permanent upgrade is capped, the draft can offer a shield, extra damage or a larger clear bonus for one wave.

## Play on a local chain

Use Linux or WSL. The tested versions are Rust 1.95.0, the `wasm32-unknown-unknown` target, Agave CLI 2.3.0 and SBF tools v1.54. On Windows prefix each Bash command with `wsl`. Use the project directory for both terminals.

```sh
rustup target add wasm32-unknown-unknown
bash scripts/build.sh all
bash scripts/localnet.sh
```

The validator uses a new temporary ledger bound to loopback. In another terminal, with the default local configuration, run

```sh
node scripts/init-board.mjs
npm run dev
```

Restart Vite if it was already running when you built the program. The build writes the public program address to `.local-program`. The client and scripts read that file. The deploy key stays in `$HOME/omb-target/deploy` by default. Stop the disposable validator with Ctrl+C when finished. Its ledger and all scores on it are temporary.

### What the player authorizes

The local browser uses a disposable faucet wallet saved on this origin for reload tests. Never put real funds in it. The player signs Start. A separate key held in memory pays for moves from a 0.5 XNT budget. The program controls withdrawals from that account and returns the remaining balance and run rent to the player in the same transaction that closes the run. A session key can still spend network fees. The client requires 0.3 XNT above the nonce rent to enter another wave. Below that threshold the player must bank.

After a reload use **Recover run** with the same player wallet. A completed result can be posted, a completed wave can be banked, and an unfinished fight can be discarded after confirmation. Discarding loses its unbanked points. The wallet can close a run without the session secret. Losing the local faucet wallet itself also loses the local test identity. Older prototype layouts and recordings may be incompatible. Start a fresh test ledger after changing the rules.

### What is verified

The Rust program computes the score from one input byte per tick. The browser runs the same rules at 30 ticks per second in WebAssembly and submits batches. The HUD counts ticks confirmed in the run account. For a wave with N accepted ticks, a batch received more than `80 + floor(N / 11)` slots after the wave started ends the run and consumes no further input. Slot duration varies. Live pause is limited and the chain keeps running.

A pick commits to the draft slot and the three displayed card codes, including gold status. Once a slot hash expires the alternate hand is deterministic. Waiting can therefore change the available choices. Block producers may influence hashes, and input verification cannot distinguish a human from a bot. Replays require available transaction history, complete logs, contiguous input batches, a terminal result and matching leaderboard statistics and build.

## Verification

| Command | Coverage |
| --- | --- |
| `bash scripts/build.sh test` | Rust rules and five deterministic bot profiles |
| `npm test` | Replay gaps and cancellation, history pagination, lunge geometry, dash buffering, retry limits and fee reserve |
| `npm run typecheck && npm run build` | Strict TypeScript and production Vite build |
| `npm run test:browser` | Installed Chrome, touch gestures, keyboard, rotation and banking |
| `npm run test:local` | Fresh local validator, authorization, atomic refunds, interrupted settlement, state parity, pause, replay and simulated mainnet wallet |
| `npm run mainnet:prepare` | Check staged binary, browser rules, testnet deployment and current mainnet fees without signing |
| `npm run mainnet:verify` | Check the actual mainnet deployment and finalized leaderboard after initialization |
| `npm run test:fast` | A second validator on port 8999 with 8 ticks per slot, hand expiry and suspended-tab deadlines |
| `node scripts/flow-check.mjs milestone` | Optional five-wave browser bot run, bank, refund and playback. A death can end the attempt early. |
| `node scripts/cost-check.mjs` | Illustrative model using configurable CU_FEE and TX_FEE values, excluding retries and rent. It does not query public fees. |

Start the accelerated validator with `PORT=8999 TICKS=8 bash scripts/localnet.sh` on Linux or `wsl env PORT=8999 TICKS=8 bash scripts/localnet.sh` on Windows. Run validator checks on disposable ledgers with default environment settings. Run suites sequentially when they share a leaderboard. To recheck a single recorded score in Chrome, use `node scripts/flow-check.mjs replay 14015` with an actual score on that board.

For a full-frame performance sample without screenshots, run `node scripts/shots.mjs ../output/playwright/omb 'bench:1440x810:bot=1&wave=9:10'`. Jobs whose names do not start with `bench` capture screenshots. Diagnostics and auto-play only run on loopback. For a human playtest, record whether first-time players discover the dash refund, identify what killed them and choose to play again unaided. Keep these observations separate from bot results.

## Art

Regenerate the character and scenery with Blender 5.3 using `blender -b -P client/art/build.py -- "$PWD/client/public/cast.glb"`. The client uses Chakra Petch and Dela Gothic One under the SIL Open Font License. See `client/public/fonts/OFL-*.txt`.
