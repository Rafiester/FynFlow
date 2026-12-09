-- The Auth API deletes profiles through a foreign-key cascade. Enforce this
-- invariant in that transaction, including concurrent role and status changes.
create function app_security.protect_last_active_administrator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'administrator' and old.status = 'active' then
    if tg_op = 'UPDATE' then
      if new.role = 'administrator' and new.status = 'active' then
        return new;
      end if;
    end if;

    -- Keep one other active Administrator locked until commit. Conflicting
    -- removals must wait or retry, and cannot both remove the final two.
    perform 1 from public.user_profiles
      where id <> old.id and role = 'administrator' and status = 'active'
      order by id limit 1 for share;
    if not found then
      raise check_violation using message = 'At least one active Administrator is required.';
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke execute on function app_security.protect_last_active_administrator()
  from public, anon, authenticated, service_role;

create trigger protect_last_active_administrator
before delete or update of role, status on public.user_profiles
for each row execute function app_security.protect_last_active_administrator();
