-- Optional Phase 4 review controls. Apply only to an isolated Phase 4 database.
begin;

-- The existing lifecycle function determines case access and the exact candidate set.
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
  if p_dataset = 'phase4_development' and p_case_id in ('LIFE-TEST-001','LIFE-TEST-002','LIFE-TEST-003')
    and (payload->'actions') ? 'assign' then
    -- Fictional exercise specialties. The operational qualification and profile
    -- tables are never populated from these annotations.
    select coalesce(jsonb_agg(jsonb_build_object('staffId',e.staff_id,'specialty',a.primary_category,
      'activeCases', (
        select count(*) from latent_ops.investigation_members m
        join latent_ops.investigations i using (dataset_key,alert_id)
        where m.dataset_key = p_dataset and m.alert_id like 'LIFE-TEST-%' and m.staff_id = e.staff_id
          and i.status = 'in_progress'
      ))),'[]'::jsonb) into recommendations
      from jsonb_array_elements(candidates) c
      join latent_ops.engineers e on (e.dataset_key,e.staff_id) = (p_dataset,c->>'staffId')
      join latent_ops.alerts a on (a.dataset_key,a.alert_id) = (p_dataset,p_case_id)
      where e.directory_role = 'engineer' and e.staff_id = 'TEST-ENG-001'
        and a.primary_category in ('thermal','vibration')
        and c->>'availability' = 'available';
    payload := payload || jsonb_build_object('simulationRecommendations',recommendations);
  end if;
  return payload;
end;
$$;
revoke all on function public.latent_phase4_lifecycle_availability(text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_lifecycle_availability(text,text,text,text) to service_role;

-- Filter the simulation inbox before applying the size limit. Redacted notices
-- retain synthetic provenance without exposing the case ID, title, or actor.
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
        and not exists (select 1 from latent_ops.engines v
          where (v.dataset_key,v.engine_id) = ('latent_synthetic_v1',a.engine_id))
    ) then return jsonb_build_object('status','not_found'); end if;
    return public.latent_phase4_notifications(p_token_hash,p_dataset,p_expected_staff,p_mark_read);
  end if;

  return (with inbox as materialized (
    select i.* from latent_ops.phase4_notification_rows(p_dataset,subject.staff_id,subject.org_role,account_id,null) i
    join latent_ops.alerts a on (a.dataset_key,a.alert_id) = (p_dataset,i.case_id)
    join latent_ops.engines e on (e.dataset_key,e.engine_id) = (p_dataset,a.engine_id)
    where i.synthetic_test and e.operational_identity = 'fictional'
      and not exists (select 1 from latent_ops.engines v
        where (v.dataset_key,v.engine_id) = ('latent_synthetic_v1',a.engine_id))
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

-- A future scheduler can call this as the migration owner. The guard rejects a
-- mixed namespace and prevents concurrent changes to the policy or case list.
create or replace function latent_ops.process_demo_assignment_escalations()
returns integer language plpgsql set search_path = '' as $$
begin
  lock table latent_ops.alerts, latent_ops.escalation_policies, latent_ops.engines in share mode;
  if not exists (
    select 1 from latent_ops.escalation_policies
    where dataset_key = 'phase4_development' and policy_id = 'LIFE-TEST-STAGE5-POLICY'
      and production_approved and high_minutes = 60 and medium_minutes = 120
      and notification_recipient_staff_id = 'TEST-SUP-001'
  ) or exists (
    select 1 from latent_ops.alerts a
    join latent_ops.escalation_policies p using (dataset_key,policy_id)
    join latent_ops.engines e using (dataset_key,engine_id)
    where a.dataset_key = 'phase4_development' and p.production_approved and a.assignment_deadline is not null
      and (p.policy_id <> 'LIFE-TEST-STAGE5-POLICY' or a.alert_id not in ('LIFE-TEST-003','LIFE-TEST-004','LIFE-TEST-005')
        or e.operational_identity <> 'fictional' or exists (
          select 1 from latent_ops.engines v where (v.dataset_key,v.engine_id) = ('latent_synthetic_v1',a.engine_id)))
  ) then
    raise exception 'Only the approved Stage 5 simulation deadlines may be processed' using errcode = '22023';
  end if;
  return latent_ops.process_assignment_escalations('phase4_development',20);
end;
$$;
revoke all on function latent_ops.process_demo_assignment_escalations() from public, anon, authenticated, service_role;

commit;
