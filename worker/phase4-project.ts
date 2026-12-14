import { isSupabaseSecret, projectOrigin, type SupabaseEnv } from './supabase.ts';

export type Phase4Environment = {
  LATENT_PHASE4_MODE?: string;
  LATENT_PHASE4_PROJECT_REF?: string;
  LATENT_PHASE3_PROJECT_REF?: string;
  LATENT_PHASE4_AUTH_KEY?: string;
  LATENT_PHASE4_SECRET_KEY?: string;
  LATENT_PHASE4_DATASET?: string;
  LATENT_PHASE4_WORKSPACE_SOURCE?: string;
  LATENT_PHASE4_INVESTIGATION_LIFECYCLE?: string;
  LATENT_PHASE4_ASSIGNMENT_AVAILABILITY?: string;
  LATENT_PHASE4_INVESTIGATION_NOTIFICATIONS?: string;
  LATENT_PHASE4_ENGINEER_RECOMMENDATIONS?: string;
};

export function phase4Project(env: SupabaseEnv & Phase4Environment & { SUPABASE_AUTH_KEY?: string }) {
  const { LATENT_PHASE4_MODE: mode, LATENT_PHASE4_PROJECT_REF: project, LATENT_PHASE3_PROJECT_REF: protectedProject,
    LATENT_PHASE4_AUTH_KEY: authKey, LATENT_PHASE4_SECRET_KEY: secret, LATENT_PHASE4_DATASET: dataset } = env;
  const source = env.LATENT_PHASE4_WORKSPACE_SOURCE;
  const reject = (reason: string) => {
    // Fixed reason codes only. Never log environment values, keys, or references.
    console.warn('phase4_configuration_rejected', { reason });
    return undefined;
  };
  if (source !== undefined && source !== 'operational' && source !== 'synthetic-v1' && source !== 'integrated-simulation') return reject('invalid_workspace_source');
  const projectRef = /^[a-z0-9]{20}$/;
  const origin = project && projectOrigin(`https://${project}.supabase.co`);
  if (mode !== 'operational') return reject('invalid_mode');
  if (!project || !projectRef.test(project) || !origin) return reject('invalid_phase4_project_ref');
  if (!protectedProject || !projectRef.test(protectedProject)) return reject('invalid_phase3_project_ref');
  if (project === protectedProject) return reject('project_ref_collision');
  if (projectOrigin(env.SUPABASE_URL) === origin) return reject('legacy_project_collision');
  if (!authKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(authKey)) return reject('invalid_phase4_auth_key_format');
  if (authKey === env.SUPABASE_AUTH_KEY) return reject('legacy_auth_key_collision');
  if (!isSupabaseSecret(secret)) return reject('invalid_phase4_secret_key_format');
  if (secret === env.SUPABASE_SECRET_KEY) return reject('legacy_secret_key_collision');
  if (!dataset || !/^[a-z][a-z0-9_]{1,63}$/.test(dataset)) return reject('invalid_dataset');
  if (source === 'integrated-simulation' && dataset !== 'phase4_development') return reject('simulation_dataset_mismatch');
  return { operationalSimulation: source === 'integrated-simulation', SUPABASE_URL: origin, SUPABASE_AUTH_KEY: authKey, SUPABASE_SECRET_KEY: secret, operationalDataset: dataset, operationalTraining: source === 'synthetic-v1',
    operationalAssignmentAvailability: env.LATENT_PHASE4_ASSIGNMENT_AVAILABILITY === 'enabled',
    operationalLifecycle: source !== 'synthetic-v1' && env.LATENT_PHASE4_INVESTIGATION_LIFECYCLE === 'enabled',
    operationalNotifications: source !== 'synthetic-v1' && env.LATENT_PHASE4_INVESTIGATION_NOTIFICATIONS === 'enabled',
    operationalEngineerRecommendations: source !== 'synthetic-v1' && env.LATENT_PHASE4_ENGINEER_RECOMMENDATIONS === 'enabled' };
}
