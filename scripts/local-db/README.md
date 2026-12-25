# Local leaderboard database

Run `npm run db:up`, then restart `npm run dev`. Docker Compose starts an isolated
Postgres 17 database on `127.0.0.1:55432` and PostgREST on `127.0.0.1:55433`.
It does not use any other project's containers. `npm run db:stop` stops these
services and retains their volume. `npm run db:status` reports their state.

On first setup, the helper creates ignored `.env.local` with `POSTGREST_URL` and
a local `SUPABASE_SERVICE_ROLE_KEY` JWT. It never overwrites an existing env file.
If one exists, merge those two settings from the generated `.env.local-db`;
remove any older `x1_world_new_SUPABASE_SERVICE_ROLE_KEY` override when switching.
The known credentials here are for loopback development only.

The bootstrap supplies the missing base leaderboard schema; `db:up` applies all
repository migrations to fresh and existing local volumes, enables RLS on both tables, and grants table access only to
the service role. No public policies exist. This exercises the same PostgREST
requests as hosted Supabase; it does not verify a hosted project's configuration.

SQL access: `docker compose -f scripts/local-db/compose.yml exec db psql -U postgres -d x1world`.
The database name is `x1world`; its local admin password is in `compose.yml`.

`npm run test:db` tests actual signed claims, atomic rollback after an injected
write failure, lost-response recovery, concurrent claims, cross-world separation,
altered-claim rejection, signed deletion, grants and RLS.
It uses fresh ephemeral Ed25519 keys and removes only its own rows afterward.
It never submits an on-chain transaction or accesses a hosted database.

For a hosted database, apply
`supabase/migrations/20261003174444_atomic_score_claims.sql` after 0002/0003
before deploying the updated API. Persistent claims fail closed until the RPC
exists. The RPC is security-invoker and callable only by the service role.
An identical authenticated retry acknowledges its original receipt without
changing scores or resurrecting a deleted entry. Different content for an
already-used run ID is rejected. Retain receipts beyond the run-token lifetime
before pruning them; the existing seven-day cleanup window is sufficient.
