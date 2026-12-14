begin;
set local search_path = latent_ops, pg_catalog;

-- Authority comes from a verified relationship in an operational dataset.
-- The lookup functions expose only the caller's current grant and scoped case access.
create function my_staff_id(p_dataset text) returns text
language sql stable security definer set search_path = ''
as $$
  select a.staff_id from latent_ops.account_authorizations a
    where a.dataset_key = p_dataset and a.auth_user_id = auth.uid()
      and a.authorized_at <= now() and a.revoked_at is null
$$;

create function my_role(p_dataset text) returns latent_ops.engineer_role
language sql stable security definer set search_path = ''
as $$
  select a.role from latent_ops.account_authorizations a
    where a.dataset_key = p_dataset and a.auth_user_id = auth.uid()
      and a.authorized_at <= now() and a.revoked_at is null
$$;

create function can_read_case(p_dataset text, p_alert text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(latent_ops.my_role(p_dataset) in ('supervisor', 'reviewer'), false)
    or exists (select 1 from latent_ops.investigation_members m
      where m.dataset_key = p_dataset and m.alert_id = p_alert and m.staff_id = latent_ops.my_staff_id(p_dataset))
$$;

-- Every table defaults to no client access, including benchmark proposals, grants and the seed ledger.
do $$
declare name text;
begin
  for name in select tablename from pg_catalog.pg_tables where schemaname = 'latent_ops' loop
    execute format('alter table latent_ops.%I enable row level security', name);
  end loop;
end;
$$;
revoke all on all tables in schema latent_ops from public, anon, authenticated, service_role;
revoke all on all functions in schema latent_ops from public, anon, authenticated, service_role;
grant usage on schema latent_ops to authenticated;
grant execute on function my_staff_id(text), my_role(text), can_read_case(text, text) to authenticated;

-- Fleet context for linked roles. Personal and case details have narrower rules.
grant select on engines, benchmark_mappings, alerts, evidence_observations, investigations,
  investigation_members, inspections, completion_snapshots, escalation_notifications,
  engineers, engineer_profiles, engineer_qualifications to authenticated;
grant select (dataset_key, event_id, alert_id, dataset_kind, origin, occurred_at, kind, actor_staff_id, subject_staff_id)
  on activity_events to authenticated;
create policy read_engines on engines for select to authenticated using (my_staff_id(dataset_key) is not null);
create policy read_mappings on benchmark_mappings for select to authenticated using (my_staff_id(dataset_key) is not null);
create policy read_alerts on alerts for select to authenticated using (my_staff_id(dataset_key) is not null);
create policy read_own_engineer on engineers for select to authenticated using (staff_id = my_staff_id(dataset_key));
create policy read_own_profile on engineer_profiles for select to authenticated using (staff_id = my_staff_id(dataset_key));
create policy read_own_qualifications on engineer_qualifications for select to authenticated using (staff_id = my_staff_id(dataset_key));
create policy read_case_evidence on evidence_observations for select to authenticated using (can_read_case(dataset_key, alert_id));
create policy read_case on investigations for select to authenticated using (can_read_case(dataset_key, alert_id));
create policy read_case_team on investigation_members for select to authenticated using (can_read_case(dataset_key, alert_id));
create policy read_inspection on inspections for select to authenticated using (
  can_read_case(dataset_key, alert_id) or exists (
    select 1 from completion_snapshots snapshot where snapshot.dataset_key = inspections.dataset_key
      and snapshot.alert_id = inspections.alert_id and snapshot.inspection_no = inspections.inspection_no
  )
);
create policy read_completion on completion_snapshots for select to authenticated using (
  can_read_case(dataset_key, alert_id)
  or team @> jsonb_build_array(jsonb_build_object('staff_id', my_staff_id(dataset_key)))
);
create policy read_case_activity on activity_events for select to authenticated using (can_read_case(dataset_key, alert_id));
create policy read_own_escalations on escalation_notifications for select to authenticated
  using (recipient_staff_id = my_staff_id(dataset_key) and my_role(dataset_key) = 'supervisor');

commit;
