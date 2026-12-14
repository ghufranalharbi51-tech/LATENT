-- Require canonical shape for new or changed phone values without rewriting legacy rows.
-- The API still performs country-specific validation using the full numbering metadata.
create function latent_ops.enforce_profile_phone_e164()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.phone is not distinct from old.phone then
    return new;
  end if;
  if new.phone is not null and new.phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise check_violation using message = 'Invalid work phone storage format';
  end if;
  return new;
end;
$$;

revoke all on function latent_ops.enforce_profile_phone_e164() from public, anon, authenticated;

create trigger enforce_profile_phone_e164
before insert or update of phone on latent_ops.engineer_profiles
for each row execute function latent_ops.enforce_profile_phone_e164();
