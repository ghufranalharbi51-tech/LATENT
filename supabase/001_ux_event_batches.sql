-- LATENT Phase 3 bonus: consent-based Friction Log storage/retrieval.
-- Execute in a dedicated Supabase PostgreSQL project, SQL Editor.
create table if not exists public.ux_event_batches (
  id bigint generated always as identity primary key,
  session_id uuid not null,
  entries jsonb not null,
  created_at timestamptz not null default now(),
  constraint ux_entries_array check (jsonb_typeof(entries) = 'array' and jsonb_array_length(entries) between 1 and 20)
);
create index if not exists ux_event_batches_session_recent_idx
  on public.ux_event_batches (session_id, created_at desc);
alter table public.ux_event_batches enable row level security;
-- The Worker uses a Supabase secret key with the service_role database role.
revoke all on public.ux_event_batches from public, anon, authenticated;
revoke all on sequence public.ux_event_batches_id_seq from public, anon, authenticated;
-- Explicit grants also work in projects where automatic public-schema grants are disabled.
grant select, insert on public.ux_event_batches to service_role;
grant usage on sequence public.ux_event_batches_id_seq to service_role;
-- Deliberately do not create RLS policies for anon/authenticated.
-- For demonstration cleanup: delete from public.ux_event_batches where created_at < now() - interval '30 days';
