begin read only;

select n.nspname,p.proname,p.prosecdef,
  has_function_privilege('anon',p.oid,'execute') as anon_executes,
  has_function_privilege('authenticated',p.oid,'execute') as authenticated_executes,
  has_function_privilege('service_role',p.oid,'execute') as service_executes
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where (n.nspname,p.proname) in (
  ('latent_ops','process_assignment_escalations'),
  ('latent_ops','phase4_notification_rows'),
  ('public','latent_phase4_notifications'))
order by n.nspname,p.proname;

select relrowsecurity as receipt_rls,
  not has_table_privilege('authenticated',oid,'SELECT') as no_client_read,
  not has_table_privilege('service_role',oid,'INSERT') as no_service_direct_write
from pg_class where oid = 'latent_ops.investigation_notification_reads'::regclass;

select p.policy_id,p.production_approved,p.notification_recipient_staff_id,
  coalesce(g.role = 'supervisor' and g.revoked_at is null and g.authorized_at <= statement_timestamp()
    and u.id is not null and (to_jsonb(u)->>'deleted_at') is null
    and coalesce((to_jsonb(u)->>'banned_until')::timestamptz <= statement_timestamp(),true),false) as currently_eligible
from latent_ops.escalation_policies p left join latent_ops.account_authorizations g
  on (p.dataset_key,p.notification_recipient_staff_id) = (g.dataset_key,g.staff_id)
left join auth.users u on u.id = g.auth_user_id
where p.dataset_key = 'phase4_development' order by p.policy_id;

select a.alert_id,a.assignment_deadline,i.status,i.lifecycle_revision,
  (select count(*) from latent_ops.escalation_notifications n
    where (n.dataset_key,n.alert_id) = (a.dataset_key,a.alert_id)) as escalations,
  (select count(*) from latent_ops.activity_events e
    where (e.dataset_key,e.alert_id) = (a.dataset_key,a.alert_id) and e.kind = 'assignment_escalated'
      and e.origin = 'system_event' and e.actor_user_id is null) as system_audit_entries
from latent_ops.alerts a join latent_ops.investigations i using(dataset_key,alert_id)
where a.dataset_key = 'phase4_development' and a.alert_id like 'LIFE-TEST-%' order by a.alert_id;

select jsonb_build_object(
  'investigations',(select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1'),
  'closed',(select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1' and status='closed'),
  'snapshots',(select count(*) from latent_ops.completion_snapshots where dataset_key='latent_synthetic_v1'),
  'observations',(select count(*) from latent_ops.evidence_observations where dataset_key='latent_synthetic_v1'),
  'activity',(select count(*) from latent_ops.activity_events where dataset_key='latent_synthetic_v1'),
  'lifecycleRevisions',(select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1' and lifecycle_revision <> 0),
  'lifecycleEvents',(select count(*) from latent_ops.activity_events where dataset_key='latent_synthetic_v1' and operation_id is not null),
  'originalNotices',(select count(*) from latent_ops.escalation_notifications where dataset_key='latent_synthetic_v1'),
  'stage5ReadReceipts',(select count(*) from latent_ops.investigation_notification_reads where dataset_key='latent_synthetic_v1'));
rollback;
