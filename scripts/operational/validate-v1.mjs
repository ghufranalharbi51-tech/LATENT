import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pins from './v1-checksums.json' with { type: 'json' };
import { engineSimulationUnits, simulationSource } from '../../shared/engine-simulation.ts';

export const namespace = 'latent_synthetic_v1';
const provenance = 'synthetic_training';
const categories = ['thermal', 'vibration', 'pressure', 'performance'];
const statuses = ['open', 'in_progress', 'closed'];
const eventKinds = ['alert_created', 'ownership_assigned', 'collaborator_added', 'inspection_recorded', 'case_closed', 'assignment_escalated'];
const sensorSpecs = { EGT: '°C', VIB: 'mm/s', PRESSURE_INDEX: 'demo units', PERFORMANCE_INDEX: 'demo units' };
const primarySensors = { thermal: 'EGT', vibration: 'VIB', pressure: 'PRESSURE_INDEX', performance: 'PERFORMANCE_INDEX' };
const fileNames = Object.keys(pins);
const recordFiles = fileNames.filter(name => name !== 'manifest');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const literal = (...values) => value => values.includes(value);
const text = value => typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const nullable = test => value => value === null || test(value);
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().replace('.000Z', 'Z') === value;
const pattern = expression => value => typeof value === 'string' && expression.test(value);
const staff = pattern(/^STF-\d{3}$/);
const engines = pattern(/^ENG-\d{3}$/);
const alert = pattern(/^ALT-\d{3}$/);
const distinct = values => new Set(values).size === values.length;
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

function assert(input, message) {
  if (!input) throw new Error(message);
}

function shape(value, fields, label, optional = {}) {
  assert(object(value), `${label}: expected an object`);
  for (const key of Object.keys(value)) {
    assert(Object.hasOwn(fields, key) || Object.hasOwn(optional, key), `${label}: unexpected field ${key}`);
  }
  for (const [key, test] of Object.entries(fields)) assert(test(value[key]), `${label}: invalid or missing ${key}`);
  for (const [key, test] of Object.entries(optional)) if (Object.hasOwn(value, key)) {
    assert(test(value[key]), `${label}: invalid ${key}`);
  }
}

const fields = {
  engineers: { id: staff, name: text, email: pattern(/^[^@\s]+@latent\.example$/), role: literal('engineer', 'supervisor'),
    specialties: value => Array.isArray(value) && value.length > 0 && distinct(value) && value.every(literal(...categories)),
    availability: literal('available', 'unavailable', 'busy'), phone: nullable(text), photo_url: nullable(text), extension: nullable(text) },
  engines: { id: engines, operational_identity: literal('fictional'), simulation_link: object },
  alerts: { id: alert, engine_id: engines, title: text, primary_category: literal(...categories), priority: literal('high', 'medium'),
    created_at: date, assignment_deadline: date, flight: positive, status: literal(...statuses), deadline_policy: text },
  evidence: { id: pattern(/^E-\d{3}-\d+$/), alert_id: alert, sensor: literal(...Object.keys(sensorSpecs)),
    unit: text, value: finite, limit: finite, comparison: literal('above', 'below', 'equal'), flight: positive,
    sample_kind: literal('observed_demo', 'approximate_history') },
  investigations: { alert_id: alert, lead_id: nullable(staff), assigned_at: nullable(date), closed_at: nullable(date), status: literal(...statuses) },
  investigation_members: { alert_id: alert, engineer_id: staff, role: literal('lead', 'collaborator'), joined_at: date },
  inspection_records: { alert_id: alert, recorded_by: staff, recorded_at: date,
    finding: literal('symptom_not_reproduced', 'further_inspection_required', 'symptom_cleared_in_demo', 'not_documented'),
    root_cause: nullable(text), action: nullable(text), verification: literal('synthetic_followup_only', 'not_verified'),
    return_to_service_authorized: literal(false) },
  activity_events: { id: pattern(/^EV-\d{4}$/), alert_id: alert, actor_id: nullable(staff), at: date, kind: literal(...eventKinds) },
  notifications: { id: pattern(/^N-\d{3}$/), alert_id: alert, recipient_id: staff, type: literal('assignment_escalation'),
    created_at: date, read_at: nullable(date) },
};

export function validateDataset(source) {
  const { manifest } = source;
  shape(manifest, { version: literal('1.0'), as_of: date, seed: Number.isSafeInteger, provenance: literal(provenance),
    counts: object, deadline_policy: object, nasa_data_included: literal(false) }, 'manifest');
  shape(manifest.counts, Object.fromEntries(recordFiles.map(name => [name, n => Number.isSafeInteger(n) && n >= 0])), 'manifest.counts');
  shape(manifest.deadline_policy, { id: text, high_minutes: positive, medium_minutes: positive,
    production_approved: literal(false) }, 'manifest.deadline_policy');
  assert(manifest.deadline_policy.medium_minutes >= manifest.deadline_policy.high_minutes, 'manifest: invalid policy duration');

  for (const name of recordFiles) {
    const rows = source[name];
    assert(Array.isArray(rows) && rows.length === manifest.counts[name], `${name}: manifest count mismatch`);
    rows.forEach((row, i) => shape(row, { ...fields[name], provenance: literal(provenance) },
      `${name}[${i}]`, name === 'activity_events' ? { subject_id: staff } : {}));
    const keys = rows.map(row => row.id ?? (name === 'investigation_members' ? `${row.alert_id}/${row.engineer_id}` : row.alert_id));
    assert(distinct(keys), `${name}: duplicate record identifier`);
  }

  const staffById = new Map(source.engineers.map(row => [row.id, row]));
  const engineById = new Set(source.engines.map(row => row.id));
  const alertsById = new Map(source.alerts.map(row => [row.id, row]));
  const cases = new Map(source.investigations.map(row => [row.alert_id, row]));
  const matching = (table, id) => source[table].filter(row => row.alert_id === id);
  assert(cases.size === alertsById.size, 'investigations: expected one case per alert');
  for (const table of ['investigations', 'investigation_members', 'evidence', 'inspection_records', 'activity_events', 'notifications']) {
    for (const row of source[table]) assert(alertsById.has(row.alert_id), `${table}: unknown alert ${row.alert_id}`);
  }

  const verifiedMappings = [];
  const unverifiedMappings = [];
  for (const engine of source.engines) {
    const proposal = engine.simulation_link;
    shape(proposal, { dataset: literal('FD001'), split: literal('test'), unit: unit => positive(unit) && unit <= 100,
      verification: literal('proposed_mapping_verify_against_app') }, `${engine.id} benchmark proposal`);
    if (Object.hasOwn(engineSimulationUnits, engine.id) && engineSimulationUnits[engine.id] === proposal.unit) {
      verifiedMappings.push({ engine: engine.id, unit: proposal.unit, ...simulationSource });
    } else unverifiedMappings.push({ engine: engine.id, proposedUnit: proposal.unit });
  }

  const observationKeys = new Set();
  for (const row of source.evidence) {
    const subject = alertsById.get(row.alert_id);
    const expected = row.value > row.limit ? 'above' : row.value < row.limit ? 'below' : 'equal';
    const observationKey = `${row.alert_id}/${row.sensor}/${row.flight}`;
    assert(sensorSpecs[row.sensor] === row.unit && row.comparison === expected && !observationKeys.has(observationKey)
      && (row.sample_kind === 'observed_demo' ? row.flight === subject.flight : row.flight < subject.flight),
    `${row.id}: incompatible evidence, flight, comparison, unit, or duplicate measurement`);
    observationKeys.add(observationKey);
  }

  const countsByStatus = { open: 0, in_progress: 0, closed: 0 };
  for (const row of source.alerts) {
    const { id, created_at: created, assignment_deadline: deadline } = row;
    const current = cases.get(id);
    const members = matching('investigation_members', id);
    const [inspection] = matching('inspection_records', id);
    const events = matching('activity_events', id);
    const notices = matching('notifications', id);
    assert(engineById.has(row.engine_id) && current?.status === row.status, `${id}: invalid engine link or divergent case status`);
    const minutes = manifest.deadline_policy[`${row.priority}_minutes`];
    assert(row.deadline_policy === manifest.deadline_policy.id && created <= manifest.as_of &&
      Date.parse(deadline) - Date.parse(created) === minutes * 60_000, `${id}: invalid timeline or deadline policy`);
    assert(matching('evidence', id).some(evidence => evidence.sensor === primarySensors[row.primary_category] && evidence.flight === row.flight),
      `${id}: primary evidence missing`);

    const { assigned_at: assigned, closed_at: closed, lead_id: lead } = current;
    if (row.status === 'open') assert(!members.length && !assigned && !lead, `${id}: open case has an assignment`);
    else {
      const leads = members.filter(member => member.role === 'lead');
      assert(assigned && created <= assigned && assigned <= manifest.as_of && leads.length === 1 &&
        leads[0].engineer_id === lead && leads[0].joined_at === assigned, `${id}: invalid lead or assignment date`);
      for (const member of members) {
        const engineer = staffById.get(member.engineer_id);
        assert(engineer?.role === 'engineer' && engineer.specialties.includes(row.primary_category)
          && member.joined_at >= assigned && member.joined_at <= (closed || manifest.as_of), `${id}: invalid membership`);
      }
    }
    if (row.status === 'closed') {
      assert(closed && closed <= manifest.as_of && inspection?.recorded_by === lead &&
        assigned <= inspection.recorded_at && inspection.recorded_at <= closed, `${id}: invalid completion or outcome`);
      assert((inspection.verification === 'synthetic_followup_only') === (inspection.finding === 'symptom_cleared_in_demo'),
        `${id}: outcome and verification disagree`);
    } else assert(!closed && !inspection, `${id}: unresolved case has closure or inspection records`);

    assert(notices.length === Number(row.status === 'open' && deadline <= manifest.as_of), `${id}: missing or duplicate escalation`);
    for (const notice of notices) {
      assert(staffById.get(notice.recipient_id)?.role === 'supervisor' && notice.created_at === deadline &&
        (!notice.read_at || (deadline <= notice.read_at && notice.read_at <= manifest.as_of)), `${id}: invalid escalation recipient or time`);
    }

    const expectedEvents = [
      ['alert_created', created, null, undefined],
      ...members.map(member => member.role === 'lead' ? ['ownership_assigned', assigned, lead, undefined]
        : ['collaborator_added', member.joined_at, lead, member.engineer_id]),
      ...(inspection ? [['inspection_recorded', inspection.recorded_at, lead, undefined], ['case_closed', closed, lead, undefined]] : []),
      ...notices.map(notice => ['assignment_escalated', notice.created_at, null, undefined]),
    ];
    const signatures = events.map(event => JSON.stringify([event.kind, event.at, event.actor_id, event.subject_id]));
    assert(signatures.length === expectedEvents.length && distinct(signatures) &&
      expectedEvents.every(event => signatures.includes(JSON.stringify(event))), `${id}: inconsistent activity events`);
    countsByStatus[row.status]++;
  }

  return { counts: Object.fromEntries(recordFiles.map(name => [name, source[name].length])),
    countsByStatus, verifiedMappings, unverifiedMappings, namespace };
}

export async function loadDataset(directory) {
  const entries = await Promise.all(fileNames.map(async name => {
    const filename = `${name}.json`;
    const contents = await readFile(join(directory, filename));
    const checksum = hash(contents);
    let value;
    try { value = JSON.parse(contents.toString('utf8')); }
    catch { throw new Error(`${filename}: invalid JSON`); }
    return { name, filename, value, checksum };
  }));
  const source = Object.fromEntries(entries.map(({ name, value }) => [name, value]));
  const summary = validateDataset(source);
  const modified = entries.filter(entry => entry.checksum !== pins[entry.name]).map(entry => entry.filename);
  assert(!modified.length, `Content does not match the supplied V1 package: ${modified.join(', ')}`);
  return { source, summary, digest: hash(entries.map(entry => `${entry.filename}:${entry.checksum}\n`).join('')) };
}
