-- Connector-level idempotency ledger. `once()` claims a key before the
-- provider call so retries, process restarts, and concurrent instances share
-- one execution. This table is separate from `connector_write`: approval
-- already reserves that row before calling the connector, and `once()` does
-- not receive the tenant UUID required by `connector_write.agent_id`.
create table if not exists connector_idempotency (
  idempotency_key  text primary key,
  status           text not null check (status in ('pending', 'succeeded')),
  result_json      jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

alter table connector_idempotency enable row level security;

-- Service-role access only. No anon/authenticated policies: a leaked anon
-- key must not read or claim connector side-effect keys. Local Postgres used
-- by tests may not define Supabase roles, so revoke those only when present.
revoke all on table connector_idempotency from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table connector_idempotency from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table connector_idempotency from authenticated;
  end if;
end $$;
