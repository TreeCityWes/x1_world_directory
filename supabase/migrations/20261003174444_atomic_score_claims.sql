-- Apply after 0002/0003. One PostgREST RPC commits the receipt and best score
-- together. Identical retries acknowledge that receipt without writing again.
begin;
alter table public.run_claims add column if not exists fingerprint text;
alter table public.run_claims enable row level security;
alter table public.leaderboard enable row level security;
revoke all on public.run_claims, public.leaderboard from public, anon, authenticated;
grant select, insert, update, delete on public.run_claims, public.leaderboard to service_role;

create or replace function public.claim_score(
  p_rid text, p_fingerprint text, p_wallet text, p_name text,
  p_score integer, p_diff text, p_world text, p_tx_sig text
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  existing public.run_claims%rowtype;
  member_key text;
begin
  if p_rid is null or p_rid !~ '^[0-9a-f]{16}$'
    or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$'
    or p_wallet is null or p_name is null or p_score is null or p_score <= 0
    or p_diff is null or p_diff not in ('normal', 'hard', 'cursed')
    or p_world is null or p_world not in ('big', 'classic') then
    raise exception 'invalid score claim' using errcode = '22023';
  end if;

  -- Serialize this wallet's cross-world rename writes to avoid deadlocks.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_wallet, 0));
  insert into public.run_claims(rid, wallet, fingerprint)
    values (p_rid, p_wallet, p_fingerprint) on conflict (rid) do nothing;
  if not found then
    select * into existing from public.run_claims where rid = p_rid;
    -- Old receipts have no fingerprint and cannot be replayed. A deleted
    -- leaderboard entry stays deleted: a matching receipt performs no writes.
    return coalesce(existing.wallet = p_wallet and existing.fingerprint = p_fingerprint, false);
  end if;

  member_key := 'w:' || p_wallet || ':' || p_diff || case when p_world = 'big' then ':big' else '' end;
  insert into public.leaderboard as current_best
    (member, name, wallet, score, diff, world, verified, tx_sig, updated_at)
    values (member_key, p_name, p_wallet, p_score, p_diff, p_world, true, p_tx_sig, now())
  on conflict (member) do update set
    wallet = excluded.wallet, name = excluded.name, score = excluded.score, verified = excluded.verified,
    tx_sig = excluded.tx_sig, updated_at = excluded.updated_at
  where current_best.verified is not true or current_best.score < excluded.score
    or (current_best.score = excluded.score and current_best.tx_sig is null and excluded.tx_sig is not null);

  update public.leaderboard set name = p_name where wallet = p_wallet and name <> p_name;
  return true;
end;
$$;

revoke all on function public.claim_score(text,text,text,text,integer,text,text,text) from public, anon, authenticated;
grant execute on function public.claim_score(text,text,text,text,integer,text,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
