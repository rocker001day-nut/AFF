-- Private, lossless cold archive for completed empty polls. No periodic writer.
-- The repeated command is stored once per block. Keep the original identity and timestamps.
create table aff_publisher_private.idle_blocks (
  jobid bigint not null,
  first_run bigint not null,
  database text not null,
  username text not null,
  command text not null,
  run_ids bigint[] not null,
  pids integer[] not null,
  started timestamptz[] not null,
  ended timestamptz[] not null,
  primary key (jobid, first_run),
  check (cardinality(run_ids) between 1 and 1024 and first_run=run_ids[1]
         and cardinality(pids)=cardinality(run_ids)
         and cardinality(started)=cardinality(run_ids)
         and cardinality(ended)=cardinality(run_ids))
);
alter table aff_publisher_private.idle_blocks enable row level security;
revoke all on aff_publisher_private.idle_blocks from public, anon, authenticated, service_role;

create view aff_publisher_private.idle_history with (security_invoker=true) as
select b.jobid, r.runid, r.job_pid, b.database, b.username, b.command,
       'succeeded'::text as status, '0 rows'::text as return_message,
       r.start_time, r.end_time
from aff_publisher_private.idle_blocks b
cross join lateral unnest(b.run_ids,b.pids,b.started,b.ended)
as r(runid,job_pid,start_time,end_time);
revoke all on aff_publisher_private.idle_history from public, anon, authenticated, service_role;
