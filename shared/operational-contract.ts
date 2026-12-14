import type { Availability, UnitIdentity } from '../src/data/contracts.ts';

export type Scope = { datasetKey: string };
export type RecordRef = Scope & { id: string };
export type Category = 'thermal' | 'vibration' | 'pressure' | 'performance' | 'unclassified';
export type CaseStatus = 'open' | 'in_progress' | 'closed';
export type TeamRole = 'lead' | 'collaborator';
export type EngineerAvailability = 'available' | 'busy' | 'unavailable';

export type OperationalProvenance =
  | { kind: 'synthetic_training'; version: string; sourceDigest: string; snapshotAt: string }
  | { kind: 'operational'; sourceReference: string };
export type EvidenceProvenance = OperationalProvenance
  | { kind: 'illustrative_scenario'; scenarioAlertId: string };
export type BenchmarkProvenance = {
  kind: 'nasa_simulation' | 'stored_prediction' | 'nasa_reference_rul';
  input: UnitIdentity;
};

export type VerifiedBenchmark = {
  input: UnitIdentity & { subset: 'FD001'; split: 'test'; unitId: number };
  verificationReference: string;
};
export type FleetEngine = {
  ref: RecordRef;
  operationalIdentity: 'fictional' | 'registered';
  benchmark: Availability<VerifiedBenchmark>;
};
export type AlertSummary = {
  ref: RecordRef;
  engine: RecordRef;
  title: string;
  primaryCategory: Category;
  priority: 'high' | 'medium' | 'low';
  createdAt: string;
  assignmentDeadline: string | null;
  status: CaseStatus;
  provenance: OperationalProvenance;
};
export type EvidenceObservation = {
  ref: RecordRef;
  alert: RecordRef;
  sensor: string;
  unit: string;
  value: number;
  exampleLimit: number | null;
  flight: number | null;
  observedAt: string | null;
  sampleKind: 'observed_demo' | 'approximate_history' | 'recorded_operational';
  provenance: EvidenceProvenance;
};
export type TeamMember = { engineer: RecordRef; role: TeamRole; joinedAt: string };
export type Inspection = {
  inspectionNo: number;
  recordedBy: RecordRef;
  recordedAt: string;
  finding: 'symptom_not_reproduced' | 'further_inspection_required' | 'symptom_cleared_in_demo'
    | 'not_documented' | 'confirmed_fault' | 'false_alarm' | 'unsure';
  verification: 'synthetic_followup_only' | 'not_verified' | 'verified';
  rootCause: string | null;
  action: string | null;
  returnToServiceAuthorized: false;
};
export type CompletionSnapshot = {
  alert: RecordRef;
  inspection: Inspection;
  assignedAt: string;
  completedAt: string;
  team: readonly (TeamMember & { displayName: string })[];
  provenance: OperationalProvenance;
};
export type ActivityEvent = {
  ref: RecordRef;
  alert: RecordRef;
  kind: string;
  occurredAt: string;
  actor: RecordRef | null;
  subject: RecordRef | null;
  origin: 'synthetic_training' | 'authenticated_activity' | 'system_event';
};
export type Qualifications =
  | { kind: 'demo_specialty'; category: Exclude<Category, 'unclassified'> }
  | { kind: 'organization_verified'; category: Exclude<Category, 'unclassified'>; verifiedAt: string; authorityReference: string };
export type EngineerProfile = {
  ref: RecordRef;
  displayName: string;
  provenance: OperationalProvenance;
  availability: EngineerAvailability;
  qualifications: readonly Qualifications[];
  /** Supplied only after server-side field authorization. */
  contact?: { organizationEmail: string | null; phone: string | null; extension: string | null; photoAsset: string | null };
};

export type WorkspaceOperationalReader = {
  readDashboard(scope: Scope): Promise<Availability<{
    engines: readonly FleetEngine[];
    activeAlerts: readonly AlertSummary[];
    /** Count only measured, documented exceedances of example limits. */
    documentedExceedances: number | null;
  }>>;
  readEngineAnalytics(engine: RecordRef): Promise<Availability<FleetEngine>>;
  readInvestigation(alert: RecordRef): Promise<Availability<{
    alert: AlertSummary; assignedAt: string | null; team: readonly TeamMember[];
    evidence: readonly EvidenceObservation[]; currentCompletion: CompletionSnapshot | null;
  }>>;
  readArchive(scope: Scope, filters: {
    engineId?: string; engineerId?: string; category?: Category; status?: CaseStatus;
    completedAfter?: string; similarTo?: RecordRef;
  }): Promise<Availability<readonly { alert: AlertSummary; completions: readonly CompletionSnapshot[]; matchReason?: string }[]>>;
  readEngineerProfile(engineer: RecordRef): Promise<Availability<{
    profile: EngineerProfile;
    activeResponsibilities: readonly { alert: AlertSummary; role: TeamRole }[];
    uniqueCompletedCasesByCategory: Readonly<Partial<Record<Category, number>>>;
    recentActivity: readonly ActivityEvent[];
  }>>;
  /** Context for the approved workflow. No case retrieval or assessment implementation here. */
  readDecisionEvidence(alert: RecordRef): Promise<Availability<{
    alert: AlertSummary;
    observations: readonly EvidenceObservation[];
    benchmark: Availability<VerifiedBenchmark>;
  }>>;
};

export const workspaceDataPath = '/api/workspace-data';
export const trainingDatasetKey = 'latent_synthetic_v1';
export type WorkspaceProvenance = Scope & {
  kind: OperationalProvenance['kind'];
  version: string | null;
  snapshotAt: string | null;
  sourceDigest: string | null;
};

export type WorkspaceEngine = {
  id: string;
  identity: FleetEngine['operationalIdentity'];
  benchmark: (VerifiedBenchmark['input'] & { verificationReference: string }) | null;
};

export type WorkspaceObservation = {
  id: string;
  sensor: string;
  unit: string;
  value: number;
  limit: number | null;
  flight: number | null;
  at: string | null;
  kind: EvidenceObservation['sampleKind'];
};

export type WorkspaceMember = { staffId: string; displayName: string; role: TeamRole; joinedAt: string };
export type WorkspaceCompletion = {
  number: number;
  completedAt: string;
  assignedAt: string;
  finding: Inspection['finding'];
  verification: Inspection['verification'];
  rootCause: string | null;
  action: string | null;
  recordedAt: string;
  recordedBy: string;
  leadId: string;
  team: WorkspaceMember[];
};
export type WorkspaceEvent = {
  id: string; kind: string; origin: ActivityEvent['origin']; at: string;
  actorId: string | null; actorName: string | null; subjectId: string | null;
};
export type WorkspaceCase = {
  training?: true;
  /** Reviewed V1 source of a writable university simulation overlay. */
  sourceAlertId?: string;
  id: string; engineId: string; title: string; category: Category; priority: AlertSummary['priority'];
  createdAt: string; flight: number | null; currentRead: boolean; status: CaseStatus;
  assignedAt: string | null; deadline: string | null; currentInspection: number | null;
  team: WorkspaceMember[]; observations: WorkspaceObservation[];
  completions: WorkspaceCompletion[]; activity: WorkspaceEvent[];
};
export type WorkspaceSnapshot = {
  status: 'available';
  simulation?: true;
  provenance: WorkspaceProvenance;
  engines: WorkspaceEngine[];
  cases: WorkspaceCase[];
};

export const recordIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
const string = (value: unknown) => typeof value === 'string' && value.length > 0;
const id = (value: unknown) => typeof value === 'string' && recordIdPattern.test(value);
const date = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const positiveInteger = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const nullable = (value: unknown, validate: (candidate: unknown) => boolean) => value === null || validate(value);
const member = (m: unknown) => object(m) && string(m.staffId) && string(m.displayName) && date(m.joinedAt)
  && (m.role === 'lead' || m.role === 'collaborator');
const observation = (o: unknown) => object(o) && string(o.id) && string(o.sensor) && string(o.unit) && number(o.value)
  && nullable(o.limit, number) && nullable(o.flight, positiveInteger) && nullable(o.at, date) && (o.flight !== null || o.at !== null)
  && ['observed_demo', 'approximate_history', 'recorded_operational'].includes(o.kind as string);
const completion = (c: unknown) => object(c) && positiveInteger(c.number) && date(c.completedAt) && date(c.assignedAt)
  && date(c.recordedAt) && string(c.recordedBy) && string(c.leadId) && Array.isArray(c.team) && c.team.every(member)
  && ['symptom_not_reproduced', 'further_inspection_required', 'symptom_cleared_in_demo', 'not_documented', 'confirmed_fault', 'false_alarm', 'unsure'].includes(c.finding as string)
  && ['synthetic_followup_only', 'not_verified', 'verified'].includes(c.verification as string)
  && nullable(c.rootCause, string) && nullable(c.action, string);
const activity = (e: unknown) => object(e) && string(e.id) && string(e.kind) && date(e.at)
  && ['synthetic_training', 'authenticated_activity', 'system_event'].includes(e.origin as string)
  && nullable(e.actorId, string) && nullable(e.actorName, string) && nullable(e.subjectId, string);

export function readWorkspaceSnapshot(value: unknown): WorkspaceSnapshot | undefined {
  if (!object(value) || value.status !== 'available' || !object(value.provenance)
    || !Array.isArray(value.engines) || !Array.isArray(value.cases) || (value.simulation !== undefined && value.simulation !== true)) return;
  const { provenance, engines, cases } = value;
  if (!string(provenance.datasetKey) || !nullable(provenance.version, string)
    || !nullable(provenance.sourceDigest, string) || !nullable(provenance.snapshotAt, date)
    || !['synthetic_training', 'operational'].includes(provenance.kind as string)) return;
  if (provenance.kind === 'synthetic_training' && (provenance.datasetKey !== trainingDatasetKey ||
    !provenance.version || !provenance.snapshotAt || !provenance.sourceDigest)) return;
  const ids = new Set<string>();
  for (const engine of engines) {
    if (!object(engine) || !id(engine.id) || ids.has(engine.id as string)
      || !['registered', 'fictional'].includes(engine.identity as string)) return;
    ids.add(engine.id as string);
    const mapping = engine.benchmark;
    if (mapping !== null && (!object(mapping) || mapping.datasetId !== 'nasa-cmapss' || mapping.subset !== 'FD001'
      || mapping.split !== 'test' || !positiveInteger(mapping.unitId)
      || !string(mapping.archiveSha256) || !string(mapping.verificationReference))) return;
  }
  const caseIds = new Set<unknown>();
  for (const row of cases) {
    if (!object(row) || (row.training !== undefined && row.training !== true)
      || (row.sourceAlertId !== undefined && !id(row.sourceAlertId))
      || !id(row.id) || caseIds.has(row.id) || !ids.has(row.engineId as string)
      || !string(row.title) || !date(row.createdAt) || typeof row.currentRead !== 'boolean'
      || !['thermal', 'vibration', 'pressure', 'performance', 'unclassified'].includes(row.category as string)
      || !['high', 'medium', 'low'].includes(row.priority as string)
      || !['open', 'in_progress', 'closed'].includes(row.status as string)
      || !nullable(row.flight, positiveInteger) || !nullable(row.assignedAt, date) || !nullable(row.deadline, date)
      || !nullable(row.currentInspection, positiveInteger)
      || !Array.isArray(row.team) || !row.team.every(member)
      || !Array.isArray(row.observations) || !row.observations.every(observation)
      || !Array.isArray(row.completions) || !row.completions.every(completion)
      || !Array.isArray(row.activity) || !row.activity.every(activity)) return;
    caseIds.add(row.id);
  }
  return value as WorkspaceSnapshot;
}
