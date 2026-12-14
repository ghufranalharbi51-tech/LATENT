-- Read-only verification after reviewed Migration 010 in an isolated Phase 4 database.
select jsonb_build_object(
  'v1Digest', (select source_digest = 'bb14fc6ae62442042d848e72424c9f7ebb8ab01e640371231cb46e228896a074'
    from latent_ops.datasets where key='latent_synthetic_v1'),
  'v1Cases', (select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1'),
  'v1Closed', (select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1' and status='closed'),
  'v1Completions', (select count(*) from latent_ops.completion_snapshots where dataset_key='latent_synthetic_v1'),
  'v1Observations', (select count(*) from latent_ops.evidence_observations where dataset_key='latent_synthetic_v1'),
  'v1Fd001Mappings', (select count(*) from latent_ops.benchmark_mappings where dataset_key='latent_synthetic_v1'),
  'mappedCases', (select count(*) from latent_ops.simulation_case_mappings),
  'mappedEngines', (select count(distinct engine_id) from latent_ops.simulation_case_mappings),
  'mappedEvidenceCopied', (select count(*) from latent_ops.evidence_observations
    where dataset_key='phase4_development' and alert_id like 'LIFE-TEST-ALT-%'),
  'fictionalCandidates', (select count(*) from latent_ops.engineers
    where dataset_key='phase4_development' and staff_id like 'SIM-ENG-%'),
  'mappingRls', (select relrowsecurity from pg_class where oid='latent_ops.simulation_case_mappings'::regclass),
  'specialtyRls', (select relrowsecurity from pg_class where oid='latent_ops.simulation_specialties'::regclass),
  'mappingDirectRead', has_table_privilege('authenticated','latent_ops.simulation_case_mappings','select'),
  'recommendationDirectExecute', has_function_privilege('authenticated',
    'public.latent_phase4_lifecycle_availability(text,text,text,text)','execute')
) as verification;
