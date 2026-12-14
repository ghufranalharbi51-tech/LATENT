-- Phase 4 only. Opt-in V1 access is separate from the professional identity grant.
begin;
create table latent_ops.training_read_grants (
  dataset_key text not null,
  staff_id text not null,
  auth_user_id uuid not null,
  approved_at timestamptz not null default now(),
  approval_reference text not null check (btrim(approval_reference) <> ''),
  revoked_at timestamptz check (revoked_at >= approved_at),
  primary key (dataset_key, staff_id, auth_user_id),
  foreign key (dataset_key, staff_id, auth_user_id)
    references latent_ops.account_authorizations(dataset_key, staff_id, auth_user_id)
);
alter table latent_ops.training_read_grants enable row level security;
revoke all on latent_ops.training_read_grants from public, anon, authenticated, service_role;

create function public.latent_phase4_workspace_read(p_token_hash text, p_dataset text, p_training boolean, p_case_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  scope_key text := p_dataset;
  source latent_ops.datasets%rowtype;
  account_id uuid;
  result jsonb;
begin
  select * into subject from latent_ops.phase4_subject(p_token_hash, p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status', subject.state); end if;
  if p_training is true then
    select evaluator_id into account_id from public.latent_evaluator_sessions where token_hash = p_token_hash;
    perform 1 from latent_ops.training_read_grants g
      where (g.dataset_key, g.staff_id, g.auth_user_id) = (p_dataset, subject.staff_id, account_id)
        and g.revoked_at is null and g.approved_at <= clock_timestamp()
      for share;
    if not found then return jsonb_build_object('status', 'forbidden'); end if;
    scope_key := 'latent_synthetic_v1';
  end if;
  select * into source from latent_ops.datasets where key = scope_key;
  if not found or (p_training is true and (
    source.kind <> 'synthetic_training' or source.source_digest is distinct from
      'bb14fc6ae62442042d848e72424c9f7ebb8ab01e640371231cb46e228896a074'
  )) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  -- Case facts use current access. A former participant can read their own
  -- immutable completion and inspection without receiving current case evidence.
  with candidate as (
    select a.*,
      p_training is true or subject.org_role in ('supervisor','reviewer') or exists (
        select 1 from latent_ops.investigation_members m
        where (m.dataset_key,m.alert_id,m.staff_id) = (scope_key,a.alert_id,subject.staff_id)
      ) as current_access
    from latent_ops.alerts a where a.dataset_key = scope_key
      and (p_case_id is null or a.alert_id = p_case_id)
  ), snapshots as (
    select s.*, i.recorded_by, i.recorded_at, i.finding, i.root_cause, i.action, i.verification
    from latent_ops.completion_snapshots s
    join latent_ops.inspections i using (dataset_key,alert_id,inspection_no)
    join candidate c using (dataset_key,alert_id)
    where c.current_access or s.team @> jsonb_build_array(jsonb_build_object('staff_id',subject.staff_id))
  ), visible as (
    select c.*, i.status, i.assigned_at, i.inspection_no
    from candidate c left join latent_ops.investigations i using (dataset_key,alert_id)
    where c.current_access or exists(select 1 from snapshots s where s.alert_id = c.alert_id)
  )
  select jsonb_build_object(
    'status','available',
    'provenance',jsonb_build_object('kind',source.kind,'datasetKey',scope_key,'version',source.version,
      'snapshotAt',source.snapshot_at,'sourceDigest',source.source_digest),
    'engines',(select coalesce(jsonb_agg(jsonb_build_object('id',e.engine_id,'identity',e.operational_identity,
      'benchmark',case when m.unit_id is not null then jsonb_build_object(
        'datasetId',m.source_dataset,'archiveSha256',m.archive_sha256,'subset',m.subset,'split',m.split,
        'unitId',m.unit_id,'verificationReference',m.verification_reference) end) order by e.engine_id),'[]')
      from latent_ops.engines e left join latent_ops.benchmark_mappings m using(dataset_key,engine_id)
      where e.dataset_key = scope_key),
    'cases',coalesce(jsonb_agg(jsonb_build_object(
      'id',v.alert_id, 'engineId',v.engine_id,'title',v.title,'category',v.primary_category,
      'priority',v.priority,'createdAt',v.created_at,'flight',v.flight,'currentRead',v.current_access,
      'status',case when not v.current_access then 'closed' else coalesce(v.status,'open')::text end,
      'assignedAt',case when v.current_access then v.assigned_at end,
      'deadline',case when v.current_access then v.assignment_deadline end,
      'currentInspection',case when v.current_access then v.inspection_no end,
      'team',case when v.current_access then (select coalesce(jsonb_agg(jsonb_build_object(
        'staffId',m.staff_id,'displayName',e.display_name,'role',m.role,'joinedAt',m.joined_at)
        order by m.role,m.joined_at,m.staff_id),'[]')
        from latent_ops.investigation_members m join latent_ops.engineers e using(dataset_key,staff_id)
        where (m.dataset_key,m.alert_id) = (scope_key,v.alert_id)) else '[]'::jsonb end,
      'observations',case when v.current_access then (select coalesce(jsonb_agg(jsonb_build_object(
        'id',o.evidence_id,'sensor',o.sensor,'unit',o.unit,'value',o.value,'limit',o.example_limit,
        'flight',o.flight,'at',o.observed_at,'kind',o.sample_kind) order by o.flight,o.observed_at,o.evidence_id),'[]')
        from latent_ops.evidence_observations o where (o.dataset_key,o.alert_id) = (scope_key,v.alert_id))
        else '[]'::jsonb end,
      'completions',(select coalesce(jsonb_agg(jsonb_build_object(
        'number',s.inspection_no,'completedAt',s.completed_at,'assignedAt',s.assigned_at,
        'finding',s.finding,'verification',s.verification,'rootCause',s.root_cause,'action',s.action,
        'recordedAt',s.recorded_at,'recordedBy',s.recorded_by,'leadId',s.lead_staff_id,
        'team',(select jsonb_agg(jsonb_build_object('staffId',t->>'staff_id','displayName',t->>'display_name',
          'role',t->>'role','joinedAt',t->>'joined_at') order by ord)
          from jsonb_array_elements(s.team) with ordinality as team(t,ord))
        ) order by s.completed_at,s.inspection_no),'[]') from snapshots s where s.alert_id = v.alert_id),
      'activity',case when v.current_access then (select coalesce(jsonb_agg(jsonb_build_object(
        'id',x.event_id,'kind',x.kind,'origin',x.origin,'at',x.occurred_at,
        'actorId',x.actor_staff_id,'actorName',e.display_name,'subjectId',x.subject_staff_id)
        order by x.occurred_at,x.event_id),'[]')
        from latent_ops.activity_events x left join latent_ops.engineers e on
          (e.dataset_key,e.staff_id) = (x.dataset_key,x.actor_staff_id)
        where (x.dataset_key,x.alert_id) = (scope_key,v.alert_id)) else '[]'::jsonb end
    ) order by v.created_at desc,v.alert_id),'[]')
  ) into result from visible v;

  if p_case_id is not null and jsonb_array_length(result->'cases') = 0 then
    return jsonb_build_object('status','not_found');
  end if;
  return result;
end;
$$;
revoke all on function public.latent_phase4_workspace_read(text,text,boolean,text) from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_workspace_read(text,text,boolean,text) to service_role;
commit;
