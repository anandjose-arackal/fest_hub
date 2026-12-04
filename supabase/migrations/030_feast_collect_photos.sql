-- Per-fest switch for the participant photo upload on every registration
-- form (portal + admin). Default on, so existing fests keep asking.
-- Idempotent: safe to re-run.
alter table public.feasts add column if not exists collect_photos boolean not null default true;
