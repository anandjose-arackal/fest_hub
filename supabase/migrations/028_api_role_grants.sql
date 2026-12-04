-- Table/function grants for Supabase's API roles.
-- Newer Supabase projects no longer grant anon/authenticated/service_role
-- access to tables created in `public`, so every read fails with
-- "42501 permission denied for table ..." — server actions then see no
-- profile and refuse with "You don't have permission to do that."
-- This restores Supabase's classic defaults the app was built against;
-- RLS policies still decide what anon/authenticated can actually touch.
-- Idempotent: safe to re-run.

grant usage on schema public to anon, authenticated, service_role;

grant all on all tables    in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all functions in schema public to anon, authenticated, service_role;

-- Tables/functions created by later migrations get the same grants.
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
