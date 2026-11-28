-- ============================================================================
-- Migration: Admin Notes & Client Notifications (72h / 3-day auto-expiration)
-- Run this once in Supabase -> SQL Editor.
-- ============================================================================

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  message text not null check (char_length(trim(message)) > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '72 hours')
);

create index if not exists admin_notes_expires_at_idx
  on public.admin_notes (expires_at desc, created_at desc);

-- Automatically delete notes older than 72 hours whenever a new note is posted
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

alter table public.admin_notes enable row level security;

drop policy if exists "admin_notes_select_active" on public.admin_notes;
create policy "admin_notes_select_active"
  on public.admin_notes for select
  to anon, authenticated
  using (
    expires_at > now()
    or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  );

drop policy if exists "admin_notes_admin_manage" on public.admin_notes;
create policy "admin_notes_admin_manage"
  on public.admin_notes for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- Enable Supabase Realtime on admin_notes if not already added
do $$
begin
  alter publication supabase_realtime add table public.admin_notes;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
