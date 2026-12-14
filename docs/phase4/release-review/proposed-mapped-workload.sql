-- Owner review only. Dedicated Phase 4 after Migration 010.
-- Replaces the approved availability function solely to scope workload to mapped cases.
-- Verify the installed definition against 010 before applying. Rerun the recommendation and grant checks.
begin;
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
              and i.status='in_progress'
              and exists (select 1 from latent_ops.simulation_case_mappings scope
                where (scope.target_dataset,scope.simulation_alert_id)=(m.dataset_key,m.alert_id))) as active_cases,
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
commit;
