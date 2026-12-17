-- Lets a tester stop their own run. A queued run is cancelled at once; a running one is stopped by the
-- worker, which polls cancel_requested and keeps the results finished so far.
alter table public.test_runs add column cancel_requested boolean not null default false;

alter table public.test_runs drop constraint test_runs_status_check;
alter table public.test_runs add constraint test_runs_status_check
  check (status in ('queued', 'running', 'completed', 'blocked', 'failed', 'cancelled'));

create function public.cancel_run(p_run_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.test_runs
  set cancel_requested = true,
      status = case when status = 'queued' then 'cancelled' else status end,
      finished_at = case when status = 'queued' then now() else finished_at end
  where id = p_run_id and user_id = auth.uid() and status in ('queued', 'running');
$$;

revoke execute on function public.cancel_run(uuid) from public, anon;
grant execute on function public.cancel_run(uuid) to authenticated;
