-- ============================================================================
-- ASTRATRADE AI — Production PostgreSQL Schema & Row-Level Security (Supabase)
-- ============================================================================
-- Follows Supabase & PostgreSQL security best practices:
--   - RLS enabled on all exposed tables in `public`
--   - Admin authorization stored in `auth.users.raw_app_meta_data` (app_metadata.role = 'admin'),
--     NEVER in user-editable `user_metadata`
--   - `(select auth.uid())` / `(select auth.jwt())` wrapped for RLS initPlan caching
--   - Foreign keys & RLS predicate columns explicitly indexed
--   - Views omitted / functions kept minimal with `set search_path = ''`
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_email_idx on public.profiles (lower(email));

create table if not exists public.plans (
  key text primary key,
  label text not null,
  duration_days integer not null check (duration_days > 0),
  price_htg integer not null check (price_htg > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.plans (key, label, duration_days, price_htg)
values
  ('first', 'Premier mois', 30, 1250),
  ('annual', 'Plan annuel', 365, 10250),
  ('renewal', 'Renouvellement mensuel', 30, 1000)
on conflict (key) do nothing;

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_key text not null references public.plans(key),
  status text not null check (status in ('active', 'pending', 'expired', 'cut')),
  amount_label text not null,
  payment_method text not null check (payment_method in ('MonCash', 'Admin')),
  started_at timestamptz,
  expires_at timestamptz,
  cut_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists subscriptions_user_id_idx on public.subscriptions (user_id);
create index if not exists subscriptions_status_idx on public.subscriptions (status);
create index if not exists subscriptions_expires_at_idx on public.subscriptions (expires_at);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  plan_key text not null references public.plans(key),
  provider text not null default 'MonCash' check (provider in ('MonCash')),
  provider_tx_id text unique,
  amount_label text not null,
  amount_htg integer not null check (amount_htg > 0),
  currency text not null default 'HTG' check (currency in ('HTG')),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists payments_user_id_idx on public.payments (user_id);
create index if not exists payments_subscription_id_idx on public.payments (subscription_id);
create index if not exists payments_status_idx on public.payments (status);
create index if not exists payments_created_at_idx on public.payments (created_at desc);

create table if not exists public.pwa_config (
  id integer primary key default 1 check (id = 1),
  maintenance_mode boolean not null default false,
  pocket_option_enabled boolean not null default true,
  forex_enabled boolean not null default true,
  global_notice text not null default '',
  sw_version text not null default 'astratrade-shell-v2',
  updated_at timestamptz not null default now()
);

insert into public.pwa_config (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.signals (
  id uuid primary key default gen_random_uuid(),
  market text not null check (market in ('pocket_option', 'forex')),
  pair text not null,
  timeframe text,
  direction text not null check (direction in ('CALL', 'PUT', 'BUY', 'SELL')),
  entry_price text,
  take_profit text,
  stop_loss text,
  confidence integer check (confidence between 50 and 100),
  is_live boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create index if not exists signals_market_live_idx on public.signals (market, is_live, created_at desc);

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  message text not null check (char_length(trim(message)) > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '72 hours')
);

create index if not exists admin_notes_expires_at_idx on public.admin_notes (expires_at desc, created_at desc);

-- ----------------------------------------------------------------------------
-- 2. Triggers (timestamps & auth user sync)
-- ----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_subscriptions_updated_at on public.subscriptions;
create trigger trg_subscriptions_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_pwa_config_updated_at on public.pwa_config;
create trigger trg_pwa_config_updated_at
  before update on public.pwa_config
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    new.email
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 3. Row-Level Security (RLS)
-- ----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.pwa_config enable row level security;
alter table public.signals enable row level security;
alter table public.admin_notes enable row level security;

create or replace function public.purge_expired_admin_notes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.admin_notes where expires_at <= now();
  return new;
end;
$$;

revoke execute on function public.purge_expired_admin_notes() from public, anon, authenticated;

drop trigger if exists trg_purge_expired_admin_notes on public.admin_notes;
create trigger trg_purge_expired_admin_notes
  before insert on public.admin_notes
  for each statement execute function public.purge_expired_admin_notes();

-- Helper inline expression used across policies:
-- Admin check: (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')

-- PROFILES
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  to authenticated
  using (
    (select auth.uid()) = id
    or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  );

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- PLANS (public catalog)
create policy "plans_select_all"
  on public.plans for select
  to anon, authenticated
  using (is_active = true or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

create policy "plans_admin_write"
  on public.plans for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- SUBSCRIPTIONS (clients only read their own; admins manage all)
create policy "subscriptions_select_own_or_admin"
  on public.subscriptions for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  );

-- Clients can only insert a PENDING subscription request (never active!)
create policy "subscriptions_client_insert_pending"
  on public.subscriptions for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and started_at is null
    and expires_at is null
  );

create policy "subscriptions_admin_manage"
  on public.subscriptions for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- PAYMENTS (clients read own and can create pending; verified ONLY by webhook/admin)
create policy "payments_select_own_or_admin"
  on public.payments for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  );

create policy "payments_client_insert_pending"
  on public.payments for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and verified_at is null
  );

create policy "payments_admin_manage"
  on public.payments for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- PWA CONFIG
create policy "pwa_config_select_all"
  on public.pwa_config for select
  to anon, authenticated
  using (true);

create policy "pwa_config_admin_update"
  on public.pwa_config for update
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- SIGNALS (Admins get FREE access without plan; Clients require active non-expired plan & live platform)
create policy "signals_select_admin_free_or_active_client"
  on public.signals for select
  to authenticated
  using (
    (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
    or (
      is_live = true
      and (expires_at is null or expires_at > now())
      and exists (
        select 1 from public.pwa_config cfg
        where cfg.id = 1
          and cfg.maintenance_mode = false
          and (
            (signals.market = 'pocket_option' and cfg.pocket_option_enabled = true)
            or (signals.market = 'forex' and cfg.forex_enabled = true)
          )
      )
      and exists (
        select 1 from public.subscriptions sub
        where sub.user_id = (select auth.uid())
          and sub.status = 'active'
          and sub.expires_at > now()
      )
    )
  );

create policy "signals_admin_manage"
  on public.signals for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- ADMIN NOTES / CLIENT NOTIFICATIONS (auto-hidden & purged after 72 hours)
create policy "admin_notes_select_active"
  on public.admin_notes for select
  to anon, authenticated
  using (
    expires_at > now()
    or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  );

create policy "admin_notes_admin_manage"
  on public.admin_notes for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));
