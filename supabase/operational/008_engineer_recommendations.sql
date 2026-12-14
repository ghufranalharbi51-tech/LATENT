begin;

create function public.latent_phase4_engineer_recommendations(
  p_token_hash text, p_dataset text, p_case_id text, p_expected_staff text, p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  category latent_ops.symptom;
  suggestions jsonb;
begin
  if p_case_id is null or p_case_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    or p_case_id like 'LIFE-TEST-%' or p_revision is null or p_revision < 0
    or not exists(select 1 from latent_ops.datasets d where d.key = p_dataset and d.kind = 'operational') then
    return jsonb_build_object('status','not_found');
  end if;
  select * into subject from latent_ops.phase4_subject(p_token_hash,p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status',subject.state); end if;
  if subject.staff_id is distinct from p_expected_staff then return jsonb_build_object('status','identity_changed'); end if;
  if subject.org_role <> 'supervisor' then return jsonb_build_object('status','not_found'); end if;

  -- The same case lock used by Stage 4 serializes this read with assignment.
  select a.primary_category into category
    from latent_ops.investigations i
    join latent_ops.alerts a using (dataset_key,alert_id)
    join latent_ops.engines e using (dataset_key,engine_id)
    where (i.dataset_key,i.alert_id) = (p_dataset,p_case_id)
      and i.status = 'open' and i.lifecycle_revision = p_revision and e.operational_identity = 'registered'
    for share of i,a,e;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if category = 'unclassified' then return jsonb_build_object('status','available','recommendations','[]'::jsonb); end if;

  with candidates as materialized (
    select e.staff_id,p.availability,case p.availability when 'available' then 0 when 'busy' then 1 else 2 end as priority
    from latent_ops.engineers e left join latent_ops.engineer_profiles p using (dataset_key,staff_id)
    where e.dataset_key = p_dataset and p.availability is distinct from 'unavailable'
      and latent_ops.lifecycle_eligible(p_dataset,p_case_id,e.staff_id,category)
  ), evidence as (
    select c.*,
      (select count(distinct s.alert_id) from latent_ops.completion_snapshots s
        join latent_ops.alerts a using (dataset_key,alert_id)
        join latent_ops.engines e using (dataset_key,engine_id)
        where s.dataset_key = p_dataset and a.primary_category = category and e.operational_identity = 'registered'
          and s.alert_id not like 'LIFE-TEST-%' and s.completed_at <= statement_timestamp()
          and s.team @> jsonb_build_array(jsonb_build_object('staff_id',c.staff_id))) as completions,
      (select count(*) from latent_ops.investigation_members m
        join latent_ops.investigations i using (dataset_key,alert_id)
        join latent_ops.alerts a using (dataset_key,alert_id)
        join latent_ops.engines e using (dataset_key,engine_id)
        where (m.dataset_key,m.staff_id) = (p_dataset,c.staff_id) and i.status = 'in_progress'
          and m.alert_id not like 'LIFE-TEST-%' and e.operational_identity = 'registered') as workload
    from candidates c
  )
  select coalesce(jsonb_agg(jsonb_build_object('staffId',r.staff_id,'qualification',category,
    'availability',r.availability,'relevantCompletions',r.completions,'activeCases',r.workload)
    order by r.priority,r.completions desc,r.workload,r.staff_id),'[]') into suggestions
  from (select * from evidence order by priority,completions desc,workload,staff_id limit 3) r;

  return jsonb_build_object('status','available','recommendations',suggestions);
end;
$$;

revoke all on function public.latent_phase4_engineer_recommendations(text,text,text,text,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_engineer_recommendations(text,text,text,text,integer) to service_role;

commit;
