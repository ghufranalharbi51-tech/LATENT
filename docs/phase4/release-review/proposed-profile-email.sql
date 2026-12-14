-- Owner review only. Dedicated LATENT-Phase4 project <dedicated-simulation-project-ref>.
-- Run only after separate approval. These are the existing confirmed simulation accounts.
begin;
do $$
declare
  eligible integer;
begin
  select count(*) into eligible
  from latent_ops.engineers e
  join latent_ops.account_authorizations a using (dataset_key, staff_id)
  join auth.users u on u.id = a.auth_user_id
  where e.dataset_key = 'phase4_development' and a.revoked_at is null
    and u.email_confirmed_at is not null
    and (e.staff_id, lower(u.email)) in (
      ('TEST-ENG-001', 'engineer01@latent.example'),
      ('TEST-SUP-001', 'supervisor01@latent.example')
    )
    and (e.organization_email is null or lower(e.organization_email) = lower(u.email));
  if eligible <> 2 then
    raise exception 'Expected exactly two confirmed existing Phase 4 links and no conflicting directory email';
  end if;

  update latent_ops.engineers e
  set organization_email = lower(u.email)
  from latent_ops.account_authorizations a
  join auth.users u on u.id = a.auth_user_id
  where (e.dataset_key, e.staff_id) = (a.dataset_key, a.staff_id)
    and e.dataset_key = 'phase4_development' and a.revoked_at is null
    and u.email_confirmed_at is not null and e.organization_email is null
    and (e.staff_id, lower(u.email)) in (
      ('TEST-ENG-001', 'engineer01@latent.example'),
      ('TEST-SUP-001', 'supervisor01@latent.example')
    );
end
$$;
commit;
