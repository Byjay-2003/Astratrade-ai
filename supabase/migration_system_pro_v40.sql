-- ============================================================================
-- SYSTEM PRO V40 — Migration Abonnements, Statuts & Coordonnées Admin
-- ============================================================================
-- Exécutez ce script de manière non destructive dans Supabase -> SQL Editor.
-- Il conserve toutes les données, comptes, paiements et abonnements existants.
-- ============================================================================

-- 1. Mettre à jour les 4 offres officielles SYSTEM PRO V40
insert into public.plans (key, label, duration_days, price_htg, is_active)
values
  ('first', 'Première souscription', 30, 1250, true),
  ('renewal', 'Renouvellement mensuel', 30, 1000, true),
  ('annual', 'Abonnement annuel', 365, 10000, true),
  ('special', 'Achat (OFFRE SPÉCIALE)', 1825, 13500, true)
on conflict (key) do update
set
  label = excluded.label,
  duration_days = excluded.duration_days,
  price_htg = excluded.price_htg,
  is_active = true;

-- 2. Ajouter le statut 'rejected' (Refusé) et la méthode 'WhatsApp' sur subscriptions
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions
  add constraint subscriptions_status_check
  check (status in ('active', 'pending', 'expired', 'cut', 'rejected'));

alter table public.subscriptions drop constraint if exists subscriptions_payment_method_check;
alter table public.subscriptions
  add constraint subscriptions_payment_method_check
  check (payment_method in ('MonCash', 'Admin', 'WhatsApp'));

-- 3. Autoriser 'WhatsApp' comme provider sur payments (en plus de 'MonCash')
alter table public.payments drop constraint if exists payments_provider_check;
alter table public.payments
  add constraint payments_provider_check
  check (provider in ('MonCash', 'WhatsApp'));

-- 4. Ajouter les champs configurables WhatsApp & Téléphone dans pwa_config
alter table public.pwa_config
  add column if not exists whatsapp_number text not null default '+50948325556',
  add column if not exists support_phone text not null default '+50948325556';

update public.pwa_config
set
  whatsapp_number = case when coalesce(trim(whatsapp_number), '') = '' then '+50948325556' else whatsapp_number end,
  support_phone = case when coalesce(trim(support_phone), '') = '' then '+50948325556' else support_phone end
where id = 1;

-- 5. Suppression définitive des comptes & historiques par l'administrateur uniquement
drop policy if exists "profiles_admin_delete" on public.profiles;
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

-- 6. Colonnes de suivi & réinitialisation des paiements promoteurs (250 GDS / 200 GDS)
do $$
begin
  if to_regclass('public.promoters') is not null then
    alter table public.promoters
      add column if not exists commission_reset_at timestamptz,
      add column if not exists total_paid_gds integer not null default 0,
      add column if not exists payout_count integer not null default 0,
      add column if not exists last_paid_at timestamptz;
  end if;
end $$;

-- 7. Espace de sauvegarde & synchronisation cloud multi-appareils par compte client
create table if not exists public.client_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  products jsonb not null default '[]'::jsonb,
  sales jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  deleted_products jsonb not null default '[]'::jsonb,
  processed_op_ids jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_client_workspaces_updated_at on public.client_workspaces;
create trigger trg_client_workspaces_updated_at
  before update on public.client_workspaces
  for each row execute function public.set_updated_at();

alter table public.client_workspaces enable row level security;

drop policy if exists "client_workspaces_select_own" on public.client_workspaces;
create policy "client_workspaces_select_own"
  on public.client_workspaces for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "client_workspaces_insert_own" on public.client_workspaces;
create policy "client_workspaces_insert_own"
  on public.client_workspaces for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "client_workspaces_update_own" on public.client_workspaces;
create policy "client_workspaces_update_own"
  on public.client_workspaces for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
