-- ============================================================================
-- Migration: Promoters, Auto-Generated Promo Codes & 30-Day Signup History
-- Run this once in Supabase -> SQL Editor.
-- ============================================================================

create table if not exists public.promoters (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  promo_code text not null unique check (char_length(trim(promo_code)) >= 4),
  is_active boolean not null default true,
  commission_reset_at timestamptz,
  total_paid_gds integer not null default 0,
  payout_count integer not null default 0,
  last_paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.promoters
  add column if not exists commission_reset_at timestamptz,
  add column if not exists total_paid_gds integer not null default 0,
  add column if not exists payout_count integer not null default 0,
  add column if not exists last_paid_at timestamptz;

create unique index if not exists promoters_promo_code_upper_idx
  on public.promoters (upper(promo_code));

create table if not exists public.promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  promoter_id uuid not null references public.promoters(id) on delete cascade,
  promo_code text not null,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  user_email text not null,
  user_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists promo_redemptions_promoter_created_idx
  on public.promo_redemptions (promoter_id, created_at desc);

alter table public.promoters enable row level security;
alter table public.promo_redemptions enable row level security;

drop policy if exists "promoters_admin_manage" on public.promoters;
create policy "promoters_admin_manage"
  on public.promoters for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

drop policy if exists "promo_redemptions_admin_manage" on public.promo_redemptions;
create policy "promo_redemptions_admin_manage"
  on public.promo_redemptions for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- Safe RPC for checking whether a promo code exists and is active at registration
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

-- Record promo redemption atomically when auth.users row is created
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

do $$
begin
  alter publication supabase_realtime add table public.promoters;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.promo_redemptions;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
