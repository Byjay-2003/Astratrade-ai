-- ============================================================================
-- Migration: Admin Permanent Account Deletion & RLS Delete Support
-- Run this once in Supabase -> SQL Editor.
-- ============================================================================

drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete"
  on public.profiles for delete
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));

-- Permanently delete a client account from auth.users + all public records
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
