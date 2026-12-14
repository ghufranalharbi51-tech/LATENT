# Configuration for an independent review environment

Use a dedicated database and test accounts. Do not use the original academic project's credentials, identifiers, session cookies or database records. The published repository contains code and schema, not an operational database backup.

For an independent Phase 4 simulation, the server-side configuration uses these names:

| Variable | Purpose |
| --- | --- |
| `LATENT_PHASE4_MODE` | `operational` for the Phase 4 server mode |
| `LATENT_PHASE4_PROJECT_REF` | Reference of the independently provisioned Supabase project |
| `LATENT_PHASE3_PROJECT_REF` | Distinct protected project reference used by the collision guard |
| `LATENT_PHASE4_AUTH_KEY` | Supabase publishable key |
| `LATENT_PHASE4_SECRET_KEY` | Server-only Supabase secret |
| `LATENT_PHASE4_DATASET` | `phase4_development` for integrated simulation |
| `LATENT_PHASE4_WORKSPACE_SOURCE` | `integrated-simulation` for mapped fictional cases |
| `LATENT_PHASE4_INVESTIGATION_LIFECYCLE` | `enabled` only after setup and verification |
| `LATENT_PHASE4_ASSIGNMENT_AVAILABILITY` | Optional verified simulation feature flag |
| `LATENT_PHASE4_INVESTIGATION_NOTIFICATIONS` | Optional verified simulation feature flag |
| `LATENT_PHASE4_ENGINEER_RECOMMENDATIONS` | Optional verified simulation feature flag |
| `ANALYSIS_ENABLED` | Enable only after configuring and reviewing the provider |
| `AI_PROVIDER` | `groq` or `gemini` |
| `GROQ_MODEL`, `GROQ_API_KEY` | Groq model and server-only API key |
| `GEMINI_MODEL`, `GEMINI_API_KEY` | Gemini model and server-only API key |

The server rejects colliding Phase 3/Phase 4 project references. Keep secrets out of Git, logs, screenshots and Vite's public variable namespace. The original V1 fixture data, hosted access credentials and private research materials are intentionally excluded; a fully populated independent simulation requires separate authorized provisioning. Review SQL migrations before applying them to a disposable environment. Do not run migrations against the original deployment.

Local build and frontend development are documented in the main README. For a configured local server, inspect `scripts/local-demo.mjs`; it loads the production build and exposes the authenticated local API. Use an ignored environment file, e.g. `node --env-file=.env.local-demo scripts/local-demo.mjs`, only with independent credentials.

The operational PostgreSQL tests require `LATENT_PG_SOCKET`, `LATENT_PG_PORT`, and `LATENT_V1_DIR` for a disposable local cluster and authorized synthetic fixtures. The standard application test suites use mock services rather than the live deployment.
