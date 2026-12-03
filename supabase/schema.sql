-- DataPilot accounts: who has Pro.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Sign-ups themselves live in Supabase Auth (auth.users); this table only tracks subscriptions.

create table if not exists public.subscriptions (
  user_id             uuid primary key references auth.users (id) on delete cascade,
  ls_subscription_id  text,
  ls_customer_id      text,
  variant_id          text,
  status              text not null,          -- Lemon Squeezy status: active, on_trial, past_due, cancelled, expired, ...
  renews_at           timestamptz,
  ends_at             timestamptz,            -- set when cancelled: Pro stays on until this date
  portal_url          text,                   -- Lemon Squeezy customer portal (cancel, change card)
  ls_updated_at       timestamptz,            -- ignore webhooks older than the last one stored
  updated_at          timestamptz not null default now()
);

-- Row level security with no policies: browsers (anon and signed-in keys) can't read or write
-- this table. Only the DataPilot backend, using the service_role key, can.
alter table public.subscriptions enable row level security;

create or replace function public.touch_subscriptions_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists subscriptions_touch_updated_at on public.subscriptions;
create trigger subscriptions_touch_updated_at
  before update on public.subscriptions
  for each row execute function public.touch_subscriptions_updated_at();
