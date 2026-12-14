begin;

-- Deferred checks run at commit under the RPC caller. Keep the original check
-- privileged without granting that caller direct access to operational tables.
alter function latent_ops.check_case_team() security definer;

alter table latent_ops.investigations add column lifecycle_revision integer not null default 0 check (lifecycle_revision >= 0);
alter table latent_ops.inspections add column evidence_reference text
  check (evidence_reference is null or length(btrim(evidence_reference)) between 1 and 240);
alter table latent_ops.activity_events
  add column operation_id uuid,
  add column command_sha256 bytea,
  add column case_revision integer,
  add column lifecycle_details jsonb,
  add constraint authenticated_lifecycle_audit check (
    (operation_id is null and command_sha256 is null and case_revision is null and lifecycle_details is null)
    or (operation_id is not null and command_sha256 is not null and octet_length(command_sha256) = 32
      and case_revision is not null and case_revision > 0 and lifecycle_details is not null
      and jsonb_typeof(lifecycle_details) = 'object' and origin = 'authenticated_activity'));
create unique index lifecycle_operation_receipt
  on latent_ops.activity_events(dataset_key, alert_id, actor_user_id, operation_id) where operation_id is not null;
create unique index lifecycle_case_revision
  on latent_ops.activity_events(dataset_key, alert_id, case_revision) where case_revision is not null;

create table latent_ops.lifecycle_test_authorizations (
  dataset_key text,
  alert_id text check (alert_id like 'LIFE-TEST-%'),
  staff_id text,
  auth_user_id uuid not null,
  approved_at timestamptz not null default now(),
  approval_reference text not null check (btrim(approval_reference) <> ''),
  revoked_at timestamptz check (revoked_at >= approved_at),
  primary key (dataset_key, alert_id, staff_id),
  foreign key (dataset_key, alert_id) references latent_ops.alerts,
  foreign key (dataset_key, staff_id, auth_user_id) references latent_ops.account_authorizations(dataset_key, staff_id, auth_user_id)
);
alter table latent_ops.lifecycle_test_authorizations enable row level security;
revoke all on latent_ops.lifecycle_test_authorizations from public, anon, authenticated, service_role;

create function latent_ops.lifecycle_enrolled(p_dataset text, p_case text, p_staff text, p_account uuid)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform 1 from latent_ops.lifecycle_test_authorizations t
    where (t.dataset_key,t.alert_id,t.staff_id,t.auth_user_id) = (p_dataset,p_case,p_staff,p_account)
      and t.revoked_at is null and t.approved_at <= clock_timestamp() for share;
  return found;
end;
$$;

-- Scope test case visibility before it reaches any of the shared workspaces.
alter function public.latent_phase4_workspace_read(text,text,boolean,text) set schema latent_ops;
revoke all on function latent_ops.latent_phase4_workspace_read(text,text,boolean,text)
  from public, anon, authenticated, service_role;
create function public.latent_phase4_workspace_read(p_token_hash text, p_dataset text, p_training boolean, p_case_id text default null)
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
  select coalesce(jsonb_agg(c order by sort),'[]') into visible_cases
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
revoke all on function public.latent_phase4_workspace_read(text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.latent_phase4_workspace_read(text,text,boolean,text) to service_role;

-- The earlier case-access endpoint observes the same test enrollment boundary.
alter function public.latent_phase4_case_access(text,text,text) set schema latent_ops;
revoke all on function latent_ops.latent_phase4_case_access(text,text,text) from public, anon, authenticated, service_role;
create function public.latent_phase4_case_access(p_token_hash text, p_dataset text, p_case_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := latent_ops.latent_phase4_case_access(p_token_hash,p_dataset,p_case_id);
  account_id uuid;
  staff text;
begin
  if p_case_id like 'LIFE-TEST-%' and result->>'status' = 'authorized' then
    select s.evaluator_id,a.staff_id into account_id,staff
      from public.latent_evaluator_sessions s join latent_ops.account_authorizations a on a.auth_user_id = s.evaluator_id
      where s.token_hash = p_token_hash and a.dataset_key = p_dataset;
    if not latent_ops.lifecycle_enrolled(p_dataset,p_case_id,staff,account_id) then
      return jsonb_build_object('status','not_found');
    end if;
  end if;
  return result;
end;
$$;
revoke all on function public.latent_phase4_case_access(text,text,text) from public, anon, authenticated;
grant execute on function public.latent_phase4_case_access(text,text,text) to service_role;

create function latent_ops.can_read_lifecycle_test(p_dataset text, p_case text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_case not like 'LIFE-TEST-%' or exists (
    select 1 from latent_ops.lifecycle_test_authorizations t
    where (t.dataset_key,t.alert_id,t.staff_id,t.auth_user_id) =
      (p_dataset,p_case,latent_ops.my_staff_id(p_dataset),auth.uid())
      and t.revoked_at is null and t.approved_at <= now())
$$;
revoke all on function latent_ops.can_read_lifecycle_test(text,text) from public, anon, authenticated, service_role;
grant execute on function latent_ops.can_read_lifecycle_test(text,text) to authenticated;
create policy lifecycle_alert_scope on latent_ops.alerts as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));
create policy lifecycle_engine_scope on latent_ops.engines as restrictive for select to authenticated
  using (engine_id not like 'LIFE-TEST-%' or exists (
    select 1 from latent_ops.alerts a where (a.dataset_key,a.engine_id) = (engines.dataset_key,engines.engine_id)));
create policy lifecycle_case_scope on latent_ops.investigations as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));
create policy lifecycle_team_scope on latent_ops.investigation_members as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));
create policy lifecycle_inspection_scope on latent_ops.inspections as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));
create policy lifecycle_completion_scope on latent_ops.completion_snapshots as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));
create policy lifecycle_activity_scope on latent_ops.activity_events as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));
create policy lifecycle_evidence_scope on latent_ops.evidence_observations as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));

create function latent_ops.lifecycle_eligible(p_dataset text, p_case text, p_staff text, p_category latent_ops.symptom)
returns boolean language plpgsql set search_path = '' as $$
declare
  account_id uuid;
begin
  select a.auth_user_id into account_id
    from latent_ops.account_authorizations a join auth.users u on u.id = a.auth_user_id
    where (a.dataset_key,a.staff_id) = (p_dataset,p_staff)
      and a.role in ('engineer','supervisor') and a.revoked_at is null and a.authorized_at <= clock_timestamp()
      and (to_jsonb(u)->>'deleted_at') is null
      and coalesce((to_jsonb(u)->>'banned_until')::timestamptz <= clock_timestamp(), true)
    for share of a, u;
  if not found then return false; end if;
  if p_case like 'LIFE-TEST-%' then
    return latent_ops.lifecycle_enrolled(p_dataset,p_case,p_staff,account_id);
  end if;
  perform 1 from latent_ops.engineer_qualifications q
    where (q.dataset_key,q.staff_id,q.category) = (p_dataset,p_staff,p_category)
      and q.verified_at <= clock_timestamp() and nullif(btrim(q.authority_reference),'') is not null for share;
  return found;
end;
$$;

create function latent_ops.lifecycle_team(p_dataset text, p_case text)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'staffId',m.staff_id,'displayName',e.display_name,'role',m.role,'joinedAt',m.joined_at)
    order by m.role,m.staff_id),'[]')
  from latent_ops.investigation_members m join latent_ops.engineers e using (dataset_key,staff_id)
  where (m.dataset_key,m.alert_id) = (p_dataset,p_case);
$$;

create function public.latent_phase4_investigation_lifecycle(
  p_token_hash text, p_dataset text, p_case_id text, p_expected_staff text,
  p_revision integer default null, p_operation_id uuid default null, p_command jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  case_row latent_ops.investigations%rowtype;
  receipt latent_ops.activity_events%rowtype;
  category latent_ops.symptom;
  account_id uuid;
  actor_role latent_ops.team_role;
  target_role latent_ops.team_role;
  actor_lead boolean;
  supervisor boolean;
  actions text[] := '{}';
  kind text := p_command->>'kind';
  target text := p_command->>'targetStaffId';
  finding text := p_command->>'finding';
  verification text := p_command->>'verification';
  evidence text := nullif(btrim(p_command->>'evidenceReference'),'');
  root_cause text := nullif(btrim(p_command->>'rootCause'),'');
  maintenance_action text := nullif(btrim(p_command->>'maintenanceAction'),'');
  is_test boolean := p_case_id like 'LIFE-TEST-%';
  reading boolean := p_revision is null and p_operation_id is null and p_command is null;
  latest integer;
  inspection_number integer;
  before_team jsonb;
  before_status latent_ops.case_status;
  before_inspection integer;
  event_time timestamptz;
  digest bytea;
  allowed_keys text[];
  event_kind text;
begin
  if p_case_id is null or p_case_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
    return jsonb_build_object('status','invalid');
  end if;
  if not exists(select 1 from latent_ops.datasets d where d.key = p_dataset and d.kind = 'operational') then
    return jsonb_build_object('status','not_found');
  end if;
  select * into subject from latent_ops.phase4_subject(p_token_hash,p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status',subject.state); end if;
  if subject.staff_id is distinct from p_expected_staff then return jsonb_build_object('status','identity_changed'); end if;
  select evaluator_id into account_id from public.latent_evaluator_sessions where token_hash = p_token_hash;
  if is_test and not latent_ops.lifecycle_enrolled(p_dataset,p_case_id,subject.staff_id,account_id) then
    return jsonb_build_object('status','not_found');
  end if;

  if reading then
    select * into case_row from latent_ops.investigations i
      where (i.dataset_key,i.alert_id) = (p_dataset,p_case_id) for share;
  else
    select * into case_row from latent_ops.investigations i
      where (i.dataset_key,i.alert_id) = (p_dataset,p_case_id) for update;
  end if;
  if case_row.alert_id is null then return jsonb_build_object('status','not_found'); end if;

  if not reading then
    if p_revision is null or p_revision < 0 or p_operation_id is null or p_command is null
        or jsonb_typeof(p_command) <> 'object' or octet_length(p_command::text) > 7800 then
      return jsonb_build_object('status','invalid');
    end if;
    digest := sha256(convert_to(jsonb_build_array(p_revision,p_command)::text,'UTF8'));
    select * into receipt from latent_ops.activity_events e where
      (e.dataset_key,e.alert_id,e.actor_user_id,e.operation_id) = (p_dataset,p_case_id,account_id,p_operation_id);
    if found then
      if receipt.command_sha256 <> digest then return jsonb_build_object('status','conflict'); end if;
      return jsonb_build_object('status','saved','revision',receipt.case_revision);
    end if;
  end if;

  select m.role into actor_role from latent_ops.investigation_members m
    where (m.dataset_key,m.alert_id,m.staff_id) = (p_dataset,p_case_id,subject.staff_id);
  supervisor := subject.org_role = 'supervisor';
  if actor_role is null and subject.org_role not in ('supervisor','reviewer') then
    return jsonb_build_object('status','not_found');
  end if;
  select a.primary_category into category from latent_ops.alerts a
    where (a.dataset_key,a.alert_id) = (p_dataset,p_case_id);
  actor_lead := coalesce(actor_role = 'lead', false)
    and latent_ops.lifecycle_eligible(p_dataset,p_case_id,subject.staff_id,category);
  if actor_lead and case_row.status = 'in_progress' then
    select max(i.inspection_no) into latest from latent_ops.inspections i
      where (i.dataset_key,i.alert_id,i.recorded_by) = (p_dataset,p_case_id,subject.staff_id)
        and i.recorded_at >= case_row.assigned_at
        and not exists(select 1 from latent_ops.completion_snapshots s
          where (s.dataset_key,s.alert_id,s.inspection_no) = (i.dataset_key,i.alert_id,i.inspection_no));
    actions := array['record_inspection'] || case when latest is not null then array['close'] else '{}'::text[] end;
  end if;
  if case_row.status = 'open' and supervisor then actions := array['assign']; end if;
  if case_row.status = 'in_progress' and (supervisor or actor_lead) then
    actions := actions || array['transfer_lead','add_collaborator','remove_collaborator'];
  end if;
  if case_row.status = 'closed' and supervisor then actions := array['reopen']; end if;

  if reading then
    return jsonb_build_object('status','available','revision',case_row.lifecycle_revision,'actions',to_jsonb(actions),
      'candidates',case when actions && array['assign','transfer_lead','add_collaborator'] then (
        select coalesce(jsonb_agg(jsonb_build_object('staffId',e.staff_id,'name',e.display_name) order by e.display_name,e.staff_id),'[]')
        from latent_ops.engineers e where e.dataset_key = p_dataset
          and e.staff_id is distinct from (select m.staff_id from latent_ops.investigation_members m
            where (m.dataset_key,m.alert_id,m.role) = (p_dataset,p_case_id,'lead'))
          and latent_ops.lifecycle_eligible(p_dataset,p_case_id,e.staff_id,category)
      ) else '[]'::jsonb end,
      'inspections',(select coalesce(jsonb_agg(jsonb_build_object('number',i.inspection_no,'recordedAt',i.recorded_at,
        'recordedBy',e.display_name,'finding',i.finding,'verification',i.verification,'rootCause',i.root_cause,
        'maintenanceAction',i.action,'evidenceReference',i.evidence_reference) order by i.inspection_no desc),'[]')
        from latent_ops.inspections i join latent_ops.engineers e on (i.dataset_key,i.recorded_by) = (e.dataset_key,e.staff_id)
        where (i.dataset_key,i.alert_id) = (p_dataset,p_case_id)));
  end if;

  if p_revision <> case_row.lifecycle_revision then return jsonb_build_object('status','conflict'); end if;
  if jsonb_typeof(p_command->'kind') is distinct from 'string'
      or kind not in ('assign','transfer_lead','add_collaborator','remove_collaborator','record_inspection','close','reopen') then
    return jsonb_build_object('status','invalid');
  end if;
  if not (kind = any(actions)) then return jsonb_build_object('status','forbidden'); end if;
  allowed_keys := case
    when kind in ('assign','transfer_lead','add_collaborator','remove_collaborator') then array['kind','targetStaffId']
    when kind = 'record_inspection' then array['kind','finding','verification','evidenceReference','rootCause','maintenanceAction']
    else array['kind'] end;
  if (p_command - allowed_keys) <> '{}' or exists(select 1 from jsonb_each(p_command) f where jsonb_typeof(f.value) <> 'string') then
    return jsonb_build_object('status','invalid');
  end if;
  if kind in ('assign','transfer_lead','add_collaborator','remove_collaborator') then
    if target is null or target !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then return jsonb_build_object('status','invalid'); end if;
    select m.role into target_role from latent_ops.investigation_members m
      where (m.dataset_key,m.alert_id,m.staff_id) = (p_dataset,p_case_id,target);
    if (kind = 'remove_collaborator' and target_role is distinct from 'collaborator')
       or (kind = 'transfer_lead' and target_role = 'lead')
       or (kind = 'add_collaborator' and target_role is not null) then return jsonb_build_object('status','conflict'); end if;
    if kind <> 'remove_collaborator' and not latent_ops.lifecycle_eligible(p_dataset,p_case_id,target,category) then
      return jsonb_build_object('status','ineligible');
    end if;
  end if;
  if kind = 'record_inspection' then
    if finding is null or finding not in ('confirmed_fault','false_alarm','unsure','symptom_not_reproduced','further_inspection_required')
       or verification is null or verification not in ('verified','not_verified')
       or (verification = 'verified' and evidence is null)
       or (finding in ('confirmed_fault','false_alarm') and verification <> 'verified')
       or (root_cause is not null and finding <> 'confirmed_fault')
       or (is_test and (verification = 'verified' or root_cause is not null))
       or coalesce(length(evidence),0) > 240 or coalesce(length(root_cause),0) > 480
       or coalesce(length(maintenance_action),0) > 800
       or concat(evidence,root_cause,maintenance_action) ~ '[[:cntrl:]]' then
      return jsonb_build_object('status','invalid_inspection');
    end if;
  end if;

  event_time := clock_timestamp();
  before_status := case_row.status;
  before_inspection := case_row.inspection_no;
  before_team := latent_ops.lifecycle_team(p_dataset,p_case_id);
  event_kind := case kind
    when 'assign' then 'ownership_assigned' when 'transfer_lead' then 'lead_transferred'
    when 'add_collaborator' then 'collaborator_added' when 'remove_collaborator' then 'collaborator_removed'
    when 'record_inspection' then 'inspection_recorded' when 'close' then 'case_closed'
    when 'reopen' then 'case_reopened' end;
  case kind
    when 'assign' then
      case_row.status := 'in_progress';
      case_row.assigned_at := event_time;
      insert into latent_ops.investigation_members values(p_dataset,p_case_id,target,'lead',event_time);
    when 'transfer_lead' then
      delete from latent_ops.investigation_members m
        where (m.dataset_key,m.alert_id,m.role) = (p_dataset,p_case_id,'lead');
      insert into latent_ops.investigation_members values(p_dataset,p_case_id,target,'lead',event_time)
        on conflict (dataset_key,alert_id,staff_id) do update set role = 'lead';
    when 'add_collaborator' then
      insert into latent_ops.investigation_members values(p_dataset,p_case_id,target,'collaborator',event_time);
    when 'remove_collaborator' then
      delete from latent_ops.investigation_members m
        where (m.dataset_key,m.alert_id,m.staff_id) = (p_dataset,p_case_id,target);
    when 'record_inspection' then
      select coalesce(max(i.inspection_no),0) + 1 into inspection_number from latent_ops.inspections i
        where (i.dataset_key,i.alert_id) = (p_dataset,p_case_id);
      insert into latent_ops.inspections(dataset_key,alert_id,inspection_no,record_source,recorded_by,recorded_at,
        finding,root_cause,action,verification,evidence_reference)
        values(p_dataset,p_case_id,inspection_number,'operational',subject.staff_id,event_time,
          finding,root_cause,maintenance_action,verification,evidence);
    when 'close' then
      case_row.status := 'closed';
      case_row.closed_at := event_time;
      case_row.inspection_no := latest;
      inspection_number := latest;
    when 'reopen' then
      case_row.status := 'open';
      case_row.assigned_at := null;
      case_row.closed_at := null;
      case_row.inspection_no := null;
  end case;
  update latent_ops.investigations i set status = case_row.status, assigned_at = case_row.assigned_at,
    closed_at = case_row.closed_at, inspection_no = case_row.inspection_no, lifecycle_revision = p_revision + 1
    where (i.dataset_key,i.alert_id) = (p_dataset,p_case_id);
  if kind = 'reopen' then
    delete from latent_ops.investigation_members m where (m.dataset_key,m.alert_id) = (p_dataset,p_case_id);
  end if;
  insert into latent_ops.activity_events(dataset_key,event_id,alert_id,dataset_kind,origin,occurred_at,kind,
    actor_staff_id,actor_user_id,subject_staff_id,operation_id,command_sha256,case_revision,lifecycle_details)
    values(p_dataset,gen_random_uuid()::text,p_case_id,'operational','authenticated_activity',event_time,event_kind,
      subject.staff_id,account_id,target,p_operation_id,digest,p_revision + 1,
      jsonb_build_object('fromStatus',before_status,'toStatus',case_row.status,'fromTeam',before_team,
        'toTeam',latent_ops.lifecycle_team(p_dataset,p_case_id),'priorInspection',before_inspection,'inspection',inspection_number));
  return jsonb_build_object('status','saved','revision',p_revision + 1);
end;
$$;

revoke all on function latent_ops.lifecycle_enrolled(text,text,text,uuid),
  latent_ops.lifecycle_eligible(text,text,text,latent_ops.symptom), latent_ops.lifecycle_team(text,text),
  public.latent_phase4_investigation_lifecycle(text,text,text,text,integer,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_investigation_lifecycle(text,text,text,text,integer,uuid,jsonb) to service_role;

commit;
