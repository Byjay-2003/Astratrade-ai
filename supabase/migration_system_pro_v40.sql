-- ============================================================================
-- SYSTEM PRO V40 — Migration Abonnements, Statuts & Coordonnées Admin
-- ============================================================================
-- Exécutez ce script de manière non destructive dans Supabase -> SQL Editor.
-- Il conserve toutes les données, comptes, paiements et abonnements existants.
-- ============================================================================

-- 1. Mettre à jour les 3 offres officielles SYSTEM PRO V40
insert into public.plans (key, label, duration_days, price_htg, is_active)
values
  ('first', 'Première souscription', 30, 1250, true),
  ('renewal', 'Renouvellement mensuel', 30, 1000, true),
  ('annual', 'Abonnement annuel', 365, 10000, true)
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
