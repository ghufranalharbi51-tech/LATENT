import { ArrowRight, ArrowRightLeft, Check, CircleCheck, ClipboardCheck, History, Shield, Timer, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { notificationDescriptions, type InvestigationNotification, type NotificationFeed } from '../shared/notifications';
import { alertDetailsPrefix } from './detailRoutes';
import WorkspacePagination from './ui/WorkspacePagination';
import './notification-experience.css';

const iconByEvent = {
  assignment_escalation: Timer,
  ownership_assigned: ClipboardCheck,
  lead_transferred: ArrowRightLeft,
  collaborator_added: UserPlus,
  collaborator_removed: UserMinus,
  case_closed: CircleCheck,
  case_reopened: History,
  access_ended: Shield,
};
const noticeTime = new Intl.DateTimeFormat('en-GB', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset',
});
const clockTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const calendarDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const noticesPerPage = 4;

type NotificationActions = {
  marking?: string;
  onMarkRead: (id: string) => void;
  onOpen: (alertId: string) => void;
};

function NotificationEvent({ item, marking, onMarkRead, onOpen }: NotificationActions & { item: InvestigationNotification }) {
  const EventIcon = iconByEvent[item.kind];
  const description = notificationDescriptions[item.kind];
  const unread = item.readAt === null;
  const stamp = new Date(item.createdAt);
  const shortTime = clockTime.format(stamp);
  return <li className="investigation-notice" data-unread={unread || undefined} data-event={item.kind}>
    <span className="notice-icon" aria-hidden="true"><EventIcon size={16} strokeWidth={1.75} /></span>
    <div className="notice-event">
      <strong>{description}</strong>
      {unread && <span className="notice-unread"><span className="screen-reader-only">Unread</span></span>}
    </div>
    <time className="notice-time" dateTime={item.createdAt} title={noticeTime.format(stamp)}>
      <span aria-hidden="true">{shortTime}<span className="notice-day">{calendarDate.format(stamp)}</span></span>
      <span className="screen-reader-only">{noticeTime.format(stamp)}</span>
    </time>
    {item.alertId && <div className="notice-context">
      <a href={alertDetailsPrefix + item.alertId} aria-label={'Open investigation ' + item.alertId + ': ' + item.title} title={item.title ?? undefined}
        onClick={event => {
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            if (item.alertId) onOpen(item.alertId);
          }
        }}><span>{item.title}</span><ArrowRight size={13} aria-hidden="true" /></a>
    </div>}
    <div className="notice-meta">
      {item.alertId && <small>{item.alertId}</small>}
      {(item.title || item.actorName || item.deadlineAt || item.syntheticTest) && <details className="notice-details">
      <summary>Details</summary>
      {item.title && <small>{item.title}</small>}
      {item.actorName && <small>{item.actorName}</small>}
      {item.deadlineAt && <small>Assignment deadline · <time dateTime={item.deadlineAt}>{noticeTime.format(new Date(item.deadlineAt))}</time></small>}
      {item.syntheticTest && <small>Simulation test case</small>}
      </details>}
    </div>
    {unread && <button type="button" className="quiet-button notice-mark"
      disabled={Boolean(marking)} title="Mark as read"
      aria-label={`Mark ${description.toLowerCase()}${item.alertId ? ` for ${item.alertId}` : ''} as read`}
      onClick={() => onMarkRead(item.id)}>
      {marking === item.id ? <span role="status">Saving…</span> : <Check size={16} aria-hidden="true" />}
    </button>}
    {!unread && <span className="screen-reader-only investigation-notice-read">Read</span>}
  </li>;
}

export default function InvestigationNotificationList({ feed, marking, error, onMarkRead, onOpen }:
  NotificationActions & { feed: NotificationFeed; error: string }) {
  const [requestedPage, setRequestedPage] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const items = unreadOnly ? feed.items.filter(item => item.readAt === null) : feed.items;
  const pages = Math.ceil(items.length / noticesPerPage);
  const page = Math.min(requestedPage, Math.max(0, pages - 1));
  if (feed.items.length === 0) return <p className="notification-empty">No investigation notifications.</p>;

  return <>
    {error && <p className="notification-empty" role="alert">{error}</p>}
    <div className="notification-filters" role="group" aria-label="Filter notifications">
      {[false, true].map(unread => <button key={String(unread)} type="button" className="quiet-button"
        aria-pressed={unread === unreadOnly} onClick={() => { setUnreadOnly(unread); setRequestedPage(0); }}>{unread ? 'Unread' : 'All'}</button>)}
    </div>
    <div className="notice-scroll">
      {items.length === 0 && <p className="notification-empty" role="status">No unread notifications.</p>}
      <ul className="investigation-notices" aria-label="Investigation notifications">
        {items.slice(page * noticesPerPage, (page + 1) * noticesPerPage).map(item =>
          <NotificationEvent key={item.id} item={item} marking={marking} onMarkRead={onMarkRead} onOpen={onOpen} />)}
      </ul>
    </div>
    <WorkspacePagination label="Notification pages" page={page} pages={pages} onChange={setRequestedPage} />
    {feed.items.length === 40 && <p className="notification-empty">Showing the latest available notifications, unread first.</p>}
  </>;
}
