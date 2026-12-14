-- Run read-only after migration 009, only in the dedicated Phase 4 review database.
select
  has_function_privilege('service_role','public.latent_phase4_lifecycle_availability(text,text,text,text)','execute') as service_availability,
  not has_function_privilege('authenticated','public.latent_phase4_lifecycle_availability(text,text,text,text)','execute') as authenticated_denied,
  not has_function_privilege('anon','public.latent_phase4_lifecycle_availability(text,text,text,text)','execute') as anonymous_denied,
  has_function_privilege('service_role','public.latent_phase4_simulation_notifications(text,text,text,text)','execute') as service_simulation_inbox,
  not has_function_privilege('authenticated','public.latent_phase4_simulation_notifications(text,text,text,text)','execute') as simulation_inbox_authenticated_denied,
  not has_function_privilege('anon','public.latent_phase4_simulation_notifications(text,text,text,text)','execute') as simulation_inbox_anonymous_denied,
  not has_function_privilege('service_role','latent_ops.process_demo_assignment_escalations()','execute') as scheduler_admin_only,
  (select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1') as original_v1_cases;
