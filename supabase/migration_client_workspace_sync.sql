-- ============================================================================
-- SYSTEM PRO V40 — Synchronisation Cloud par Compte Client (Multi-Appareils)
-- ============================================================================
-- Exécutez ce script dans Supabase -> SQL Editor.
-- Chaque client sauvegarde ses produits, ventes, reçus, catégories et paramètres
-- sur son compte (RLS strict : seul le propriétaire accède à ses données).
-- ============================================================================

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
