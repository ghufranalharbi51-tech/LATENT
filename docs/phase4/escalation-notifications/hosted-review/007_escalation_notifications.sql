begin;

-- Policies require a designated, currently authorized supervisor before delivery.
-- A null recipient keeps an existing policy ineligible for delivery.
alter table latent_ops.escalation_policies add column notification_recipient_staff_id text;
alter table latent_ops.escalation_policies add foreign key (dataset_key,notification_recipient_staff_id)
  references latent_ops.engineers(dataset_key,staff_id);
alter table latent_ops.escalation_policies add check (
  dataset_kind = 'operational' or notification_recipient_staff_id is null);

-- The authenticated lifecycle audit is the durable source of each notice.
-- Keep read receipts separately so inbox trouble cannot affect a case mutation.
create table latent_ops.investigation_notification_reads (
  dataset_key text,
  event_id text,
  recipient_staff_id text,
  recipient_user_id uuid not null,
  read_at timestamptz not null,
  primary key (dataset_key,event_id,recipient_staff_id),
  foreign key (dataset_key,event_id) references latent_ops.activity_events(dataset_key,event_id),
  foreign key (dataset_key,recipient_staff_id,recipient_user_id)
    references latent_ops.account_authorizations(dataset_key,staff_id,auth_user_id)
);
alter table latent_ops.investigation_notification_reads enable row level security;
revoke all on latent_ops.investigation_notification_reads from public, anon, authenticated, service_role;
-- Keep the original recipient-only read policy and restrict synthetic case scope.
create policy escalation_lifecycle_test_scope on latent_ops.escalation_notifications as restrictive for select to authenticated
  using (latent_ops.can_read_lifecycle_test(dataset_key,alert_id));

create function latent_ops.phase4_notification_rows(
  p_dataset text, p_staff text, p_role latent_ops.engineer_role, p_user uuid, p_notice text)
returns table (
  id text, case_id text, kind text, created_at timestamptz, read_at timestamptz,
  case_title text, actor_name text, deadline_at timestamptz, synthetic_test boolean)
language sql stable set search_path = '' as $$
  with recipient as (
    select a.authorized_at from latent_ops.account_authorizations a
    where (a.dataset_key,a.staff_id,a.auth_user_id) = (p_dataset,p_staff,p_user) and a.revoked_at is null
  ), lifecycle as (
    select 'event-' || e.event_id as id,e.alert_id,e.kind,e.occurred_at,r.read_at,
      a.title,n.display_name,
      p_role = 'supervisor' or exists(select 1 from latent_ops.investigation_members m
        where (m.dataset_key,m.alert_id,m.staff_id) = (p_dataset,e.alert_id,p_staff)) as case_read,
      (e.kind = 'collaborator_removed' and e.subject_staff_id = p_staff)
        or (e.kind in ('lead_transferred','case_reopened')
          and (e.lifecycle_details->'fromTeam') @> jsonb_build_array(jsonb_build_object('staffId',p_staff))
          and not (e.lifecycle_details->'toTeam') @> jsonb_build_array(jsonb_build_object('staffId',p_staff))
        ) as access_ended
    from latent_ops.activity_events e
    join recipient g on e.occurred_at >= g.authorized_at
    join latent_ops.alerts a using (dataset_key,alert_id)
    join latent_ops.engineers n on (n.dataset_key,n.staff_id) = (p_dataset,e.actor_staff_id)
    left join latent_ops.investigation_notification_reads r
      on (r.dataset_key,r.event_id,r.recipient_staff_id,r.recipient_user_id) = (p_dataset,e.event_id,p_staff,p_user)
    where e.dataset_key = p_dataset and e.dataset_kind = 'operational'
      and e.origin = 'authenticated_activity' and e.operation_id is not null and e.actor_staff_id <> p_staff
      and (p_notice is null or e.event_id = substring(p_notice from 7) and p_notice like 'event-%')
      and (
        (e.kind = 'ownership_assigned' and e.subject_staff_id = p_staff)
        or (e.kind in ('lead_transferred','collaborator_added','collaborator_removed','case_closed')
          and (e.subject_staff_id = p_staff
            or (e.lifecycle_details->'toTeam') @> jsonb_build_array(jsonb_build_object('staffId',p_staff))
            or (e.kind = 'lead_transferred' and (e.lifecycle_details->'fromTeam')
              @> jsonb_build_array(jsonb_build_object('staffId',p_staff,'role','lead')))))
        or (e.kind = 'case_closed' and p_role = 'supervisor' and p_staff = (
          select assigned.actor_staff_id from latent_ops.activity_events assigned
          where (assigned.dataset_key,assigned.alert_id,assigned.kind) = (e.dataset_key,e.alert_id,'ownership_assigned')
            and assigned.case_revision < e.case_revision
          order by assigned.case_revision desc limit 1
        ))
        or (e.kind = 'case_reopened'
          and (e.lifecycle_details->'fromTeam') @> jsonb_build_array(jsonb_build_object('staffId',p_staff)))
      )
  ), notices as (
    select l.id,l.alert_id,
      case when l.case_read then l.kind else 'access_ended' end as kind,
      l.occurred_at,l.read_at,case when l.case_read then l.title end as title,
      case when l.case_read then l.display_name end as actor_name,null::timestamptz as deadline_at
    from lifecycle l where l.case_read or l.access_ended
    union all
    select 'escalation-' || n.notification_id,n.alert_id,n.kind,n.created_at,n.read_at,a.title,null,n.deadline_at
    from latent_ops.escalation_notifications n join recipient g on n.created_at >= g.authorized_at
    join latent_ops.alerts a using (dataset_key,alert_id)
    where (n.dataset_key,n.recipient_staff_id) = (p_dataset,p_staff) and p_role = 'supervisor'
      and (p_notice is null or n.notification_id = substring(p_notice from 12) and p_notice like 'escalation-%')
  )
  select n.*,n.alert_id like 'LIFE-TEST-%' from notices n
  where n.alert_id not like 'LIFE-TEST-%' or exists (
    select 1 from latent_ops.lifecycle_test_authorizations t
    where (t.dataset_key,t.alert_id,t.staff_id,t.auth_user_id) = (p_dataset,n.alert_id,p_staff,p_user)
      and t.revoked_at is null and t.approved_at <= statement_timestamp());
$$;

create function public.latent_phase4_notifications(
  p_token_hash text, p_dataset text, p_expected_staff text, p_mark_read text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  account_id uuid;
  item record;
  marked_at timestamptz;
begin
  if not exists(select 1 from latent_ops.datasets d where d.key = p_dataset and d.kind = 'operational') then
    return jsonb_build_object('status','not_found');
  end if;
  select * into subject from latent_ops.phase4_subject(p_token_hash,p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status',subject.state); end if;
  if subject.staff_id is distinct from p_expected_staff then return jsonb_build_object('status','identity_changed'); end if;
  select s.evaluator_id into account_id from public.latent_evaluator_sessions s where s.token_hash = p_token_hash;

  if p_mark_read is not null then
    if p_mark_read !~ '^(event|escalation)-[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
      return jsonb_build_object('status','invalid');
    end if;
    select * into item from latent_ops.phase4_notification_rows(p_dataset,subject.staff_id,subject.org_role,account_id,p_mark_read);
    if not found then return jsonb_build_object('status','not_found'); end if;
    if item.case_id like 'LIFE-TEST-%'
      and not latent_ops.lifecycle_enrolled(p_dataset,item.case_id,subject.staff_id,account_id) then
      return jsonb_build_object('status','not_found');
    end if;
    -- Recheck access after locking against a concurrent membership change.
    perform 1 from latent_ops.investigations i where (i.dataset_key,i.alert_id) = (p_dataset,item.case_id) for share;
    select * into item from latent_ops.phase4_notification_rows(p_dataset,subject.staff_id,subject.org_role,account_id,p_mark_read);
    if not found then return jsonb_build_object('status','not_found'); end if;

    if item.read_at is not null then
      return jsonb_build_object('status','saved','readAt',item.read_at);
    end if;
    if p_mark_read like 'event-%' then
      insert into latent_ops.investigation_notification_reads
        values(p_dataset,substring(p_mark_read from 7),subject.staff_id,account_id,greatest(clock_timestamp(),item.created_at))
        on conflict (dataset_key,event_id,recipient_staff_id) do nothing returning read_at into marked_at;
      if marked_at is null then
        select r.read_at into marked_at from latent_ops.investigation_notification_reads r
          where (r.dataset_key,r.event_id,r.recipient_staff_id,r.recipient_user_id) =
            (p_dataset,substring(p_mark_read from 7),subject.staff_id,account_id);
      end if;
    else
      update latent_ops.escalation_notifications n set read_at = greatest(clock_timestamp(),n.created_at)
        where (n.dataset_key,n.notification_id,n.recipient_staff_id) = (p_dataset,substring(p_mark_read from 12),subject.staff_id)
          and n.read_at is null returning n.read_at into marked_at;
      if marked_at is null then
        select n.read_at into marked_at from latent_ops.escalation_notifications n
          where (n.dataset_key,n.notification_id,n.recipient_staff_id) = (p_dataset,substring(p_mark_read from 12),subject.staff_id);
      end if;
    end if;
    if marked_at is null then return jsonb_build_object('status','unavailable'); end if;
    return jsonb_build_object('status','saved','readAt',marked_at);
  end if;

  return (with inbox as materialized (
    select * from latent_ops.phase4_notification_rows(p_dataset,subject.staff_id,subject.org_role,account_id,null)
  )
  select jsonb_build_object('status','available','unread', (select count(*) from inbox where read_at is null),
    'items',coalesce(jsonb_agg(jsonb_build_object(
      'id',i.id,'kind',i.kind,'createdAt',i.created_at,'readAt',i.read_at,
      'alertId',case when i.case_title is not null then i.case_id end,'title',i.case_title,
      'actorName',i.actor_name,'deadlineAt',i.deadline_at,'syntheticTest',i.case_title is not null and i.synthetic_test)
      order by i.read_at is not null,i.created_at desc,i.id),'[]'))
  from (select * from inbox order by read_at is not null,created_at desc,id limit 40) i);
end;
$$;

-- Database-owner job entry point. It only writes notice and system activity rows.
-- Stage 4's lock on the same investigation serializes it with assignment.
create function latent_ops.process_assignment_escalations(p_dataset text, p_batch_size integer default 100)
returns integer language plpgsql set search_path = '' as $$
declare
  due record;
  created_id text;
  run_at timestamptz := clock_timestamp();
  delivered integer := 0;
begin
  if p_batch_size is null or p_batch_size not between 1 and 500 or not exists(
    select 1 from latent_ops.datasets d where d.key = p_dataset and d.kind = 'operational') then
    raise exception 'An operational namespace and a valid batch size are required' using errcode = '22023';
  end if;
  for due in
    select a.alert_id,a.assignment_deadline,p.notification_recipient_staff_id as staff_id
    from latent_ops.investigations i
    join latent_ops.alerts a using (dataset_key,alert_id)
    join latent_ops.escalation_policies p using (dataset_key,policy_id)
    join latent_ops.account_authorizations g on (g.dataset_key,g.staff_id) = (p_dataset,p.notification_recipient_staff_id)
    join auth.users u on u.id = g.auth_user_id
    where i.dataset_key = p_dataset and i.status = 'open' and i.assigned_at is null
      and a.priority in ('high','medium') and a.assignment_deadline <= run_at
      and p.dataset_kind = 'operational' and p.production_approved
      and g.role = 'supervisor' and g.authorized_at <= run_at and g.revoked_at is null
      and (to_jsonb(u)->>'deleted_at') is null
      and coalesce((to_jsonb(u)->>'banned_until')::timestamptz <= run_at,true)
      and (a.alert_id not like 'LIFE-TEST-%' or latent_ops.lifecycle_enrolled(p_dataset,a.alert_id,g.staff_id,g.auth_user_id))
      and not exists(select 1 from latent_ops.completion_snapshots c where (c.dataset_key,c.alert_id) = (p_dataset,a.alert_id))
      and not exists(select 1 from latent_ops.activity_events e where (e.dataset_key,e.alert_id,e.kind) = (p_dataset,a.alert_id,'ownership_assigned'))
      and not exists(select 1 from latent_ops.escalation_notifications n
        where (n.dataset_key,n.alert_id,n.kind,n.deadline_at) = (p_dataset,a.alert_id,'assignment_escalation',a.assignment_deadline))
    order by a.assignment_deadline,a.alert_id
    limit p_batch_size
    for update of i skip locked
    for share of a,p,g,u
  loop
    -- Recheck after acquiring the case lock, including a completion that committed
    -- after the runner's initial scan began.
    if exists(select 1 from latent_ops.completion_snapshots c where (c.dataset_key,c.alert_id) = (p_dataset,due.alert_id))
      or exists(select 1 from latent_ops.activity_events e where (e.dataset_key,e.alert_id,e.kind) = (p_dataset,due.alert_id,'ownership_assigned')) then
      continue;
    end if;
    insert into latent_ops.escalation_notifications(dataset_key,notification_id,alert_id,recipient_staff_id,kind,deadline_at,created_at)
      values(p_dataset,gen_random_uuid()::text,due.alert_id,due.staff_id,'assignment_escalation',due.assignment_deadline,run_at)
      on conflict (dataset_key,alert_id,kind,deadline_at) do nothing returning notification_id into created_id;
    if created_id is not null then
      insert into latent_ops.activity_events(dataset_key,event_id,alert_id,dataset_kind,origin,occurred_at,kind,subject_staff_id)
        values(p_dataset,gen_random_uuid()::text,due.alert_id,'operational','system_event',run_at,'assignment_escalated',due.staff_id);
      delivered := delivered + 1;
    end if;
  end loop;
  return delivered;
end;
$$;

revoke all on function latent_ops.phase4_notification_rows(text,text,latent_ops.engineer_role,uuid,text),
  latent_ops.process_assignment_escalations(text,integer), public.latent_phase4_notifications(text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_notifications(text,text,text,text) to service_role;

commit;
