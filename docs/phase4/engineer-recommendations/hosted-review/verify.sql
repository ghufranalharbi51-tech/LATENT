begin read only;

select p.proname,p.prosecdef as security_definer,p.proconfig as function_settings,
  has_function_privilege('anon',p.oid,'execute') as anon_executes,
  has_function_privilege('authenticated',p.oid,'execute') as authenticated_executes,
  has_function_privilege('service_role',p.oid,'execute') as service_executes
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'latent_phase4_engineer_recommendations';

select jsonb_build_object(
  'investigations',(select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1'),
  'closed',(select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1' and status='closed'),
  'snapshots',(select count(*) from latent_ops.completion_snapshots where dataset_key='latent_synthetic_v1'),
  'observations',(select count(*) from latent_ops.evidence_observations where dataset_key='latent_synthetic_v1'),
  'activity',(select count(*) from latent_ops.activity_events where dataset_key='latent_synthetic_v1'),
  'escalationNotices',(select count(*) from latent_ops.escalation_notifications where dataset_key='latent_synthetic_v1'));

rollback;
