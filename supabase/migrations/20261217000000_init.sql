-- Agentic QA: initial schema.
-- Users come from Supabase Auth (auth.users). Secrets (LLM key, target-app password) live in Vault.

create extension if not exists supabase_vault with schema vault;

-- ---------------------------------------------------------------- tables

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  llm_provider text check (llm_provider in ('anthropic', 'openai', 'google')),
  llm_model text check (char_length(llm_model) <= 200),
  llm_key_secret_id uuid,
  llm_key_last4 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 3 and 100),
  app_url text check (app_url ~* '^https?://'),
  app_username text check (char_length(app_username) <= 200),
  app_password_secret_id uuid,
  use_requirements boolean not null default false,
  use_custom boolean not null default false,
  requirement_file_id uuid,
  testcase_file_id uuid,
  custom_id uuid,
  non_production_confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  kind text not null check (kind in ('requirement', 'testcase', 'design_image')),
  -- objects must live in the owner's folder; the worker relies on this
  storage_path text not null check (storage_path like user_id::text || '/%'),
  original_name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now()
);

create table public.customs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  spec jsonb not null check (jsonb_typeof(spec) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.projects
  add constraint projects_requirement_file_fk foreign key (requirement_file_id) references public.files (id) on delete set null,
  add constraint projects_testcase_file_fk foreign key (testcase_file_id) references public.files (id) on delete set null,
  add constraint projects_custom_fk foreign key (custom_id) references public.customs (id) on delete set null;

create table public.test_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'blocked', 'failed')),
  stage text not null default 'queued',
  mode jsonb,
  gate jsonb,
  totals jsonb,
  error text,
  llm_usage jsonb,
  github_run_url text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create table public.test_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  run_id uuid not null references public.test_runs (id) on delete cascade,
  scenario_id text not null,
  req_id text,
  source text not null check (source in ('requirement', 'testcase', 'exploratory', 'design')),
  title text not null,
  category text,
  tier text,
  preconditions jsonb,
  steps jsonb,
  test_data jsonb,
  expected text,
  actual text,
  status text not null default 'pending' check (status in ('pending', 'passed', 'failed', 'skipped', 'not_found')),
  failure_type text check (failure_type in ('frontend_defect', 'backend_defect', 'requirement_mismatch', 'requirement_missing', 'design_mismatch', 'script_issue', 'environment_issue', 'test_data_issue')),
  analysis jsonb,
  confidence numeric check (confidence between 0 and 1),
  needs_review boolean not null default false,
  screenshot_path text,
  trace_path text,
  created_at timestamptz not null default now(),
  unique (run_id, scenario_id)
);

create index on public.projects (user_id);
create index on public.files (project_id);
create index on public.test_runs (project_id, created_at desc);
create index on public.test_results (run_id);

-- ---------------------------------------------------------------- RLS

alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.files enable row level security;
alter table public.customs enable row level security;
alter table public.test_runs enable row level security;
alter table public.test_results enable row level security;

create policy "own profile" on public.profiles for select to authenticated using (id = auth.uid());
-- profile writes go through save_llm_settings (secret handling); no direct insert/update/delete

create policy "own projects" on public.projects for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own files" on public.files for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own customs" on public.customs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- runs and results are written only by the Edge Function / worker (service role); users read them
create policy "read own runs" on public.test_runs for select to authenticated using (user_id = auth.uid());
create policy "read own results" on public.test_results for select to authenticated using (user_id = auth.uid());

-- A project may only point at the owner's own files and custom spec, and the secret column is
-- set only through set_project_app_password (security definer, so current_user is the owner there).
-- Column-level REVOKE would not work: Supabase grants table-level UPDATE to authenticated.
create function public.check_project_refs() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and new.app_password_secret_id is distinct from
     (case when tg_op = 'UPDATE' then old.app_password_secret_id else null end) then
    raise exception 'app_password_secret_id can only be set through set_project_app_password';
  end if;
  if new.requirement_file_id is not null and not exists (select 1 from public.files f where f.id = new.requirement_file_id and f.user_id = new.user_id and f.kind = 'requirement') then
    raise exception 'requirement_file_id does not belong to this user';
  end if;
  if new.testcase_file_id is not null and not exists (select 1 from public.files f where f.id = new.testcase_file_id and f.user_id = new.user_id and f.kind = 'testcase') then
    raise exception 'testcase_file_id does not belong to this user';
  end if;
  if new.custom_id is not null and not exists (select 1 from public.customs c where c.id = new.custom_id and c.user_id = new.user_id) then
    raise exception 'custom_id does not belong to this user';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger projects_check_refs before insert or update on public.projects
  for each row execute function public.check_project_refs();

-- ---------------------------------------------------------------- profile bootstrap

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- Vault RPCs

create function public.save_llm_settings(p_provider text, p_model text, p_api_key text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_secret uuid;
  v_key text := trim(coalesce(p_api_key, ''));
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if p_provider not in ('anthropic', 'openai', 'google') then raise exception 'Unknown provider'; end if;
  if char_length(trim(coalesce(p_model, ''))) = 0 or char_length(p_model) > 200 then raise exception 'Choose a model'; end if;

  insert into public.profiles (id) values (v_uid) on conflict do nothing;
  select llm_key_secret_id into v_secret from public.profiles where id = v_uid;

  if v_key <> '' then
    if char_length(v_key) < 10 or char_length(v_key) > 500 then raise exception 'That API key does not look right'; end if;
    if v_secret is null then
      v_secret := vault.create_secret(v_key, 'llm_key_' || v_uid::text, 'LLM API key');
    else
      perform vault.update_secret(v_secret, v_key);
    end if;
  elsif v_secret is null then
    raise exception 'API key is required';
  end if;

  update public.profiles set
    llm_provider = p_provider,
    llm_model = trim(p_model),
    llm_key_secret_id = v_secret,
    llm_key_last4 = case when v_key <> '' then right(v_key, 4) else llm_key_last4 end,
    updated_at = now()
  where id = v_uid;
end $$;

create function public.set_project_app_password(p_project_id uuid, p_password text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_secret uuid;
begin
  select app_password_secret_id into v_secret from public.projects
    where id = p_project_id and user_id = auth.uid();
  if not found then raise exception 'Project not found'; end if;
  if char_length(coalesce(p_password, '')) > 200 then raise exception 'Password too long'; end if;

  if coalesce(p_password, '') = '' then
    if v_secret is not null then
      update public.projects set app_password_secret_id = null where id = p_project_id;
      delete from vault.secrets where id = v_secret;
    end if;
  elsif v_secret is null then
    v_secret := vault.create_secret(p_password, 'app_pw_' || p_project_id::text, 'Target app password');
    update public.projects set app_password_secret_id = v_secret where id = p_project_id;
  else
    perform vault.update_secret(v_secret, p_password);
  end if;
end $$;

create function public.get_run_secrets(p_run_id uuid)
returns table (llm_api_key text, app_password text)
language sql security definer set search_path = '' as $$
  select
    (select ds.decrypted_secret from vault.decrypted_secrets ds where ds.id = pr.llm_key_secret_id),
    (select ds.decrypted_secret from vault.decrypted_secrets ds where ds.id = p.app_password_secret_id)
  from public.test_runs r
  join public.projects p on p.id = r.project_id
  join public.profiles pr on pr.id = r.user_id
  where r.id = p_run_id;
$$;

revoke execute on function public.get_run_secrets(uuid) from public, anon, authenticated;
grant execute on function public.get_run_secrets(uuid) to service_role;
revoke execute on function public.save_llm_settings(text, text, text) from public, anon;
grant execute on function public.save_llm_settings(text, text, text) to authenticated;
revoke execute on function public.set_project_app_password(uuid, text) from public, anon;
grant execute on function public.set_project_app_password(uuid, text) to authenticated;
revoke execute on function public.check_project_refs() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Delete secrets with their owners.
create function public.delete_project_secret() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.app_password_secret_id is not null then
    delete from vault.secrets where id = old.app_password_secret_id;
  end if;
  return old;
end $$;
create trigger projects_delete_secret after delete on public.projects
  for each row execute function public.delete_project_secret();

create function public.delete_profile_secret() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.llm_key_secret_id is not null then
    delete from vault.secrets where id = old.llm_key_secret_id;
  end if;
  return old;
end $$;
create trigger profiles_delete_secret after delete on public.profiles
  for each row execute function public.delete_profile_secret();

revoke execute on function public.delete_project_secret() from public, anon, authenticated;
revoke execute on function public.delete_profile_secret() from public, anon, authenticated;

-- ---------------------------------------------------------------- dashboard

-- Scenario counts come from the latest finished run of each project, so re-runs don't inflate them.
create view public.dashboard_stats with (security_invoker = true) as
with latest as (
  select distinct on (project_id) project_id, totals
  from public.test_runs
  where status in ('completed', 'blocked') and totals is not null
  order by project_id, finished_at desc nulls last
)
select
  (select count(*) from public.projects)::int as total_projects,
  (select count(*) from public.test_runs)::int as total_runs,
  coalesce(sum((totals ->> 'passed')::int), 0)::int as scenarios_passed,
  coalesce(sum((totals ->> 'failed')::int), 0)::int as scenarios_failed,
  coalesce(sum((totals ->> 'not_found')::int), 0)::int as requirements_not_found,
  coalesce(sum((totals ->> 'design_mismatch')::int), 0)::int as design_mismatches
from latest;

grant select on public.dashboard_stats to authenticated;

-- ---------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', false, 10485760), ('artifacts', 'artifacts', false, 52428800)
on conflict (id) do nothing;

create policy "uploads: own folder" on storage.objects for all to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);

-- artifacts are written by the worker; users read and delete their own
create policy "artifacts: read own" on storage.objects for select to authenticated
  using (bucket_id = 'artifacts' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "artifacts: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'artifacts' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------- realtime

alter publication supabase_realtime add table public.test_runs, public.test_results;
