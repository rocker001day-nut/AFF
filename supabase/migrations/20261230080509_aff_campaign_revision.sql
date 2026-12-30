-- A nullable stamp avoids rewriting historical reports. Their existing id
-- identifies the original version until the first subsequent write.
set local lock_timeout = '3s';
create schema if not exists aff_campaign_private;
revoke all on schema aff_campaign_private from public, anon, authenticated;

create or replace function aff_campaign_private.stamp_revision()
returns trigger
language plpgsql security invoker set search_path = ''
as $stamp$
begin
  new.aff_revision := pg_catalog.gen_random_uuid();
  return new;
end;
$stamp$;
revoke all on function aff_campaign_private.stamp_revision() from public, anon, authenticated;

alter table public.campaign_data add column if not exists aff_revision uuid;
create or replace trigger aff_campaign_stamp_revision
before insert or update on public.campaign_data
for each row execute function aff_campaign_private.stamp_revision();

-- Match the date-range query within the caller's existing RLS scope.
create index if not exists aff_campaign_owner_date_idx
  on public.campaign_data (user_id, record_date, created_at desc);
notify pgrst, 'reload schema';
