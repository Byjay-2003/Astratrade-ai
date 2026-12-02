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
  ('annual', 'Abonnement 3 mois', 90, 2500),
  ('renewal', 'Renouvellement mensuel', 30, 1000),
  ('special', 'Achat (OFFRE SPÉCIALE)', 99999, 1)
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
  revenue_reset_at timestamptz,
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

create table if not exists public.signal_logs (
  id uuid primary key default gen_random_uuid(),
  market text not null check (market in ('pocket_option', 'forex')),
  pair text not null,
  timeframe text not null,
  expiration_sec integer not null check (expiration_sec > 0),
  direction text not null check (direction in ('CALL', 'PUT', 'BUY', 'SELL')),
  entry_price double precision not null,
  exit_price double precision,
  result text not null default 'PENDING' check (result in ('PENDING', 'WIN', 'LOSS', 'INCONCLUSIVE')),
  technical_score integer not null check (technical_score between 0 and 100),
  config_tag text not null default 'CONFLUENCE_V2',
  candle_start_ms bigint not null,
  emitted_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (market, pair, timeframe, candle_start_ms)
);

create index if not exists signal_logs_lookup_idx on public.signal_logs (timeframe, market, pair, emitted_at desc);
create index if not exists signal_logs_result_idx on public.signal_logs (result, config_tag);

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  message text not null check (char_length(trim(message)) > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '72 hours')
);

create index if not exists admin_notes_expires_at_idx on public.admin_notes (expires_at desc, created_at desc);

create table if not exists public.promoters (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  promo_code text not null unique check (char_length(trim(promo_code)) >= 4),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists promoters_promo_code_upper_idx on public.promoters (upper(promo_code));

create table if not exists public.promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  promoter_id uuid not null references public.promoters(id) on delete cascade,
  promo_code text not null,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  user_email text not null,
  user_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists promo_redemptions_promoter_created_idx on public.promo_redemptions (promoter_id, created_at desc);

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
declare
  v_full_name text;
  v_promo_code text;
  v_promoter_id uuid;
begin
  v_full_name := coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1));
  insert into public.profiles (id, full_name, email)
  values (new.id, v_full_name, new.email)
  on conflict (id) do nothing;

  v_promo_code := upper(trim(coalesce(new.raw_user_meta_data ->> 'promo_code', '')));
  if v_promo_code <> '' then
    select p.id into v_promoter_id
    from public.promoters p
    where upper(p.promo_code) = v_promo_code
      and p.is_active = true
    limit 1;

    if v_promoter_id is not null then
      insert into public.promo_redemptions (promoter_id, promo_code, user_id, user_email, user_name)
      values (v_promoter_id, v_promo_code, new.id, new.email, v_full_name)
      on conflict (user_id) do nothing;
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create or replace function public.validate_promo_code(p_code text)
returns table (valid boolean, promo_code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean text := upper(trim(coalesce(p_code, '')));
  v_found text;
begin
  if v_clean = '' then
    return query select false, ''::text;
    return;
  end if;

  select p.promo_code into v_found
  from public.promoters p
  where upper(p.promo_code) = v_clean
    and p.is_active = true
  limit 1;

  if v_found is not null then
    return query select true, v_found;
  else
    return query select false, ''::text;
  end if;
end;
$$;

revoke all on function public.validate_promo_code(text) from public;
grant execute on function public.validate_promo_code(text) to anon, authenticated;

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
alter table public.signal_logs enable row level security;
alter table public.admin_notes enable row level security;
alter table public.promoters enable row level security;
alter table public.promo_redemptions enable row level security;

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

create policy "profiles_admin_delete"
  on public.profiles for delete
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

create or replace function public.admin_delete_user_account(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (((select auth.jwt()) -> 'app_metadata' ->> 'role') is distinct from 'admin') then
    raise exception 'Admin role required';
  end if;

  if target_user_id is null then
    raise exception 'Target user id is required';
  end if;

  if target_user_id = (select auth.uid()) then
    raise exception 'Cannot delete your own administrator account';
  end if;

  delete from public.payments where user_id = target_user_id;
  delete from public.subscriptions where user_id = target_user_id;
  delete from public.promo_redemptions where user_id = target_user_id;
  delete from public.profiles where id = target_user_id;
  delete from auth.users where id = target_user_id;
end;
$$;

revoke all on function public.admin_delete_user_account(uuid) from public;
grant execute on function public.admin_delete_user_account(uuid) to authenticated;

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

create policy "signal_logs_select_authenticated"
  on public.signal_logs for select
  to authenticated
  using (
    (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
    or exists (
      select 1 from public.subscriptions sub
      where sub.user_id = (select auth.uid())
        and sub.status = 'active'
        and sub.expires_at > now()
    )
  );

create policy "signal_logs_admin_manage"
  on public.signal_logs for all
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

-- PROMOTERS & 30-DAY PROMO REDEMPTIONS (Admin-only management; registration uses validate_promo_code RPC)
create policy "promoters_admin_manage"
  on public.promoters for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

create policy "promo_redemptions_admin_manage"
  on public.promo_redemptions for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));
