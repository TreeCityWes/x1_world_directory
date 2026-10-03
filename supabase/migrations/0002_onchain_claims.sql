-- x1.world leaderboard: on-chain verified claims + single-use runs.
-- Apply once in the Supabase SQL editor. Safe to re-run.
--
-- Until this is applied the API still works: it falls back to writing rows
-- without tx_sig and to an in-memory (per-instance) run_claims set, and logs
-- a warning pointing here.

-- 1. The X1 transaction that inscribed the score. "verified" now means this
--    is set and the server checked the tx on X1 (signer, memo, run id, score).
alter table public.leaderboard add column if not exists tx_sig text;

-- Older rows were all marked verified without any on-chain proof.
update public.leaderboard set verified = false where tx_sig is null and verified = true;

-- 2. Each run token's id can be claimed exactly once (insert-or-ignore on rid).
create table if not exists public.run_claims (
  rid        text primary key,
  wallet     text not null,
  created_at timestamptz not null default now()
);

-- Service-role only, same as leaderboard: no anon/authenticated policies.
alter table public.run_claims enable row level security;

-- Run tokens expire, so old claim ids can be pruned any time, e.g.:
--   delete from public.run_claims where created_at < now() - interval '7 days';
