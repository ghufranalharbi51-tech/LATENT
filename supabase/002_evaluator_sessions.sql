-- Apply after 001_ux_event_batches.sql in the dedicated study project.
-- One row per provisioned evaluator supports token revocation and shared quotas
-- across serverless instances. Only a SHA-256 digest of the cookie is stored.
create table if not exists public.latent_evaluator_sessions (
  evaluator_id uuid primary key references auth.users (id) on delete cascade,
  storage_scope uuid not null default gen_random_uuid() unique,
  token_hash text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz,
  analysis_minute bigint not null default -1,
  analysis_minute_count integer not null default 0,
  analysis_day bigint not null default -1,
  analysis_day_count integer not null default 0,
  storage_minute bigint not null default -1,
  storage_minute_count integer not null default 0
);

alter table public.latent_evaluator_sessions enable row level security;
revoke all on public.latent_evaluator_sessions from public, anon, authenticated;
grant select, insert, update on public.latent_evaluator_sessions to service_role;

create or replace function public.latent_start_session(p_evaluator_id uuid, p_token_hash text)
returns timestamptz
language sql
set search_path = ''
as $$
  insert into public.latent_evaluator_sessions (evaluator_id, token_hash, expires_at)
  values (p_evaluator_id, p_token_hash, clock_timestamp() + interval '2 hours')
  on conflict (evaluator_id) do update
    set token_hash = excluded.token_hash, expires_at = excluded.expires_at
  returning expires_at;
$$;

create or replace function public.latent_use_session(p_token_hash text, p_operation text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  current_session public.latent_evaluator_sessions%rowtype;
  now_at timestamptz;
  seconds bigint;
  current_minute bigint;
  current_day bigint;
  retry_seconds integer := 0;
begin
  if p_operation is null or p_operation not in ('read', 'end', 'analysis', 'storage') then
    raise exception 'Unsupported session operation';
  end if;

  select * into current_session
    from public.latent_evaluator_sessions
    where token_hash = p_token_hash
    for update;
  if not found then return null; end if;

  if p_operation = 'end' then
    update public.latent_evaluator_sessions set token_hash = null, expires_at = null
      where evaluator_id = current_session.evaluator_id;
    return null;
  end if;

  now_at := clock_timestamp();
  if current_session.expires_at is null or current_session.expires_at <= now_at then return null; end if;
  seconds := floor(extract(epoch from now_at))::bigint;
  current_minute := seconds / 60;
  current_day := seconds / 86400;

  if p_operation = 'analysis' then
    if current_session.analysis_day = current_day and current_session.analysis_day_count >= 24 then
      retry_seconds := (86400 - seconds % 86400)::integer;
    elsif current_session.analysis_minute = current_minute and current_session.analysis_minute_count >= 4 then
      retry_seconds := (60 - seconds % 60)::integer;
    else
      update public.latent_evaluator_sessions set
        analysis_minute = current_minute,
        analysis_minute_count = case when analysis_minute = current_minute then analysis_minute_count + 1 else 1 end,
        analysis_day = current_day,
        analysis_day_count = case when analysis_day = current_day then analysis_day_count + 1 else 1 end
      where evaluator_id = current_session.evaluator_id;
    end if;
  elsif p_operation = 'storage' then
    if current_session.storage_minute = current_minute and current_session.storage_minute_count >= 20 then
      retry_seconds := (60 - seconds % 60)::integer;
    else
      update public.latent_evaluator_sessions set
        storage_minute = current_minute,
        storage_minute_count = case when storage_minute = current_minute then storage_minute_count + 1 else 1 end
      where evaluator_id = current_session.evaluator_id;
    end if;
  end if;

  return jsonb_build_object(
    'evaluatorId', current_session.evaluator_id,
    'storageScope', current_session.storage_scope,
    'expiresAt', current_session.expires_at,
    'retryAfter', retry_seconds
  );
end;
$$;

revoke all on function public.latent_start_session(uuid, text) from public, anon, authenticated;
revoke all on function public.latent_use_session(text, text) from public, anon, authenticated;
grant execute on function public.latent_start_session(uuid, text) to service_role;
grant execute on function public.latent_use_session(text, text) to service_role;
