-- Dedicated Phase 4 only; review and test on disposable DB before hosted apply.
begin;
create function public.latent_phase4_ux_monitoring(p_token_hash text,p_dataset text,p_expected_staff text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  subject record;
  result jsonb;
begin
  if p_dataset is distinct from 'phase4_development' then return jsonb_build_object('status','not_found'); end if;
  select * into subject from latent_ops.phase4_subject(p_token_hash,p_dataset);
  if subject.state <> 'authorized' then return jsonb_build_object('status',subject.state); end if;
  if subject.staff_id is distinct from p_expected_staff then return jsonb_build_object('status','identity_changed'); end if;
  if subject.org_role <> 'supervisor' then return jsonb_build_object('status','forbidden'); end if;
  -- Only explicit saved study snapshots, never raw text or per-account results.
  -- Time window is based on server receipt, not untrusted browser timestamps.
  with entries as (
    select b.session_id, e->>'timestamp' as event_time, e->>'page' as page, e->>'category' as category,
      (e->>'observed' in ('5 proposal validation errors within 60 seconds.','5 failed sign-in attempts within 60 seconds.','Automatic contrast after repeated form errors')) as auto_contrast
    from public.ux_event_batches b
    join public.latent_evaluator_sessions s on s.storage_scope=b.session_id
    join latent_ops.account_authorizations a on a.auth_user_id=s.evaluator_id
      and a.dataset_key=p_dataset and a.revoked_at is null and a.authorized_at<=now()
    join auth.users u on u.id=a.auth_user_id
      and to_jsonb(u)->>'deleted_at' is null
      and coalesce((to_jsonb(u)->>'banned_until')::timestamptz<=now(),true)
    cross join lateral jsonb_array_elements(b.entries) e
    where b.created_at >= now()-interval '30 days' and b.created_at<=now()
      and e->>'timestamp' is not null
      and e->>'page' in ('login','dashboard','engine-details','alert-details','alert-history','alert-evidence','decision-assistant','engineer-profile','ux-monitoring')
      and e->>'category' in ('Validation','Submission','Unavailable action','Repeated control','Navigation','Accessibility','Hesitation')
      and e->>'status' in ('shown','dismissed')
  ), events as (
    -- Manual and automatic snapshots may contain the same episode.
    select session_id,event_time,page,category,bool_or(coalesce(auto_contrast,false)) as auto_contrast
    from entries group by session_id,event_time,page,category
  )
  select jsonb_build_object('status','available','windowDays',30,
    'accounts',count(distinct session_id),'events',count(*),
    'repeatedErrors',count(*) filter(where category in ('Validation','Submission')),
    'hesitation',count(*) filter(where category='Hesitation'),
    'guidance',count(*) filter(where category<>'Accessibility'),
    'contrast',count(*) filter(where category='Accessibility' and auto_contrast),
    'unclassifiedAccessibility',count(*) filter(where category='Accessibility' and not auto_contrast))
  into result from events;
  return result;
end;
$$;
revoke all on function public.latent_phase4_ux_monitoring(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.latent_phase4_ux_monitoring(text,text,text) to service_role;
commit;
