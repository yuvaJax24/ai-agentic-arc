-- Latest worker activity for the run page: { message, url, screenshotPath, at }. Written by the worker only.
alter table public.test_runs add column live jsonb;
