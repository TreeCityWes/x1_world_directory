# Leaderboard rollout

This applies to the globe game. One More Block uses a separate program.

The database column `verified` retains its original wallet eligibility meaning.
Public queries require both that flag and a wallet member key. The API's
`verified` field refers to an inscription, derived exclusively from `tx_sig`.
A free signed score is eligible for ranking without an inscription.

1. Back up the leaderboard, receipt table if present, and existing grants.
   Record eligible Classic counts by difficulty and verify the restore in an
   isolated environment. Rehearse with sanitized guest, hidden, signed and
   inscribed rows using `npm run db:up` and `npm run test:db` in a clean copy.
2. If a previous draft of 0002 cleared verification flags, stop. Compare
   against pre-migration evidence. Restore eligibility only for individually
   matched, still-existing signed entries. Never infer consent from a wallet
   string or restore deleted entries. Leave uncertain rows private.
3. Drain old writers and disable old public endpoints during cutover. Apply
   0002, 0003, then 20261003174444_atomic_score_claims.sql from this revision
   in order. Explicitly reapply the last script if an earlier draft has already
   run. It replaces the RPC and restricts table access to the service role.
   Confirm schema reload and compare eligible counts against the backup.
4. Deploy the matching API with both database endpoint and service credential.
   Confirm signed scores rank, hidden and guest rows are absent, world boards
   remain separate and guest removal by device ID still works. Purge stale
   cached responses. Only then enable writes. Keep old endpoints disabled
   because the old reader cannot distinguish worlds.
5. On rollback, stop writes and keep world-aware reads or disable the board.
   Preserve receipts and reconcile new scores before restoring older data.
   Do not expose an old reader to mixed-world records.
