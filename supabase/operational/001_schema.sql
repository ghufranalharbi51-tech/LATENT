-- Apply once in a dedicated Phase 4 database. The evaluator and Friction Log schemas are separate.
begin;

create schema latent_ops;
revoke all on schema latent_ops from public, anon, authenticated, service_role;
alter default privileges in schema latent_ops revoke execute on functions from public;
set local search_path = latent_ops, pg_catalog;

create type dataset_kind as enum ('synthetic_training', 'operational');
create type engineer_role as enum ('engineer', 'supervisor', 'reviewer');
create type availability as enum ('available', 'busy', 'unavailable');
create type symptom as enum ('thermal', 'vibration', 'pressure', 'performance', 'unclassified');
create type case_status as enum ('open', 'in_progress', 'closed');
create type team_role as enum ('lead', 'collaborator');

create table datasets (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  kind dataset_kind not null,
  version text,
  snapshot_at timestamptz,
  source_digest text unique check (source_digest ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz not null default now(),
  unique (key, kind),
  check (kind <> 'synthetic_training' or (version is not null and snapshot_at is not null and source_digest is not null))
);

create table engineers (
  dataset_key text references datasets(key),
  staff_id text check (staff_id <> ''),
  display_name text not null check (btrim(display_name) <> ''),
  directory_role engineer_role not null,
  organization_email text,
  extension text,
  primary key (dataset_key, staff_id)
);

create table engineer_profiles (
  dataset_key text,
  staff_id text,
  availability availability not null,
  phone text,
  photo_asset text,
  updated_at timestamptz not null default now(),
  primary key (dataset_key, staff_id),
  foreign key (dataset_key, staff_id) references engineers
);

create table engineer_qualifications (
  dataset_key text,
  staff_id text,
  category symptom,
  dataset_kind dataset_kind not null,
  verified_at timestamptz,
  authority_reference text,
  primary key (dataset_key, staff_id, category),
  foreign key (dataset_key, staff_id) references engineers,
  foreign key (dataset_key, dataset_kind) references datasets(key, kind),
  check (category <> 'unclassified'),
  check ((verified_at is null) = (authority_reference is null)),
  check (dataset_kind <> 'synthetic_training' or verified_at is null)
);

create table account_authorizations (
  dataset_key text,
  staff_id text,
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  dataset_kind dataset_kind not null default 'operational' check (dataset_kind = 'operational'),
  role engineer_role not null,
  authorized_at timestamptz not null default now(),
  revoked_at timestamptz check (revoked_at >= authorized_at),
  primary key (dataset_key, staff_id),
  unique (dataset_key, auth_user_id),
  unique (dataset_key, staff_id, auth_user_id),
  foreign key (dataset_key, staff_id) references engineers,
  foreign key (dataset_key, dataset_kind) references datasets(key, kind)
);

create table engines (
  dataset_key text references datasets(key),
  engine_id text check (engine_id <> ''),
  operational_identity text not null check (operational_identity in ('fictional', 'registered')),
  primary key (dataset_key, engine_id)
);

create table benchmark_proposals (
  dataset_key text,
  engine_id text,
  subset text not null check (subset = 'FD001'),
  split text not null check (split = 'test'),
  unit_id integer not null check (unit_id between 1 and 100),
  source_verification text not null,
  primary key (dataset_key, engine_id),
  foreign key (dataset_key, engine_id) references engines
);

create table benchmark_mappings (
  dataset_key text,
  engine_id text,
  source_dataset text not null check (source_dataset = 'nasa-cmapss'),
  subset text not null check (subset = 'FD001'),
  split text not null check (split = 'test'),
  unit_id integer not null check (unit_id between 1 and 100),
  archive_sha256 text not null check (archive_sha256 ~ '^[0-9a-f]{64}$'),
  verification_reference text not null check (btrim(verification_reference) <> ''),
  verified_at timestamptz not null default now(),
  primary key (dataset_key, engine_id),
  foreign key (dataset_key, engine_id) references engines
);

create table escalation_policies (
  dataset_key text,
  policy_id text,
  dataset_kind dataset_kind not null,
  high_minutes integer not null check (high_minutes > 0),
  medium_minutes integer not null check (medium_minutes >= high_minutes),
  production_approved boolean not null default false,
  primary key (dataset_key, policy_id),
  foreign key (dataset_key, dataset_kind) references datasets(key, kind),
  check (dataset_kind <> 'synthetic_training' or not production_approved)
);

create table alerts (
  dataset_key text,
  alert_id text check (alert_id <> ''),
  engine_id text not null,
  title text not null check (btrim(title) <> ''),
  primary_category symptom not null,
  priority text not null check (priority in ('high', 'medium', 'low')),
  created_at timestamptz not null,
  flight integer check (flight > 0),
  policy_id text,
  assignment_deadline timestamptz check (assignment_deadline >= created_at),
  primary key (dataset_key, alert_id),
  foreign key (dataset_key, engine_id) references engines,
  foreign key (dataset_key, policy_id) references escalation_policies,
  check ((assignment_deadline is null) = (policy_id is null))
);

create table evidence_observations (
  dataset_key text,
  evidence_id text,
  alert_id text not null,
  sensor text not null check (btrim(sensor) <> ''),
  unit text not null check (btrim(unit) <> ''),
  value numeric not null check (value not in ('NaN', 'Infinity', '-Infinity')),
  example_limit numeric check (example_limit not in ('NaN', 'Infinity', '-Infinity')),
  comparison text generated always as (
    case when example_limit is null then null
      when value > example_limit then 'above' when value < example_limit then 'below' else 'equal' end
  ) stored,
  sample_kind text not null check (sample_kind in ('observed_demo', 'approximate_history', 'recorded_operational')),
  dataset_kind dataset_kind not null,
  flight integer check (flight > 0),
  observed_at timestamptz,
  primary key (dataset_key, evidence_id),
  foreign key (dataset_key, alert_id) references alerts,
  foreign key (dataset_key, dataset_kind) references datasets(key, kind),
  check (flight is not null or observed_at is not null),
  check ((dataset_kind = 'synthetic_training') = (sample_kind in ('observed_demo', 'approximate_history')))
);

create table investigations (
  dataset_key text,
  alert_id text,
  status case_status not null default 'open',
  assigned_at timestamptz,
  closed_at timestamptz,
  inspection_no integer,
  primary key (dataset_key, alert_id),
  foreign key (dataset_key, alert_id) references alerts,
  check ((status = 'open') = (assigned_at is null)),
  check ((status = 'closed') = (closed_at is not null)),
  check ((status = 'closed') = (inspection_no is not null)),
  check (closed_at >= assigned_at)
);

create table investigation_members (
  dataset_key text,
  alert_id text,
  staff_id text,
  role team_role not null,
  joined_at timestamptz not null,
  primary key (dataset_key, alert_id, staff_id),
  foreign key (dataset_key, alert_id) references investigations,
  foreign key (dataset_key, staff_id) references engineers
);
create unique index one_investigation_lead
  on investigation_members(dataset_key, alert_id) where role = 'lead';

create table inspections (
  dataset_key text,
  alert_id text,
  inspection_no integer check (inspection_no > 0),
  record_source dataset_kind not null,
  recorded_by text not null,
  recorded_at timestamptz not null,
  finding text not null check (finding in ('symptom_not_reproduced', 'further_inspection_required',
    'symptom_cleared_in_demo', 'not_documented', 'confirmed_fault', 'false_alarm', 'unsure')),
  root_cause text,
  action text,
  verification text not null check (verification in ('synthetic_followup_only', 'not_verified', 'verified')),
  return_to_service_authorized boolean not null default false check (not return_to_service_authorized),
  primary key (dataset_key, alert_id, inspection_no),
  foreign key (dataset_key, alert_id) references investigations,
  foreign key (dataset_key, recorded_by) references engineers,
  foreign key (dataset_key, record_source) references datasets(key, kind),
  check (record_source = 'synthetic_training' or
    (finding not in ('symptom_cleared_in_demo', 'not_documented') and verification <> 'synthetic_followup_only')),
  check (record_source <> 'synthetic_training' or verification <> 'verified')
);

alter table investigations add foreign key (dataset_key, alert_id, inspection_no) references inspections;

create table completion_snapshots (
  dataset_key text,
  alert_id text,
  inspection_no integer,
  assigned_at timestamptz not null,
  completed_at timestamptz not null check (completed_at >= assigned_at),
  lead_staff_id text not null,
  team jsonb not null check (jsonb_typeof(team) = 'array' and jsonb_array_length(team) >= 1),
  primary key (dataset_key, alert_id, inspection_no),
  foreign key (dataset_key, alert_id, inspection_no) references inspections,
  foreign key (dataset_key, lead_staff_id) references engineers
);

create table activity_events (
  dataset_key text,
  event_id text,
  alert_id text not null,
  dataset_kind dataset_kind not null,
  origin text not null check (origin in ('synthetic_training', 'authenticated_activity', 'system_event')),
  occurred_at timestamptz not null,
  kind text not null check (btrim(kind) <> ''),
  actor_staff_id text,
  actor_user_id uuid,
  subject_staff_id text,
  primary key (dataset_key, event_id),
  foreign key (dataset_key, alert_id) references investigations,
  foreign key (dataset_key, dataset_kind) references datasets(key, kind),
  foreign key (dataset_key, actor_staff_id) references engineers,
  foreign key (dataset_key, subject_staff_id) references engineers,
  foreign key (dataset_key, actor_staff_id, actor_user_id)
    references account_authorizations(dataset_key, staff_id, auth_user_id),
  check ((dataset_kind = 'synthetic_training') = (origin = 'synthetic_training')),
  check ((origin = 'authenticated_activity') = (actor_user_id is not null)),
  check (actor_user_id is null or actor_staff_id is not null),
  check (origin <> 'system_event' or actor_staff_id is null)
);

create table escalation_notifications (
  dataset_key text,
  notification_id text,
  alert_id text not null,
  recipient_staff_id text not null,
  kind text not null check (kind = 'assignment_escalation'),
  deadline_at timestamptz not null,
  created_at timestamptz not null check (created_at >= deadline_at),
  read_at timestamptz check (read_at >= created_at),
  primary key (dataset_key, notification_id),
  unique (dataset_key, alert_id, kind, deadline_at),
  foreign key (dataset_key, alert_id) references investigations,
  foreign key (dataset_key, recipient_staff_id) references engineers
);

create index alerts_engine_recent on alerts(dataset_key, engine_id, created_at desc);
create index alerts_category_recent on alerts(dataset_key, primary_category, created_at desc);
create index evidence_case_flight on evidence_observations(dataset_key, alert_id, sensor, flight);
create index investigations_by_status on investigations(dataset_key, status, assigned_at);
create index memberships_by_engineer on investigation_members(dataset_key, staff_id, role);
create index snapshots_recent on completion_snapshots(dataset_key, completed_at desc);
create index events_case_timeline on activity_events(dataset_key, alert_id, occurred_at, event_id);
create index events_actor_timeline on activity_events(dataset_key, actor_staff_id, occurred_at desc);
create index notifications_by_recipient on escalation_notifications(dataset_key, recipient_staff_id, created_at desc);

commit;
