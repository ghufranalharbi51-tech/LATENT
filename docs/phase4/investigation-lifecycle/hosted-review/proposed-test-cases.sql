-- Execute only after the owner separately authorizes these two test cases
-- in the dedicated LATENT-Phase4 project. Do not run against Phase 3.
begin;
do $$
begin
  if not exists (select 1 from latent_ops.datasets where key = 'phase4_development' and kind = 'operational')
    or to_regclass('latent_ops.lifecycle_test_authorizations') is null then
    raise exception 'Phase 4 operational namespace and migration 006 are required';
  end if;
  if (select count(*) from latent_ops.account_authorizations a
      join latent_ops.engineers e using (dataset_key,staff_id)
      join auth.users u on u.id = a.auth_user_id
      where a.dataset_key = 'phase4_development' and a.revoked_at is null and a.authorized_at <= now()
        and (to_jsonb(u)->>'deleted_at') is null
        and coalesce((to_jsonb(u)->>'banned_until')::timestamptz <= now(),true)
        and (a.staff_id,e.display_name,a.role) in
          (('TEST-ENG-001','Alex Morgan','engineer'),('TEST-SUP-001','James Carter','supervisor'))) <> 2 then
    raise exception 'Verify the two existing Phase 4 test identities before provisioning';
  end if;
  if exists (select 1 from latent_ops.engines where (dataset_key,engine_id) = ('phase4_development','LIFE-TEST-ENGINE'))
    or exists (select 1 from latent_ops.alerts where dataset_key = 'phase4_development'
      and alert_id in ('LIFE-TEST-001','LIFE-TEST-002')) then
    raise exception 'Reserved test records already exist. Verify them and preserve their history.';
  end if;
end;
$$;
insert into latent_ops.engines(dataset_key,engine_id,operational_identity)
  values ('phase4_development','LIFE-TEST-ENGINE','fictional');
insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at)
  values
  ('phase4_development','LIFE-TEST-001','LIFE-TEST-ENGINE','Synthetic lifecycle test · Thermal workflow','thermal','high',transaction_timestamp()),
  ('phase4_development','LIFE-TEST-002','LIFE-TEST-ENGINE','Synthetic lifecycle test · Vibration workflow','vibration','medium',transaction_timestamp());
insert into latent_ops.investigations(dataset_key,alert_id)
  values ('phase4_development','LIFE-TEST-001'),('phase4_development','LIFE-TEST-002');
insert into latent_ops.lifecycle_test_authorizations(dataset_key,alert_id,staff_id,auth_user_id,approval_reference)
  select a.dataset_key, cases.alert_id, a.staff_id, a.auth_user_id, 'Owner-approved Stage 4 hosted acceptance'
  from latent_ops.account_authorizations a
  cross join (values ('LIFE-TEST-001'),('LIFE-TEST-002')) cases(alert_id)
  where a.dataset_key = 'phase4_development' and a.staff_id in ('TEST-ENG-001','TEST-SUP-001')
    and a.revoked_at is null and a.authorized_at <= now();
commit;
