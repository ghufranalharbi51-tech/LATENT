-- Apply only in the independent Phase 4 database after the operational foundation.
begin;
alter table latent_ops.engineers add job_title text, add specialization text;
alter table latent_ops.account_authorizations add approval_reference text not null
  check (btrim(approval_reference) <> '');

-- Keep the existing RLS read scopes while withholding access from disabled
-- accounts whose Supabase Auth token has not yet expired.
create function latent_ops.phase4_current_grant(p_dataset text)
returns table (staff_id text, role latent_ops.engineer_role)
language sql stable set search_path = '' as $$
  select a.staff_id, a.role from latent_ops.account_authorizations a
    join auth.users u on u.id = a.auth_user_id
  where a.dataset_key = p_dataset and a.auth_user_id = auth.uid()
    and a.authorized_at <= now() and a.revoked_at is null
    and to_jsonb(u)->>'deleted_at' is null
    and coalesce((to_jsonb(u)->>'banned_until')::timestamptz <= now(), true)
$$;

create or replace function latent_ops.my_staff_id(p_dataset text) returns text
language sql stable security definer set search_path = '' as $$
  select g.staff_id from latent_ops.phase4_current_grant(p_dataset) g
$$;

create or replace function latent_ops.my_role(p_dataset text) returns latent_ops.engineer_role
language sql stable security definer set search_path = '' as $$
  select g.role from latent_ops.phase4_current_grant(p_dataset) g
$$;

-- Called only by the service facade. Locking makes expiry/rotation, revocation, and a
-- profile write serialize against the current account grant and session.
create function latent_ops.phase4_subject(p_token_hash text, p_dataset text)
returns table (state text, staff_id text, org_role latent_ops.engineer_role)
language plpgsql volatile set search_path = '' as $$
declare
  account auth.users%rowtype;
  grant_row latent_ops.account_authorizations%rowtype;
  account_id uuid;
begin
  if not exists(select 1 from latent_ops.datasets where key = p_dataset and kind = 'operational') then
    raise exception 'Operational identity scope unavailable';
  end if;
  select s.evaluator_id into account_id from public.latent_evaluator_sessions s
    where s.token_hash = p_token_hash and s.expires_at > clock_timestamp() for share;
  if not found then return query select 'expired'::text, null::text, null::latent_ops.engineer_role; return; end if;

  select u.* into account from auth.users u where u.id = account_id for share;
  if not found or (to_jsonb(account)->>'deleted_at') is not null
     or (to_jsonb(account)->>'banned_until')::timestamptz > clock_timestamp() then
    return query select 'disabled'::text, null::text, null::latent_ops.engineer_role; return;
  end if;

  select a.* into grant_row from latent_ops.account_authorizations a
    where a.dataset_key = p_dataset and a.auth_user_id = account_id for share;
  if not found then return query select 'unlinked'::text, null::text, null::latent_ops.engineer_role; return; end if;
  if grant_row.revoked_at is not null or grant_row.authorized_at > clock_timestamp() then
    return query select 'unauthorized'::text, null::text, null::latent_ops.engineer_role; return;
  end if;
  return query select 'authorized'::text, grant_row.staff_id, grant_row.role;
end;
$$;

create function latent_ops.phase4_profile(p_dataset text, p_staff text, p_role latent_ops.engineer_role)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('datasetKey', e.dataset_key, 'staffId', e.staff_id, 'name', e.display_name,
    'role', p_role, 'organizationEmail', e.organization_email, 'extension', e.extension,
    'jobTitle', e.job_title, 'specialization', e.specialization,
    'workPhone', p.phone, 'availability', p.availability, 'qualifications', coalesce(
      (select jsonb_agg(q.category order by q.category) from latent_ops.engineer_qualifications q
       where (q.dataset_key, q.staff_id) = (e.dataset_key, e.staff_id)
         and q.verified_at <= clock_timestamp() and q.authority_reference is not null), '[]'::jsonb))
  from latent_ops.engineers e left join latent_ops.engineer_profiles p using (dataset_key, staff_id)
    where (e.dataset_key, e.staff_id) = (p_dataset, p_staff)
$$;

create function public.latent_phase4_identity(p_token_hash text, p_dataset text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare subject record;
begin
  select * into subject from latent_ops.phase4_subject(p_token_hash, p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status', subject.state); end if;
  return jsonb_build_object('status', 'authorized',
    'profile', latent_ops.phase4_profile(p_dataset, subject.staff_id, subject.org_role));
end;
$$;

create function public.latent_phase4_update_profile(p_token_hash text, p_dataset text, p_expected_staff text, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  number_text text;
  availability_value latent_ops.availability;
begin
  select * into subject from latent_ops.phase4_subject(p_token_hash, p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status', subject.state); end if;
  if subject.org_role = 'reviewer' then return jsonb_build_object('status', 'forbidden'); end if;
  if subject.staff_id is distinct from p_expected_staff then return jsonb_build_object('status', 'identity_changed'); end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb
    or exists (select 1 from jsonb_object_keys(p_changes) as field where field not in ('workPhone', 'availability')) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_changes ? 'workPhone' and jsonb_typeof(p_changes->'workPhone') not in ('null', 'string') then
    return jsonb_build_object('status', 'invalid');
  end if;
  number_text := p_changes->>'workPhone';
  if number_text is not null and (length(number_text) > 30 or number_text !~ '^\+?[0-9(][0-9 ().-]*[0-9)]$'
    or length(regexp_replace(number_text, '[^0-9]', '', 'g')) not between 7 and 15) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_changes ? 'availability' then
    if p_changes->>'availability' is null or p_changes->>'availability' not in ('available', 'busy', 'unavailable') then
      return jsonb_build_object('status', 'invalid');
    end if;
    availability_value := (p_changes->>'availability')::latent_ops.availability;
  end if;

  update latent_ops.engineer_profiles p set
    phone = case when p_changes ? 'workPhone' then number_text else p.phone end,
    availability = coalesce(availability_value, p.availability),
    updated_at = clock_timestamp()
  where (p.dataset_key, p.staff_id) = (p_dataset, subject.staff_id);
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  return jsonb_build_object('status', 'authorized',
    'profile', latent_ops.phase4_profile(p_dataset, subject.staff_id, subject.org_role));
end;
$$;

create function public.latent_phase4_case_access(p_token_hash text, p_dataset text, p_case_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  member_role latent_ops.team_role;
begin
  select * into subject from latent_ops.phase4_subject(p_token_hash, p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status', subject.state); end if;
  select m.role into member_role from latent_ops.investigation_members m
    where (m.dataset_key, m.alert_id, m.staff_id) = (p_dataset, p_case_id, subject.staff_id);
  if not exists(select 1 from latent_ops.investigations i where (i.dataset_key, i.alert_id) = (p_dataset, p_case_id))
    or (member_role is null and subject.org_role not in ('supervisor', 'reviewer')) then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'authorized', 'alertId', p_case_id, 'caseRole', member_role);
end;
$$;

revoke all on function latent_ops.phase4_current_grant(text), latent_ops.phase4_subject(text, text),
  latent_ops.phase4_profile(text, text, latent_ops.engineer_role)
  from public, anon, authenticated, service_role;
revoke all on function public.latent_phase4_identity(text, text), public.latent_phase4_update_profile(text, text, text, jsonb),
  public.latent_phase4_case_access(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.latent_phase4_identity(text, text), public.latent_phase4_update_profile(text, text, text, jsonb),
  public.latent_phase4_case_access(text, text, text) to service_role;
commit;
