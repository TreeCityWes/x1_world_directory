# One More Block · X1 mainnet release

The default build offers Testnet and free Practice. The proposed mainnet beta has a leaderboard and no prizes or entry fee. Players pay network fees. The game verifies inputs but cannot tell who played by hand. Card choices can change when a slot hash expires.

## Verify the candidate without a signing key

Use Node 24 and the [project toolchain](README.md) from `onchain/`.

```sh
npm ci --ignore-scripts
npm audit --audit-level=moderate
bash scripts/build.sh all
npm run mainnet:artifact
npm run typecheck
npm test
npm run build
npm run test:browser
npm run mainnet:prepare
```

The build stages only the executable in `target/mainnet/omb_program.so`. Keep the generated local validator key outside Git and out of mainnet operations. The two hashes and binary size in [release.ts](client/src/release.ts) identify this candidate. The preparation check compares the binary with the testnet deployment and reads deposit and fee estimates from the [X1 endpoints](https://docs.x1.xyz/build-on-x1/resources). A program or rules change requires reviewing those artifacts again.

Run `npm run test:local` against a fresh `bash scripts/localnet.sh` ledger and `npm run test:fast` against a fresh `PORT=8999 TICKS=8 bash scripts/localnet.sh` ledger. The simulated wallet check uses local funds and substitutes loader metadata. It cannot validate extension prompts or mainnet settlement.

The 0.5 XNT session includes nonce rent. Starting another wave requires 0.3 XNT above rent. Long runs can therefore require early banking. Each wallet-paid opening or recovery quote is limited to 0.002 XNT in network fees. The wallet keeps its rent minimum plus that recovery allowance. See [fees.ts](client/src/fees.ts).

From the repository root of the exact release commit, run `npm ci --ignore-scripts`, `npm audit --omit=dev --audit-level=moderate`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run test:release` and `npm run smoke`. Record the Git commit and the hashes of both rebuilt binaries. Repeat the build in a clean checkout with the pinned compiler versions. Run the same production checks with a recovery build and the approved public addresses. Keep a working recovery deployment ready to promote even during an RPC outage.

Freeze the simulation, scoring, account layout, instruction formats and replay logs for this board. Rules changes require a separate program and board unless there is a tested, versioned migration and replay path for earlier runs. Preserve the old recovery client and program. RPC history can become unavailable. A matching replay establishes consistency with reported transactions and the published score. It cannot establish that a human played. Keep prizes disabled.

## Before public play

- [ ] Obtain an independent review of the program, nonce withdrawals, signing, recovery and upgrade controls. Resolve findings that affect funds or scores.
- [ ] Test the candidate on X1 testnet in X1 Wallet and Backpack. Check the quoted amount, reject a prompt, switch accounts, bank, lose, watch a replay, close the tab mid-run and recover from the same wallet.
- [ ] Compare wallet balance changes with transaction fees for short and long runs, including retries. Confirm both the session and run close. Recovery must work without the session secret.
- [ ] Rehearse pause, delayed approvals, an interrupted upload, recovery through an approved authority change, a temporary RPC outage and promotion of the recovery deployment. Record the hosts, slots, public receipts, signer roles and results. Include an independent operator in the rehearsal.
- [ ] Record who can approve a release, who controls the upgrade authority and who can promote a recovery build. Confirm tested, encrypted offline backups and the recovery quorum. Protect CI and hosting changes with separate review. A commit environment variable alone cannot attest to approval.

## Deploy after mainnet approval

Use a limited mainnet fee payer, a fresh program signer and a separate protected upgrade authority. Prefer hardware custody or an independently reviewed multisig process. Keep credentials outside the project, Vercel, CI and chat. Record the public addresses and release hashes. These Bash examples assume compatible approved signer paths and a separately backed up upload buffer signer. The operator must set a positive `OMB_DEPLOY_FEE_BUDGET_LAMPORTS` from the approved deployment fee estimate. Never reuse testnet keys. Review each write separately.

```sh
set -eu
export RPC=https://rpc.mainnet.x1.xyz
test "$(solana genesis-hash --url "$RPC")" = 4SvBP3omtvcCVWdxq1zBY5cDp4wndjsThb6nEMn6iMdN
PROGRAM=$(solana-keygen pubkey "$PROGRAM_SIGNER")
AUTHORITY=$(solana-keygen pubkey "$UPGRADE_SIGNER")
PAYER=$(solana-keygen pubkey "$KEYPAIR")
test "$PAYER" != "$PROGRAM"
test "$PAYER" != "$AUTHORITY"
export PROGRAM KEYPAIR OMB_MAINNET_MODE=recover
export OMB_MAINNET_PROGRAM="$PROGRAM" OMB_MAINNET_AUTHORITY="$AUTHORITY"
export OMB_MAINNET_PAYER="$PAYER"
: "${OMB_DEPLOY_FEE_BUDGET_LAMPORTS:?Set the approved fee budget in lamports}"
: "${BUFFER_SIGNER:?Set the protected buffer signer path}"
npm run mainnet:prepare
```

Preparation checks the payer balance for deposits, temporary upload and the approved fee budget when the public addresses are supplied. Without them it only verifies artifacts, checks testnet and reads estimates. The estimate assumes 129,728 bytes of executable capacity. For the [initial program deployment](https://solana.com/docs/programs/deploying) use the reviewed artifact and explicit signers.

```sh
solana program deploy target/mainnet/omb_program.so --url "$RPC" --use-rpc \
  --program-id "$PROGRAM_SIGNER" --fee-payer "$KEYPAIR" --keypair "$KEYPAIR" \
  --upgrade-authority "$UPGRADE_SIGNER" --buffer "$BUFFER_SIGNER" --max-len 129728
solana program show "$PROGRAM" --url "$RPC"
```

If upload is interrupted, stop further writes. Check outstanding signatures, program status, buffer owner, authority, address, balance and uploaded bytes on the approved network. Wait for confirmation or expiry. If the program already matches, skip deployment. Otherwise resume only the missing writes using the same verified buffer and artifact. Recheck the full buffer before activation. Close a confirmed unused buffer only after checking authority and refund destination. Never paste a seed or CLI recovery message in logs or chat.

After finalization, compare the ID and authority with the recorded addresses. The initialization script checks genesis, executable, expected authority and bytes before loading the fee payer. It checks that the payer matches the designated public address and recognizes an initialized board.

```sh
OMB_INIT_BOARD="$PROGRAM" node scripts/init-board.mjs
npm run mainnet:verify
```

## Restricted preview and rollout

Use the same public settings for Vite and Next.js. Build from the repository root. A live build requires matching verified testnet and mainnet deployments, finalized boards and explicit approval of the source commit. Recovery builds can be produced offline with the release artifacts. Runtime identity checks remain mandatory.

| Variable | Value |
| --- | --- |
| `OMB_MAINNET_PROGRAM` | Public program ID |
| `OMB_MAINNET_AUTHORITY` | Expected public upgrade authority |
| `OMB_MAINNET_MODE` | `live` for new runs, `recover` for existing runs only, `off` by default |
| `OMB_APPROVED_COMMIT` | Independently approved 40-character Git SHA for a live build, matching the actual build commit |

1. Protect the game path on `https://www.x1.world` during the restricted trial. Only this origin can open mainnet runs. Immutable deployment URLs, other hosts and old client commits cannot authorize starts. Verify the manifest has `Cache-Control: no-store` and the correct program, authority, mode, commit and hashes. Retire any older public builds without this check.
2. After explicit approval of real spending, use a separate, limited player wallet. Verify the quote, banked result, balance against receipts, replay and recovery. Check that Practice works without RPC access.
3. Promote the staged `recover` deployment on the canonical origin. Check the served manifest and policy. Verify an older tab and an open wallet prompt cannot broadcast a new start. Existing runs can settle. Exercise `/one-more-block/recover.html?net=mainnet` and the corresponding testnet page with graphics and storage disabled. Reopen only after approval and monitor failed starts, stale transactions, refunds and history availability.

## Incident response and upgrades

- Promote the tested recovery build immediately. The pause applies to new starts in official clients. It cannot recall a transaction already broadcast or prevent other clients from calling the program.
- Keep the same trusted RPC and verify genesis, program, upgrade authority and bytes. For outages use the prepared recovery site and retry after service returns. If continuity requires a new endpoint, independently validate it against the last finalized state and a second trusted source. Review the hardcoded endpoint and CSP change together and rebuild recovery. Never accept an RPC from a query string or bypass identity checks.
- Before any change to the binary or authority, reconcile outstanding receipts through expiry, check finalized program-owned run accounts and recheck immediately before activation. A failed inventory is an unknown count. Defer upgrades with open balances, preserve the existing refund route and monitor for new runs during the maintenance window.
- Stage old and newly pinned recovery builds before a rotation. After activation verify the finalized binary, board and public authority. Promote the matching recovery build, check refunds, and confirm that the retired build refuses the changed identity. A frontend rollback must match the currently deployed program. Preserve custody while any funds remain.
