-- Review only: university simulation. Apply to a disposable Phase 4 database after 009.
-- Never apply to Phase 3. Requires an independent hosted backup and release approval.
begin;
set local search_path = '';
create table latent_ops.simulation_case_mappings (
  target_dataset text not null check (target_dataset = 'phase4_development'),
  source_dataset text not null check (source_dataset = 'latent_synthetic_v1'),
  source_alert_id text not null,
  simulation_alert_id text not null check (simulation_alert_id like 'LIFE-TEST-%'),
  engine_id text not null,
  primary key (target_dataset,simulation_alert_id),
  unique (source_dataset,source_alert_id),
  foreign key (source_dataset,source_alert_id) references latent_ops.alerts(dataset_key,alert_id),
  foreign key (target_dataset,simulation_alert_id) references latent_ops.alerts(dataset_key,alert_id),
  foreign key (target_dataset,engine_id) references latent_ops.engines(dataset_key,engine_id)
);
alter table latent_ops.simulation_case_mappings enable row level security;
revoke all on latent_ops.simulation_case_mappings from public, anon, authenticated, service_role;

set local search_path = '';
lock table latent_ops.datasets, latent_ops.engines, latent_ops.alerts,
  latent_ops.investigations, latent_ops.evidence_observations,
  latent_ops.account_authorizations, latent_ops.lifecycle_test_authorizations
  in share row exclusive mode;

create temporary table latent_simulation_review_map (
  engine_id text not null, source_id text primary key, simulation_id text unique not null,
  category text not null, priority text not null, observation_count integer not null
) on commit drop;
insert into pg_temp.latent_simulation_review_map values
  ('ENG-001','ALT-001','LIFE-TEST-ALT-001','thermal','high',3),
  ('ENG-001','ALT-042','LIFE-TEST-ALT-042','thermal','medium',1),
  ('ENG-001','ALT-048','LIFE-TEST-ALT-048','pressure','high',1),
  ('ENG-002','ALT-041','LIFE-TEST-ALT-041','performance','medium',1),
  ('ENG-002','ALT-047','LIFE-TEST-ALT-047','vibration','medium',1),
  ('ENG-003','ALT-040','LIFE-TEST-ALT-040','pressure','high',1),
  ('ENG-003','ALT-046','LIFE-TEST-ALT-046','thermal','medium',1),
  ('ENG-004','ALT-039','LIFE-TEST-ALT-039','vibration','medium',1),
  ('ENG-004','ALT-045','LIFE-TEST-ALT-045','performance','medium',1),
  ('ENG-005','ALT-044','LIFE-TEST-ALT-044','pressure','high',1),
  ('ENG-006','ALT-043','LIFE-TEST-ALT-043','vibration','medium',1);

do $review$
begin
  if not exists (
    select 1 from latent_ops.datasets where key='latent_synthetic_v1'
      and kind='synthetic_training'
      and source_digest='bb14fc6ae62442042d848e72424c9f7ebb8ab01e640371231cb46e228896a074'
  ) or not exists (
    select 1 from latent_ops.datasets where key='phase4_development' and kind='operational'
  ) then raise exception 'Unexpected simulation dataset'; end if;
  if (select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1' and status<>'closed') <> 11
    or exists (
      select 1 from pg_temp.latent_simulation_review_map m
      left join latent_ops.alerts a on (a.dataset_key,a.alert_id)=('latent_synthetic_v1',m.source_id)
      left join latent_ops.investigations i on (i.dataset_key,i.alert_id)=(a.dataset_key,a.alert_id)
      left join latent_ops.engines e on (e.dataset_key,e.engine_id)=(a.dataset_key,a.engine_id)
      where a.engine_id is distinct from m.engine_id
        or a.primary_category::text is distinct from m.category
        or a.priority is distinct from m.priority
        or i.status is null or i.status='closed'
        or e.operational_identity is distinct from 'fictional'
        or (select count(*) from latent_ops.evidence_observations o
          where (o.dataset_key,o.alert_id)=(a.dataset_key,a.alert_id))<>m.observation_count
    ) then raise exception 'Source case map does not match reviewed dataset'; end if;
  if exists (select 1 from latent_ops.engines e join pg_temp.latent_simulation_review_map m using(engine_id)
    where e.dataset_key='phase4_development')
    or exists (select 1 from latent_ops.alerts a join pg_temp.latent_simulation_review_map m on a.alert_id=m.simulation_id
      where a.dataset_key='phase4_development')
    then raise exception 'Target already contains linked rows; review instead of overwriting'; end if;
  if (select count(*) from latent_ops.account_authorizations a
    join latent_ops.engineers e using(dataset_key,staff_id)
    where a.dataset_key='phase4_development' and a.revoked_at is null
      and ((a.staff_id='TEST-ENG-001' and a.role='engineer' and e.directory_role='engineer')
        or (a.staff_id='TEST-SUP-001' and a.role='supervisor' and e.directory_role='supervisor')))<>2
    then raise exception 'Expected two approved simulation accounts'; end if;
end
$review$;

insert into latent_ops.engines(dataset_key,engine_id,operational_identity)
select distinct 'phase4_development',engine_id,'fictional' from pg_temp.latent_simulation_review_map;
insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at,flight)
select 'phase4_development',m.simulation_id,a.engine_id,a.title,a.primary_category,a.priority,a.created_at,a.flight
from pg_temp.latent_simulation_review_map m
join latent_ops.alerts a on (a.dataset_key,a.alert_id)=('latent_synthetic_v1',m.source_id);
insert into latent_ops.investigations(dataset_key,alert_id,status)
select 'phase4_development',simulation_id,'open' from pg_temp.latent_simulation_review_map;
insert into latent_ops.lifecycle_test_authorizations(dataset_key,alert_id,staff_id,auth_user_id,approval_reference)
select a.dataset_key,m.simulation_id,a.staff_id,a.auth_user_id,'University simulation overlay review'
from pg_temp.latent_simulation_review_map m cross join latent_ops.account_authorizations a
where a.dataset_key='phase4_development' and a.revoked_at is null
  and ((a.staff_id='TEST-ENG-001' and a.role='engineer') or (a.staff_id='TEST-SUP-001' and a.role='supervisor'));

-- Verify constraints and seed shape before rolling back the review transaction.
insert into latent_ops.simulation_case_mappings(target_dataset,source_dataset,source_alert_id,simulation_alert_id,engine_id)
select 'phase4_development','latent_synthetic_v1',source_id,simulation_id,engine_id
from pg_temp.latent_simulation_review_map;
set constraints all immediate;
do $review$
begin
  if (select count(*) from latent_ops.investigations i join pg_temp.latent_simulation_review_map m on i.alert_id=m.simulation_id
    where i.dataset_key='phase4_development' and i.status='open' and i.lifecycle_revision=0)<>11
    or (select count(*) from latent_ops.lifecycle_test_authorizations a join pg_temp.latent_simulation_review_map m on a.alert_id=m.simulation_id
      where a.dataset_key='phase4_development' and a.revoked_at is null)<>22
    then raise exception 'Unexpected linked seed state'; end if;
  if exists (select 1 from latent_ops.evidence_observations o join pg_temp.latent_simulation_review_map m on o.alert_id=m.simulation_id
    where o.dataset_key='phase4_development') then raise exception 'Simulation evidence must remain in V1'; end if;
end
$review$;

-- Fictional directory identities are organization-controlled, never real credentials.
-- Assignment still requires owner-provisioned Auth links and case enrollment.
insert into latent_ops.engineers(dataset_key,staff_id,display_name,directory_role,organization_email)
values ('phase4_development','SIM-ENG-002','Maya Chen','engineer','maya.chen@latent.example'),
       ('phase4_development','SIM-ENG-003','Omar Haddad','engineer','omar.haddad@latent.example'),
       ('phase4_development','SIM-ENG-004','Nora Patel','engineer','nora.patel@latent.example');
insert into latent_ops.engineer_profiles(dataset_key,staff_id,availability)
values ('phase4_development','SIM-ENG-002','available'),
       ('phase4_development','SIM-ENG-003','available'),
       ('phase4_development','SIM-ENG-004','busy');
create table latent_ops.simulation_specialties (
  dataset_key text not null check (dataset_key = 'phase4_development'),
  staff_id text not null,
  category latent_ops.symptom not null check (category <> 'unclassified'),
  primary key (dataset_key,staff_id,category),
  foreign key (dataset_key,staff_id) references latent_ops.engineers(dataset_key,staff_id)
);
alter table latent_ops.simulation_specialties enable row level security;
revoke all on latent_ops.simulation_specialties from public, anon, authenticated, service_role;
insert into latent_ops.simulation_specialties values
  ('phase4_development','TEST-ENG-001','thermal'),('phase4_development','TEST-ENG-001','vibration'),
  ('phase4_development','SIM-ENG-002','thermal'),('phase4_development','SIM-ENG-002','performance'),
  ('phase4_development','SIM-ENG-003','pressure'),('phase4_development','SIM-ENG-003','vibration'),
  ('phase4_development','SIM-ENG-004','thermal'),('phase4_development','SIM-ENG-004','pressure');
-- Source evidence read grants are explicit and account-bound.
insert into latent_ops.training_read_grants(dataset_key,staff_id,auth_user_id,approval_reference)
select a.dataset_key,a.staff_id,a.auth_user_id,'University simulation V1 evidence'
from latent_ops.account_authorizations a where a.dataset_key='phase4_development'
  and a.staff_id in ('TEST-ENG-001','TEST-SUP-001') and a.revoked_at is null
on conflict do nothing;

create or replace function public.latent_phase4_workspace_read(p_token_hash text, p_dataset text, p_training boolean, p_case_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  payload jsonb := latent_ops.latent_phase4_workspace_read(p_token_hash,p_dataset,p_training,p_case_id);
  account_id uuid;
  staff text;
  visible_cases jsonb;
  visible_engines jsonb;
begin
  if p_training is true or payload->>'status' is distinct from 'available' then return payload; end if;
  select s.evaluator_id,a.staff_id into account_id,staff
    from public.latent_evaluator_sessions s join latent_ops.account_authorizations a on a.auth_user_id = s.evaluator_id
    where s.token_hash = p_token_hash and a.dataset_key = p_dataset;
  select coalesce(jsonb_agg(case when exists (
      select 1 from latent_ops.simulation_case_mappings m
      where (m.target_dataset,m.simulation_alert_id)=(p_dataset,c->>'id'))
      then c || jsonb_build_object('sourceAlertId',(
        select m.source_alert_id from latent_ops.simulation_case_mappings m
        where (m.target_dataset,m.simulation_alert_id)=(p_dataset,c->>'id')))
      else c end order by sort),'[]') into visible_cases
    from jsonb_array_elements(payload->'cases') with ordinality x(c,sort)
    where c->>'id' not like 'LIFE-TEST-%' or latent_ops.lifecycle_enrolled(p_dataset,c->>'id',staff,account_id);
  if p_case_id is not null and visible_cases = '[]' then return jsonb_build_object('status','not_found'); end if;
  select coalesce(jsonb_agg(e order by sort),'[]') into visible_engines
    from jsonb_array_elements(payload->'engines') with ordinality x(e,sort)
    where e->>'id' not like 'LIFE-TEST-%' or exists (
      select 1 from jsonb_array_elements(visible_cases) c where c->>'engineId' = e->>'id');
  return payload || jsonb_build_object('cases',visible_cases,'engines',visible_engines);
end;
$$;
revoke all on function public.latent_phase4_workspace_read(text,text,boolean,text) from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_workspace_read(text,text,boolean,text) to service_role;

create or replace function public.latent_phase4_lifecycle_availability(
  p_token_hash text, p_dataset text, p_case_id text, p_expected_staff text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  payload jsonb := public.latent_phase4_investigation_lifecycle(p_token_hash,p_dataset,p_case_id,p_expected_staff);
  candidates jsonb;
  recommendations jsonb;
begin
  if payload->>'status' is distinct from 'available' then return payload; end if;
  select coalesce(jsonb_agg(c.candidate || jsonb_build_object('availability',p.availability) order by c.position),'[]'::jsonb)
    into candidates
    from jsonb_array_elements(payload->'candidates') with ordinality c(candidate,position)
    left join latent_ops.engineer_profiles p on (p.dataset_key,p.staff_id) = (p_dataset,c.candidate->>'staffId');
  payload := jsonb_set(payload,'{candidates}',candidates);
  if p_dataset='phase4_development' and p_case_id like 'LIFE-TEST-%'
    and (payload->'actions') ? 'assign' then
    select coalesce(jsonb_agg(jsonb_build_object('staffId',r.staff_id,'specialty',r.category,
      'activeCases',r.active_cases,'relevantCompletions',r.relevant_completions)
      order by r.relevant_completions desc,r.active_cases,r.staff_id),'[]'::jsonb)
      into recommendations from (
        select e.staff_id, s.category,
          (select count(distinct m.alert_id) from latent_ops.investigation_members m
            join latent_ops.investigations i using (dataset_key,alert_id)
            where m.dataset_key=p_dataset and m.staff_id=e.staff_id
              and m.alert_id like 'LIFE-TEST-%' and i.status='in_progress') as active_cases,
          (select count(distinct x.alert_id) from latent_ops.completion_snapshots x
            join latent_ops.simulation_case_mappings map on
              (map.target_dataset,map.simulation_alert_id)=(x.dataset_key,x.alert_id)
            join latent_ops.alerts related on
              (related.dataset_key,related.alert_id)=(x.dataset_key,x.alert_id)
            where x.dataset_key=p_dataset and related.primary_category=s.category
              and x.team @> jsonb_build_array(jsonb_build_object('staff_id',e.staff_id))) as relevant_completions
        from jsonb_array_elements(candidates) c
        join latent_ops.engineers e on (e.dataset_key,e.staff_id)=(p_dataset,c->>'staffId')
        join latent_ops.simulation_specialties s on (s.dataset_key,s.staff_id)=(e.dataset_key,e.staff_id)
        join latent_ops.alerts a on (a.dataset_key,a.alert_id)=(p_dataset,p_case_id)
        where e.directory_role='engineer' and s.category=a.primary_category
          and c->>'availability'='available'
        order by relevant_completions desc,active_cases,e.staff_id limit 3
      ) r;
    payload := payload || jsonb_build_object('simulationRecommendations',recommendations);
  end if;
  return payload;
end;
$$;
revoke all on function public.latent_phase4_lifecycle_availability(text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_lifecycle_availability(text,text,text,text) to service_role;

create or replace function public.latent_phase4_simulation_notifications(
  p_token_hash text, p_dataset text, p_expected_staff text, p_mark_read text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  account_id uuid;
begin
  if p_dataset is distinct from 'phase4_development' then return jsonb_build_object('status','not_found'); end if;
  select * into subject from latent_ops.phase4_subject(p_token_hash,p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status',subject.state); end if;
  if subject.staff_id is distinct from p_expected_staff then return jsonb_build_object('status','identity_changed'); end if;
  select s.evaluator_id into account_id from public.latent_evaluator_sessions s where s.token_hash = p_token_hash;

  if p_mark_read is not null then
    if not exists (
      select 1 from latent_ops.phase4_notification_rows(p_dataset,subject.staff_id,subject.org_role,account_id,p_mark_read) i
      join latent_ops.alerts a on (a.dataset_key,a.alert_id) = (p_dataset,i.case_id)
      join latent_ops.engines e on (e.dataset_key,e.engine_id) = (p_dataset,a.engine_id)
      where i.synthetic_test and e.operational_identity = 'fictional'
        and (not exists (select 1 from latent_ops.engines v
          where (v.dataset_key,v.engine_id) = ('latent_synthetic_v1',a.engine_id))
          or exists (select 1 from latent_ops.simulation_case_mappings m
            where (m.target_dataset,m.simulation_alert_id,m.engine_id) = (p_dataset,i.case_id,a.engine_id)))
    ) then return jsonb_build_object('status','not_found'); end if;
    return public.latent_phase4_notifications(p_token_hash,p_dataset,p_expected_staff,p_mark_read);
  end if;

  return (with inbox as materialized (
    select i.* from latent_ops.phase4_notification_rows(p_dataset,subject.staff_id,subject.org_role,account_id,null) i
    join latent_ops.alerts a on (a.dataset_key,a.alert_id) = (p_dataset,i.case_id)
    join latent_ops.engines e on (e.dataset_key,e.engine_id) = (p_dataset,a.engine_id)
    where i.synthetic_test and e.operational_identity = 'fictional'
      and (not exists (select 1 from latent_ops.engines v
        where (v.dataset_key,v.engine_id) = ('latent_synthetic_v1',a.engine_id))
        or exists (select 1 from latent_ops.simulation_case_mappings m
          where (m.target_dataset,m.simulation_alert_id,m.engine_id) = (p_dataset,i.case_id,a.engine_id)))
  )
  select jsonb_build_object('status','available','unread',(select count(*) from inbox where read_at is null),
    'items',coalesce(jsonb_agg(jsonb_build_object(
      'id',i.id,'kind',i.kind,'createdAt',i.created_at,'readAt',i.read_at,
      'alertId',case when i.case_title is not null then i.case_id end,'title',i.case_title,
      'actorName',i.actor_name,'deadlineAt',i.deadline_at,'syntheticTest',true)
      order by i.read_at is not null,i.created_at desc,i.id),'[]'))
  from (select * from inbox order by read_at is not null,created_at desc,id limit 40) i);
end;
$$;
revoke all on function public.latent_phase4_simulation_notifications(text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_simulation_notifications(text,text,text,text) to service_role;

-- The source V1 rows, FD001 mappings and historical completions are untouched.
commit;
