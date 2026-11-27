-- ============================================================================
-- Migration: Switch existing Supabase tables to MonCash & Gourdes (HTG) only
-- Run this once in Supabase SQL Editor on your existing database.
-- ============================================================================

-- 1. Plans: remove USD column
alter table public.plans drop column if exists price_usd;

-- 2. Subscriptions: restrict payment_method to MonCash / Admin
update public.subscriptions
set payment_method = 'MonCash'
where payment_method not in ('MonCash', 'Admin');

alter table public.subscriptions drop constraint if exists subscriptions_payment_method_check;
alter table public.subscriptions
  add constraint subscriptions_payment_method_check
  check (payment_method in ('MonCash', 'Admin'));

-- 3. Payments: switch amount_usd -> amount_htg, currency -> HTG, provider -> MonCash
alter table public.payments add column if not exists amount_htg integer;

update public.payments p
set
  amount_htg = coalesce(
    p.amount_htg,
    (select pl.price_htg from public.plans pl where pl.key = p.plan_key),
    1250
  ),
  currency = 'HTG',
  provider = 'MonCash',
  amount_label = case p.plan_key
    when 'annual' then '10,250 HTG'
    when 'renewal' then '1,000 HTG'
    else '1,250 HTG'
  end;

alter table public.payments alter column amount_htg set not null;
alter table public.payments drop column if exists amount_usd;

alter table public.payments drop constraint if exists payments_amount_htg_check;
alter table public.payments
  add constraint payments_amount_htg_check check (amount_htg > 0);

alter table public.payments drop constraint if exists payments_currency_check;
alter table public.payments
  add constraint payments_currency_check check (currency in ('HTG'));

alter table public.payments drop constraint if exists payments_provider_check;
alter table public.payments
  add constraint payments_provider_check check (provider in ('MonCash'));

alter table public.payments alter column currency set default 'HTG';
alter table public.payments alter column provider set default 'MonCash';

-- 4. Ensure profiles can be self-healed and backfill any auth.users missing from public.profiles
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

insert into public.profiles (id, full_name, email)
select
  u.id,
  coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1)),
  u.email
from auth.users u
on conflict (id) do nothing;
