begin;
set local search_path = latent_ops, pg_catalog;

create function keep_history() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end;
$$;

create trigger keep_inspections before update or delete on inspections
  for each row execute function keep_history();
create trigger keep_completions before update or delete on completion_snapshots
  for each row execute function keep_history();
create trigger keep_activity before update or delete on activity_events
  for each row execute function keep_history();

create function check_case_transition() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'open' then
      raise exception 'A case must start open' using errcode = '23514';
    end if;
  elsif (old.dataset_key, old.alert_id) is distinct from (new.dataset_key, new.alert_id) then
    raise exception 'Case identity is immutable' using errcode = '23514';
  elsif old.status = 'open' and new.status = 'closed' then
    raise exception 'Assign the case before closing it' using errcode = '23514';
  elsif old.status = 'closed' and new.status = 'closed' and old is distinct from new then
    raise exception 'Reopen a closed case before changing its status or assignment' using errcode = '23514';
  end if;

  if new.assigned_at < (select a.created_at from latent_ops.alerts a
      where a.dataset_key = new.dataset_key and a.alert_id = new.alert_id) then
    raise exception 'Assignment predates the alert' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger case_transition before insert or update on investigations
  for each row execute function check_case_transition();

create function lock_case_for_membership() returns trigger
language plpgsql set search_path = ''
as $$
declare current_status latent_ops.case_status;
begin
  if tg_op = 'UPDATE' and (old.dataset_key, old.alert_id, old.staff_id)
      is distinct from (new.dataset_key, new.alert_id, new.staff_id) then
    raise exception 'Membership identity is immutable' using errcode = '23514';
  end if;
  select i.status into current_status from latent_ops.investigations i
    where i.dataset_key = coalesce(new.dataset_key, old.dataset_key)
      and i.alert_id = coalesce(new.alert_id, old.alert_id)
    for update;
  if current_status = 'closed' then
    raise exception 'Reopen a closed case before changing its team' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger serialize_membership before insert or update or delete on investigation_members
  for each row execute function lock_case_for_membership();

create function check_case_team() returns trigger
language plpgsql set search_path = ''
as $$
declare
  current_case latent_ops.investigations%rowtype;
  member_count integer;
  lead_count integer;
  invalid_join boolean;
begin
  select * into current_case from latent_ops.investigations
    where dataset_key = coalesce(new.dataset_key, old.dataset_key)
      and alert_id = coalesce(new.alert_id, old.alert_id);
  if not found then return null; end if;
  select count(*), count(*) filter (where role = 'lead'),
    coalesce(bool_or(joined_at < current_case.assigned_at or joined_at > current_case.closed_at), false)
    into member_count, lead_count, invalid_join
    from latent_ops.investigation_members m
    where m.dataset_key = current_case.dataset_key and m.alert_id = current_case.alert_id;
  if (current_case.status = 'open' and member_count <> 0)
     or (current_case.status <> 'open' and lead_count <> 1)
     or invalid_join then
    raise exception 'Case % has an invalid team for status %', current_case.alert_id, current_case.status
      using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger case_team after insert or update on investigations
  deferrable initially deferred for each row execute function check_case_team();
create constraint trigger membership_team after insert or update or delete on investigation_members
  deferrable initially deferred for each row execute function check_case_team();

create function record_case_completion() returns trigger
language plpgsql set search_path = ''
as $$
declare
  lead_id text;
  inspection latent_ops.inspections%rowtype;
  team jsonb;
begin
  if new.status <> 'closed' or old.status = 'closed' then return new; end if;
  select m.staff_id into lead_id from latent_ops.investigation_members m
    where m.dataset_key = new.dataset_key and m.alert_id = new.alert_id and m.role = 'lead';
  select * into inspection from latent_ops.inspections i
    where i.dataset_key = new.dataset_key and i.alert_id = new.alert_id and i.inspection_no = new.inspection_no;
  if lead_id is null or inspection.inspection_no is null or inspection.recorded_by <> lead_id
     or inspection.recorded_at < new.assigned_at or inspection.recorded_at > new.closed_at then
    raise exception 'Closure requires a current lead and that lead''s inspection within the assignment window'
      using errcode = '23514';
  end if;
  select jsonb_agg(jsonb_build_object(
      'staff_id', m.staff_id, 'display_name', e.display_name, 'role', m.role,
      'joined_at', to_char(m.joined_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      order by m.role, m.staff_id)
    into team
    from latent_ops.investigation_members m join latent_ops.engineers e using (dataset_key, staff_id)
    where m.dataset_key = new.dataset_key and m.alert_id = new.alert_id;
  insert into latent_ops.completion_snapshots
    values (new.dataset_key, new.alert_id, new.inspection_no, new.assigned_at, new.closed_at, lead_id, team);
  return new;
end;
$$;
create trigger case_completion after update of status on investigations
  for each row execute function record_case_completion();

create function check_event_source() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.occurred_at < (select created_at from latent_ops.alerts
      where dataset_key = new.dataset_key and alert_id = new.alert_id) then
    raise exception 'Activity predates its alert' using errcode = '23514';
  end if;
  if new.origin = 'authenticated_activity' and not exists (
      select 1 from latent_ops.account_authorizations a
      where a.dataset_key = new.dataset_key and a.staff_id = new.actor_staff_id and a.auth_user_id = new.actor_user_id
        and a.authorized_at <= new.occurred_at and (a.revoked_at is null or a.revoked_at > new.occurred_at)
  ) then
    raise exception 'Activity requires an authorized account at the event time' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger event_source before insert on activity_events for each row execute function check_event_source();

create function check_notification_recipient() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.dataset_key, new.notification_id, new.alert_id, new.recipient_staff_id, new.kind, new.deadline_at, new.created_at)
      is distinct from (old.dataset_key, old.notification_id, old.alert_id, old.recipient_staff_id, old.kind, old.deadline_at, old.created_at) then
      raise exception 'A recorded escalation identity and deadline are immutable' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.deadline_at is distinct from (select a.assignment_deadline from latent_ops.alerts a
      where a.dataset_key = new.dataset_key and a.alert_id = new.alert_id) then
    raise exception 'Escalation requires the case assignment deadline at creation' using errcode = '23514';
  end if;
  if not exists (
    select 1 from latent_ops.datasets d
      join latent_ops.engineers e on e.dataset_key = d.key
      left join latent_ops.account_authorizations a using (dataset_key, staff_id)
    where d.key = new.dataset_key and e.staff_id = new.recipient_staff_id
      and ((d.kind = 'synthetic_training' and e.directory_role = 'supervisor')
        or (d.kind = 'operational' and a.role = 'supervisor' and a.authorized_at <= new.created_at
          and (a.revoked_at is null or a.revoked_at > new.created_at)))
  ) then
    raise exception 'Escalation recipient must be a supervisor for the dataset' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger notification_recipient before insert or update on escalation_notifications
  for each row execute function check_notification_recipient();

commit;
