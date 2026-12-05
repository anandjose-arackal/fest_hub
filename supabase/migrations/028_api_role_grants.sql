-- Table grants for Supabase's API roles.
-- Newer Supabase projects no longer grant anon/authenticated/service_role
-- access to tables created in `public`, so every read fails with
-- "42501 permission denied for table ..." — server actions then see no
-- profile and refuse with "You don't have permission to do that."
-- This restores Supabase's classic table defaults the app was built against;
-- RLS policies still decide what anon/authenticated can actually touch.
--
-- Functions are granted to service_role only. Execute for anon/authenticated
-- stays as each migration set it (e.g. 020 keeps insert_capped_registrations,
-- publish_item_results etc. service-role only — they're SECURITY DEFINER).
-- Idempotent: safe to re-run.

grant usage on schema public to anon, authenticated, service_role;

grant all on all tables    in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to service_role;

-- Tables created by later migrations get the same grants.
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to service_role;
-- An earlier version of this file granted every function to anon/authenticated.
alter default privileges in schema public revoke execute on functions from anon, authenticated;

do $$
begin
  if to_regprocedure('public.insert_capped_registrations(uuid, uuid[], uuid[], int)') is not null then
    revoke execute on function public.insert_capped_registrations(uuid, uuid[], uuid[], int) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.rebuild_shakha_standings(uuid)') is not null then
    revoke execute on function public.rebuild_shakha_standings(uuid) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.publish_item_results(uuid, text, jsonb, jsonb)') is not null then
    revoke execute on function public.publish_item_results(uuid, text, jsonb, jsonb) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.unpublish_item_results(uuid, text)') is not null then
    revoke execute on function public.unpublish_item_results(uuid, text) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.next_reg_number(uuid)') is not null then
    revoke execute on function public.next_reg_number(uuid) from public, anon, authenticated;
  end if;
end $$;
