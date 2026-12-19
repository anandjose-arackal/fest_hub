-- Registration numbers drop the "F" prefix and the leading thousand:
-- "F1111" becomes "111", "F1266" becomes "266" (formatRegNumber() in
-- src/lib/feast-data.ts is now just String(n)). The shared counter moves
-- down by 1000 with them, so the next new participant continues the series.
-- Idempotent: the renumber runs only while an "F<digits>" number remains,
-- and create or replace keeps the existing grants on next_reg_number().

do $$
begin
  if exists (select 1 from participants where registration_number ~ '^F[0-9]+$') then
    perform pg_advisory_xact_lock(hashtext('next_reg_number'));

    if exists (
      select 1 from participants p
      join participants q
        on q.registration_number = (substring(p.registration_number from 2)::int - 1000)::text
      where p.registration_number ~ '^F[0-9]+$'
    ) or exists (
      select 1 from participants
      where registration_number ~ '^F[0-9]+$' and substring(registration_number from 2)::int < 1000
    ) then
      raise exception 'Renumbering would collide or go below zero; nothing changed.';
    end if;

    update participants
       set registration_number = (substring(registration_number from 2)::int - 1000)::text
     where registration_number ~ '^F[0-9]+$';

    update feast_reg_counters
       set next_number = next_number - 1000,
           updated_at  = now()
     where next_number >= 1000;
  end if;
end $$;

create or replace function next_reg_number(p_feast_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  result int;
begin
  perform pg_advisory_xact_lock(hashtext('next_reg_number'));

  select coalesce(max(next_number), 111) into result from feast_reg_counters;

  insert into feast_reg_counters (feast_id, next_number)
  values (p_feast_id, result + 1)
  on conflict (feast_id) do update
    set next_number = excluded.next_number,
        updated_at  = now();

  return result;
end;
$$;
