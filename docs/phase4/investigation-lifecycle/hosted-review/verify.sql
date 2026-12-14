begin read only;
select d.key,d.kind,d.source_digest
  from latent_ops.datasets d where d.key in ('phase4_development','latent_synthetic_v1') order by d.key;

select c.relrowsecurity as enrollment_rls,
  not has_table_privilege('anon',c.oid,'SELECT') as no_anon_table,
  not has_table_privilege('authenticated',c.oid,'SELECT') as no_authenticated_table,
  not has_table_privilege('service_role',c.oid,'INSERT') as no_service_direct_insert
  from pg_class c where c.oid = 'latent_ops.lifecycle_test_authorizations'::regclass;

select p.proname,p.prosecdef as security_definer,
  has_function_privilege('service_role',p.oid,'EXECUTE') as service_executes,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_executes,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_executes
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('latent_phase4_workspace_read','latent_phase4_investigation_lifecycle')
  order by p.proname;

select count(*) as v1_investigations,
  count(*) filter (where lifecycle_revision <> 0) as v1_revised,
  count(*) filter (where status = 'closed') as v1_closed
  from latent_ops.investigations where dataset_key = 'latent_synthetic_v1';
select count(*) as v1_observations from latent_ops.evidence_observations where dataset_key = 'latent_synthetic_v1';
select count(*) as v1_snapshots from latent_ops.completion_snapshots where dataset_key = 'latent_synthetic_v1';
select count(*) as v1_lifecycle_events from latent_ops.activity_events
  where dataset_key = 'latent_synthetic_v1' and operation_id is not null;

select i.alert_id,a.title,i.status,i.lifecycle_revision,
  (select count(*) from latent_ops.investigation_members m
    where (m.dataset_key,m.alert_id,m.role) = (i.dataset_key,i.alert_id,'lead')) as current_leads,
  (select count(*) from latent_ops.inspections f where (f.dataset_key,f.alert_id) = (i.dataset_key,i.alert_id)) as inspections,
  (select count(*) from latent_ops.completion_snapshots c where (c.dataset_key,c.alert_id) = (i.dataset_key,i.alert_id)) as completions,
  (select count(*) from latent_ops.activity_events e
    where (e.dataset_key,e.alert_id) = (i.dataset_key,i.alert_id) and e.operation_id is not null
      and e.origin = 'authenticated_activity' and e.actor_user_id is not null) as attributed_operations
  from latent_ops.investigations i join latent_ops.alerts a using(dataset_key,alert_id)
  where i.dataset_key = 'phase4_development' and i.alert_id like 'LIFE-TEST-%' order by i.alert_id;

select t.alert_id,t.staff_id,e.display_name,a.role,
  t.revoked_at is null and a.revoked_at is null and t.auth_user_id = a.auth_user_id as linked
  from latent_ops.lifecycle_test_authorizations t
  join latent_ops.account_authorizations a using (dataset_key,staff_id)
  join latent_ops.engineers e using (dataset_key,staff_id)
  where t.dataset_key = 'phase4_development' order by t.alert_id,t.staff_id;
rollback;
