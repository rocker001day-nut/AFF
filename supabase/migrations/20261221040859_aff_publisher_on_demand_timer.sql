-- Run the AFF worker only while a posted batch has pending deliveries
-- or an Upload-Post result needs reconciliation. No new periodic janitor.
create schema if not exists aff_publisher_private;
revoke all on schema aff_publisher_private from public, anon, authenticated, service_role;

create or replace function aff_publisher_private.sync_timer()
returns timestamptz
language plpgsql security definer set search_path = ''
as $sync$
declare
  target cron.job%rowtype;
  due timestamptz;
  cadence text;
begin
  -- Serialize concurrent enqueue / completion, then read a fresh queue snapshot.
  perform pg_catalog.pg_advisory_xact_lock(116223340, 72015);
  select * into strict target from cron.job
    where jobname='aff-facebook-publisher' and username=current_user;
  select min(next_due) into due from (
    select min(j.scheduled_at) as next_due
    from public.facebook_publisher_jobs j
    join public.facebook_publisher_batches b on b.id=j.batch_id
    where j.status='queued' and b.status='queued'
    union all
    select min(j.finished_at) + interval '30 seconds'
    from public.facebook_publisher_jobs j
    join public.facebook_publisher_pages p on (p.id,p.connected_by)=(j.page_id,j.connected_by)
    where j.status='uncertain' and p.provider='upload-post' and j.finished_at is not null
  ) pending;
  cadence := case
    when due is null or due > clock_timestamp() + interval '61 minutes' then '0 * * * *'
    when due > clock_timestamp() + interval '16 minutes' then '*/15 * * * *'
    when due > clock_timestamp() + interval '65 seconds' then '* * * * *'
    else '5 seconds'
  end;
  if target.active is distinct from (due is not null) or target.schedule is distinct from cadence then
    perform cron.alter_job(job_id := target.jobid, schedule := cadence, active := (due is not null));
  end if;
  return due;
end;
$sync$;

create or replace function aff_publisher_private.queue_changed()
returns trigger
language plpgsql security definer set search_path = ''
as $wake$
begin
  perform aff_publisher_private.sync_timer();
  return null;
end;
$wake$;

create or replace function aff_publisher_private.tick()
returns void language plpgsql security invoker set search_path = ''
as $tick$
declare
  due timestamptz;
  target_id bigint;
begin
  due := aff_publisher_private.sync_timer();
  select jobid into strict target_id from cron.job
    where jobname='aff-facebook-publisher' and username=current_user;
  -- Keep the 1,000 most recent runs. Only compact runs of this new wrapper,
  -- never other cron jobs, the previous command, or an in-flight run.
  delete from cron.job_run_details h
  where h.jobid=target_id and h.username=current_user
    and h.command='select aff_publisher_private.tick();'
    and h.end_time is not null and h.status in ('succeeded','failed')
    and h.runid in (
      select r.runid from cron.job_run_details r
      where r.jobid=target_id and r.username=current_user
      order by r.runid desc offset 1000 limit 32
    );
  if due is not null and due <= clock_timestamp() then
    perform net.http_post(
      url := 'https://txbsrtunejnqaheuohck.supabase.co/functions/v1/facebook-publisher?action=worker',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-aff-worker-token',(select worker_token from public.facebook_publisher_internal where id=1)
      ),
      body := '{}'::jsonb
    );
  end if;
end;
$tick$;

revoke all on function aff_publisher_private.sync_timer() from public, anon, authenticated, service_role;
revoke all on function aff_publisher_private.queue_changed() from public, anon, authenticated, service_role;
revoke all on function aff_publisher_private.tick() from public, anon, authenticated, service_role;

create trigger aff_timer_on_jobs
  after insert or delete or update of status, scheduled_at, finished_at, batch_id, page_id, connected_by
  on public.facebook_publisher_jobs for each statement
  execute function aff_publisher_private.queue_changed();
create trigger aff_timer_on_batches
  after insert or delete or update of status
  on public.facebook_publisher_batches for each statement
  execute function aff_publisher_private.queue_changed();
create trigger aff_timer_on_provider
  after update of provider
  on public.facebook_publisher_pages for each statement
  execute function aff_publisher_private.queue_changed();

do $setup$
declare
  target_id bigint;
begin
  select jobid into strict target_id from cron.job
    where jobname='aff-facebook-publisher' and username=current_user
      and command like '%/functions/v1/facebook-publisher?action=worker%';
  perform cron.alter_job(job_id := target_id, command := 'select aff_publisher_private.tick();');
  perform aff_publisher_private.sync_timer();
end;
$setup$;
