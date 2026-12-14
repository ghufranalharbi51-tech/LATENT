import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { alertDetailsLink } from '../detailRoutes';
import type { AlertEngine } from '../fleet';
import { investigationStatus } from '../alert-investigation/model';
import { buildArchive, type ReviewInvestigations } from '../investigation-archive/records';
import EditProfileDialog from './EditProfileDialog';
import { activeResponsibilities, completedExperience, experienceCategories, profileActivity, profileArchiveLink } from './experience';
import { availabilityLabels, canEditProfile, profileRoute, reviewProfileRoute, type Availability, type ProfileView, type ReviewProfileSettings } from './model';
import './engineer-profile.css';
import type { operationalExperience, supervisoryActivity } from '../workspaceData';
import type { ProfileUpdate } from '../../shared/identity-contract';
import { parseWorkPhone } from '../../shared/work-phone';

const activityTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
});

type Props = {
  view: ProfileView;
  investigations: ReviewInvestigations;
  context?: AlertEngine;
  work?: ReturnType<typeof operationalExperience>;
  supervisorWork?: ReturnType<typeof supervisoryActivity>;
  dataStatus?: ReactNode;
  settings: ReviewProfileSettings;
  updateSettings: (changes: Partial<ReviewProfileSettings>) => void;
  operational?: boolean;
  saveAuthenticated?: (changes: ProfileUpdate) => Promise<void>;
};

export default function EngineerProfile({ view, investigations, context, settings, updateSettings, operational, saveAuthenticated, work, supervisorWork, dataStatus }: Props) {
  const records = useMemo(() => buildArchive(investigations), [investigations]);
  const [editing, setEditing] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const editButton = useRef<HTMLButtonElement>(null);
  const editable = canEditProfile(view);
  const canSave = view.kind === 'verified' && saveAuthenticated !== undefined;
  const photo = useReviewPhoto(editable ? settings.photo : undefined);

  if (view.kind === 'unavailable') return <section className="profile-panel profile-unavailable" aria-labelledby="profile-unavailable-title">
    <h2 id="profile-unavailable-title">Professional identity unavailable</h2>
    <p>The signed-in account has no verified engineer profile available in this workspace.</p>
    {!operational && <a className="profile-text-link" href={reviewProfileRoute}>Open illustrative profile <ArrowRight size={16} aria-hidden="true" /></a>}
  </section>;

  const { identity } = view;
  const supervisor = view.kind === 'verified' && view.identity.role === 'supervisor';
  const designatedEngineer = view.kind === 'review' || view.kind === 'colleague' ? identity.id : '';
  const active = work?.active ?? activeResponsibilities(investigations, designatedEngineer);
  const completed = work?.completed ?? completedExperience(records, designatedEngineer);
  const activity = supervisor ? supervisorWork?.activity ?? [] : work?.activity ?? profileActivity(investigations, designatedEngineer).slice(0, 5);
  const newEngineer = view.kind === 'verified' && !!work && active.length === 0 && completed.length === 0 && activity.length === 0;
  const avatar = photo ?? identity.photoUrl;
  const availability = editable ? settings.availability : identity.availability;
  const contact = (editable ? settings.contact ?? identity.phone : identity.phone)?.trim();
  const phone = contact ? parseWorkPhone(contact) : undefined;
  const extension = identity.extension?.trim();
  async function changeAvailability(availability: Availability) {
    if (!saveAuthenticated) { updateSettings({ availability }); return; }
    setAvailabilityBusy(true);
    setSaveError('');
    setSaveNotice('');
    try {
      await saveAuthenticated({ availability });
      setSaveNotice('Availability saved.');
    } catch {
      setSaveError('Could not save availability. Try again.');
    } finally {
      setAvailabilityBusy(false);
    }
  }

  return <div className="profile-workspace">
    <section className="profile-panel profile-identity" aria-label="Professional identity" data-profile-kind={view.kind}>
      <div className="profile-identity-main">
        <div className="profile-avatar">
          {avatar ? <img src={avatar} alt={view.kind === 'verified' ? '' : `${identity.name} profile photo`} /> : <span aria-hidden="true">{identity.initials}</span>}
        </div>
        <div className="profile-identity-name">
          <p className="profile-source">{editable ? 'Illustrative identity · Review session'
            : view.kind === 'colleague' ? 'Illustrative colleague · Read-only'
              : (supervisorWork?.simulation || work?.simulation) ? 'Authenticated university simulation profile' : 'Verified organization profile'}</p>
          <h2>{identity.name}</h2>
          {(identity.jobTitle || supervisor) && <p>{identity.jobTitle ?? 'Supervisor'}</p>}
          {(identity.employeeId || identity.specialization) && <p>{[identity.employeeId, identity.specialization].filter(Boolean).join(' · ')}</p>}
          {identity.qualifications?.length ? <p>Verified scope · {identity.qualifications.join(', ')}</p> : null}
        </div>
        <div className="profile-identity-controls">
          {(editable || canSave) && <>
            {availability && <div className="profile-availability" data-availability={availability}>
              <select aria-label="Availability" value={availability} disabled={availabilityBusy} onChange={event => {
                void changeAvailability(event.target.value as Availability);
              }}>
                {Object.entries(availabilityLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </div>}
            <button type="button" className="quiet-button" ref={editButton} aria-haspopup="dialog" disabled={availabilityBusy} onClick={() => {
              setSaveNotice('');
              setEditing(true);
            }}>Edit Profile</button>
          </>}
          {view.kind === 'colleague' && <a className="profile-text-link" href={reviewProfileRoute}>
            <ArrowLeft size={15} aria-hidden="true" /> Review profile
          </a>}
          {view.kind === 'verified' && (!canSave || !availability) && <span className="profile-readonly-availability">{availability ? availabilityLabels[availability] : 'Availability unavailable'}</span>}
        </div>
      </div>
      {view.kind !== 'colleague' && <dl className="profile-contact" data-has-extension={Boolean(extension)}>
        <div><dt>Work email</dt><dd>{identity.email ?? 'Not recorded'}</dd></div>
        <div><dt>Contact number</dt><dd>{phone?.formatInternational() ?? (contact || 'Not recorded')}
          {contact && !phone && <small className="profile-invalid-phone">Invalid saved number</small>}</dd></div>
        {extension && <div><dt>Extension</dt><dd>{extension}</dd></div>}
      </dl>}
      {saveNotice && <p className="profile-save-notice" role="status">{saveNotice}</p>}
      {saveError && <p className="profile-save-notice" role="alert">{saveError}</p>}
    </section>

    {dataStatus}
    {supervisor ? <section className="profile-panel" aria-labelledby="profile-supervision-title">
      <h2 id="profile-supervision-title">{supervisorWork?.simulation ? 'Simulation Supervisory Activity' : 'Supervisory Activity'}</h2>
      {supervisorWork ? <>
        <dl className="profile-contact profile-supervision">
          <div><dt>Supervised investigations</dt><dd>{supervisorWork.supervised}</dd></div>
          <div><dt>Team assignments</dt><dd>{supervisorWork.assignments}</dd></div>
          <div><dt>Reviewed cases</dt><dd>{supervisorWork.reviewed}</dd></div>
          <div><dt>Reopened cases</dt><dd>{supervisorWork.reopened}</dd></div>
        </dl>
        <p className="profile-count-note">Counts use your recorded actions on authorized cases. Reviewed cases count recorded closures.</p>
      </> : <p className="profile-empty">Authorized supervisory records are unavailable.</p>}
    </section> : newEngineer ? <section className="profile-panel profile-new">
      <h2>Welcome aboard, {identity.name}!</h2>
      <p>Your investigation history will grow as you work.</p>
    </section> : <>
    <div className="profile-analysis">
      <section className="profile-panel profile-assigned" aria-labelledby="profile-assigned-title">
        <header><h2 id="profile-assigned-title">{view.kind === 'colleague' ? 'Assigned Investigations' : 'My Investigations'}</h2>
          {(!operational || work) && <span>{active.length} active</span>}</header>
        {active.length ? <ul>{active.map(({ item, role, status }) => <li key={item.alert.id}>
          <a href={alertDetailsLink(item)}>
            <span><small>{item.alert.id} · {item.id}</small><strong>{item.alert.title}</strong></span>
            <span><strong>{role}</strong><small>{investigationStatus[status]}</small></span>
          </a>
        </li>)}</ul> : <p className="profile-empty">{designatedEngineer || work ? 'No active investigations for this profile.' : 'Assigned investigation records are unavailable.'}</p>}
      </section>

      <section className="profile-panel profile-experience" aria-labelledby="profile-experience-title">
        <h2 id="profile-experience-title">{work?.simulation ? 'Simulation Investigation Experience' : 'Investigation Experience'}</h2>
        {operational && !completed.length ? <p className="profile-empty">{work ? 'No verified completed cases for this profile.' : 'Verified investigation history is unavailable.'}</p>
          : <ExperienceChart records={completed} context={context} engineerId={work ? identity.id : designatedEngineer} editable={editable} />}
      </section>
    </div>
    </>}

    {(!newEngineer || supervisor) && <section className="profile-panel profile-activity" aria-labelledby="profile-activity-title">
      <h2 id="profile-activity-title">Recent Activity</h2>
      {activity.length ? <ul>{activity.map(event => <li key={event.id}>
        <span>{event.label}</span><a href={event.href}>{event.alertId}</a><time dateTime={event.at}>{activityTime.format(new Date(event.at))}</time>
      </li>)}</ul> : <p className="profile-empty">{operational && !(supervisor ? supervisorWork : work) ? 'Verified activity is unavailable.' : 'No recorded activity for this profile.'}</p>}
    </section>}
    {editable && <a className="profile-account-link" href={profileRoute}>Return to signed-in profile</a>}
    {editing && (editable || canSave) && <EditProfileDialog operational={operational}
      settings={editable ? settings : { availability: availability ?? 'unavailable', contact: identity.phone }} onSave={async changes => {
      if (saveAuthenticated) {
        await saveAuthenticated({ workPhone: changes.contact || null });
        setSaveNotice('Work phone saved.');
      } else {
        updateSettings({ ...changes, contact: changes.contact ?? '' });
        setSaveNotice('Profile updated for this review session.');
      }
    }} onClose={() => {
      setEditing(false);
      editButton.current?.focus();
    }} />}
  </div>;
}

function useReviewPhoto(photo: File | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = photo && URL.createObjectURL(photo);
    setUrl(next);
    return () => { if (next) URL.revokeObjectURL(next); };
  }, [photo]);
  return url;
}

function ExperienceChart({ records, context, engineerId, editable }: {
  records: ReturnType<typeof completedExperience>;
  context?: AlertEngine;
  engineerId: string;
  editable: boolean;
}) {
  const total = records.length;
  let offset = 0;
  const groups = experienceCategories.map(category => {
    const count = records.filter(record => record.category === category.id).length;
    const portion = total ? count / total * 100 : 0;
    const start = offset;
    offset += portion;
    const gap = portion === 100 ? 0 : Math.min(.6, portion * .08);
    return { ...category, count, start, length: portion - gap };
  }).filter(group => group.id !== 'unclassified' || group.count > 0);

  return <>
    <div className="profile-chart">
      <figure className="profile-donut" aria-label={`${total} unique completed ${total === 1 ? 'case' : 'cases'} by primary category`}>
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          <circle cx="60" cy="60" r="47" className="profile-donut-track" />
          {groups.map(({ id, length, start, color }) => length > 0 && <circle key={id} cx="60" cy="60" r="47"
            pathLength="100" stroke={color} strokeDasharray={`${length} ${100 - length}`}
            strokeDashoffset={-start} transform="rotate(-90 60 60)" />)}
        </svg>
        <figcaption><strong>{total}</strong><span>{total === 1 ? 'Case' : 'Cases'}</span></figcaption>
      </figure>
      <ul aria-label="Completed cases by category">
        {groups.map(({ id, label, count, color }) => <li key={id} style={{ '--category-color': color } as CSSProperties}>
          {count > 0 ? <a href={profileArchiveLink(context, engineerId, editable, id)}>{label}<strong>{count}</strong></a>
            : <span>{label}<strong>0</strong></span>}
        </li>)}
      </ul>
    </div>
    <p className="profile-count-note">{total ? 'Unique completed cases, counted by primary documented category.' : 'No completed investigations are recorded for this profile.'}</p>
    {engineerId && <a className="profile-history-link" href={profileArchiveLink(context, engineerId, editable)}>
      {editable ? 'View My Investigation History' : 'View Investigation History'} <ArrowRight size={17} aria-hidden="true" />
    </a>}
  </>;
}
