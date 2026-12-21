-- Fresh Supabase project. Supabase owns auth.users, auth.uid(), auth.jwt()
-- and the API roles. Registration triggers provision the application rows.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;

create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    email text not null,
    display_name text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.account_access (
    user_id uuid primary key references auth.users(id) on delete cascade,
    role text not null default 'user' check (role in ('user', 'admin')),
    status text not null default 'pending'
        check (status in ('pending', 'approved', 'rejected', 'suspended')),
    reviewed_by uuid references auth.users(id) on delete set null,
    reviewed_at timestamptz,
    created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.account_access enable row level security;
revoke all on public.profiles, public.account_access
    from public, anon, authenticated, service_role;

create function private.is_approved_user()
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.account_access
        where user_id = auth.uid() and status = 'approved'
    );
$$;

create function private.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.account_access
        where user_id = auth.uid() and role = 'admin' and status = 'approved'
    );
$$;

revoke all on function private.is_approved_user(), private.is_admin()
    from public, anon, authenticated, service_role;
grant execute on function private.is_approved_user(), private.is_admin() to authenticated;

create function private.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
    insert into public.profiles (id, email, display_name)
    values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data ->> 'display_name', ''));

    -- Role and approval always come from the database defaults.
    insert into public.account_access (user_id) values (new.id);
    return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated, service_role;
create trigger on_auth_user_created
after insert on auth.users for each row execute function private.handle_new_user();

create function private.touch_profile_timestamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := clock_timestamp();
    return new;
end;
$$;

revoke all on function private.touch_profile_timestamp()
    from public, anon, authenticated, service_role;
create trigger profile_touch before update of display_name on public.profiles
for each row execute function private.touch_profile_timestamp();

-- A project may already have Supabase Auth users when the schema is installed.
insert into public.profiles (id, email, display_name)
select id, coalesce(email, ''), coalesce(raw_user_meta_data ->> 'display_name', '')
from auth.users
on conflict (id) do nothing;

insert into public.account_access (user_id)
select id from auth.users
on conflict (user_id) do nothing;
