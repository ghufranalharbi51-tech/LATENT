# LATENT
### AI-Based Aircraft Engine Fault Detection & Prediction System

LATENT is a human-centered aircraft-engine maintenance decision-support simulation developed by **Ghufran Abdulqader Alharbi** and **Fajr Saleh Alzahrani** at Umm Al-Qura University for HCI 2011 (User Interface Design).

It brings engine-condition evidence, remaining useful life (RUL) estimates, maintenance investigation workflows, and adaptive interfaces into one workspace. Its goal is to help users understand what needs attention, why it matters, and what evidence to review next.

## Features

- **Engine intelligence:** fleet overview, engine-specific alerts, sensor trends, and NASA C-MAPSS FD001 benchmark context.
- **Decision Assistant:** structured proposal review, evidence, alternatives, and explicit limitations. Compatibility scores are educational assessments, not probabilities of successful repair.
- **Investigation workspace:** fictional engineer and supervisor workflows, notifications, case history, and profile management.
- **Adaptive UX:** interaction-sensitive guidance, optional high contrast, and user-controlled assistance.
- **UX monitoring:** labeled mock usability metrics and a separate view of genuine interaction events when the backend is configured.

## Technology

React 19 · TypeScript · Vite · Node.js 24 · Supabase/PostgreSQL · Vercel · server-side Groq/Gemini adapters.

The engine benchmark uses NASA C-MAPSS FD001. Stored model estimates are kept distinct from reference RUL values. The fictional investigation cases are separate from the benchmark data.

## Repository map

| Directory | Purpose |
| --- | --- |
| `src/` | User interface, analytics, and adaptive UX |
| `shared/` | Data contracts, validation, and assessment logic |
| `api/`, `server/`, `worker/` | Authenticated API, provider adapters, and data access |
| `supabase/` | Schema and migration scripts |
| `public/`, `ml/` | Benchmark artifacts and evaluation code |
| `tests/` | Automated checks and local fixtures |
| `docs/` | Selected synthetic test references |

## Getting started

Use Node.js 24 and npm:

```sh
npm ci
npm run build
npm run dev
```

The build prepares the pinned FD001 archive and verifies benchmark artifacts. Network access is needed for preparation. The frontend alone is not equivalent to the authenticated hosted demonstration.

The full application requires an independent, correctly configured backend and authorized fictional test accounts. See [configuration notes](docs/configuration.md). Keep real API keys and passwords in ignored local environment files or managed server-side secrets. Never connect an experimental copy to the original academic deployment or its database.

## Validation

```sh
npm run test:data
npm run test:ai
npm run test:database
npm run test:vercel
```

These are the original release's test commands, not a claim of a fresh test run on this repository. Browser tests need their local browser environment. The operational database tests additionally require a disposable local PostgreSQL cluster and the original synthetic V1 fixture package, which is not distributed here.

Fixture-based tests are not evidence of certified maintenance performance or live-provider calibration.

## Academic scope and safety

LATENT is a university simulation, not certified aircraft maintenance or airworthiness software. It does not approve repairs, dispatch aircraft, replace qualified engineering judgment, or establish remaining life for real operational engines.

## Credits

**Ghufran Abdulqader Alharbi · Fajr Saleh Alzahrani**  
Umm Al-Qura University · HCI 2011  
Instructor: Dr. Daniah M. Qadi Alhendi

Benchmark data: NASA C-MAPSS turbofan engine degradation simulation dataset.

## Release provenance

Curated academic source snapshot based on approved Phase 4 integration commit `c8eb6d391f5402ed614fad16b8ab95b19749c178`. The original development history, private study materials, hosted credentials, live-provider test scripts and deployment access links are excluded. Two internal project-reference comments were generalized for this snapshot. No application deployment or database migration is performed by publishing this source.

Third-party assets and data retain their respective rights. Public repository visibility is not an unrestricted license to reuse them.
