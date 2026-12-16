-- CipherChat schema v2. Clean rebuild of the prototype schema.
-- Apply in Supabase SQL Editor. Edit the seeded invite near the bottom to change the default code.

drop trigger if exists nexo_enforce_invite_signup on auth.users;
drop function if exists public.enforce_invite_signup() cascade;
drop function if exists public.consume_signup_invite(text) cascade;
drop function if exists public.lookup_profile_by_username(text) cascade;
drop function if exists public.can_dm_with(uuid) cascade;
drop function if exists public.get_room_invite(uuid) cascade;
drop function if exists public.create_encrypted_room(uuid, text, text, text, text, text) cascade;
drop function if exists public.join_room_with_pin(uuid, text) cascade;
drop function if exists public.can_access_chat_attachment(text, uuid) cascade;

drop table if exists public.messages cascade;
drop table if exists public.room_members cascade;
drop table if exists public.room_pin_verifiers cascade;
drop table if exists public.rooms cascade;
drop table if exists public.contacts cascade;
drop table if exists public.profiles cascade;
drop table if exists public.signup_invite_claims cascade;
drop table if exists public.signup_invites cascade;

create extension if not exists pgcrypto;

create table public.signup_invites (
  code text primary key,
  max_uses integer not null default 50 check (max_uses > 0),
  uses integer not null default 0 check (uses >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.signup_invite_claims (
  token uuid primary key default gen_random_uuid(),
  code text not null references public.signup_invites(code) on delete cascade,
  expires_at timestamptz not null default now() + interval '10 minutes'
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username = lower(username) and username ~ '^[a-z0-9_]{3,24}$'),
  avatar_url text,
  public_key jsonb not null,
  created_at timestamptz not null default now()
);

create table public.contacts (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  contact_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, contact_id),
  check (owner_id <> contact_id)
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 60),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  wrapped_room_key text not null,
  wrap_iv text not null,
  wrap_salt text not null,
  created_at timestamptz not null default now()
);

-- This verifier is never readable through the Data API. Only the PIN RPC can inspect it.
create table public.room_pin_verifiers (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  verifier text not null
);

create table public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid references public.profiles(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete cascade,
  ciphertext text not null,
  iv text not null,
  created_at timestamptz not null default now(),
  check ((room_id is null and receiver_id is not null) or (room_id is not null and receiver_id is null))
);

create index messages_sender_created_at_idx on public.messages(sender_id, created_at desc);
create index messages_receiver_created_at_idx on public.messages(receiver_id, created_at desc);
create index messages_room_created_at_idx on public.messages(room_id, created_at desc);
create index contacts_contact_idx on public.contacts(contact_id);
create index room_members_user_idx on public.room_members(user_id);

alter table public.signup_invites enable row level security;
alter table public.signup_invite_claims enable row level security;
alter table public.profiles enable row level security;
alter table public.contacts enable row level security;
alter table public.rooms enable row level security;
alter table public.room_pin_verifiers enable row level security;
alter table public.room_members enable row level security;
alter table public.messages enable row level security;

revoke all on public.signup_invites from anon, authenticated;
revoke all on public.signup_invite_claims from anon, authenticated;
revoke all on public.room_pin_verifiers from anon, authenticated;

create policy "Users can read their own profile and known chat peers"
  on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or exists (select 1 from public.contacts c where c.owner_id = auth.uid() and c.contact_id = profiles.id)
    or exists (
      select 1 from public.messages m
      where (m.sender_id = auth.uid() and m.receiver_id = profiles.id)
         or (m.receiver_id = auth.uid() and m.sender_id = profiles.id)
         or (m.sender_id = profiles.id and m.room_id is not null and exists (
           select 1 from public.room_members rm where rm.room_id = m.room_id and rm.user_id = auth.uid()
         ))
    )
  );

create policy "Users can insert their own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "Users can update their own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy "Users can read their contacts" on public.contacts for select to authenticated using (owner_id = auth.uid());
create policy "Users can add contacts" on public.contacts for insert to authenticated with check (owner_id = auth.uid() and contact_id <> auth.uid());
create policy "Users can remove their contacts" on public.contacts for delete to authenticated using (owner_id = auth.uid());

create policy "Room members and owners can read rooms"
  on public.rooms for select to authenticated
  using (owner_id = auth.uid() or exists (select 1 from public.room_members rm where rm.room_id = rooms.id and rm.user_id = auth.uid()));
create policy "Owners can update their rooms" on public.rooms for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "Owners can delete their rooms" on public.rooms for delete to authenticated using (owner_id = auth.uid());

create policy "Users can read their own room memberships" on public.room_members for select to authenticated using (user_id = auth.uid());
create policy "Users can leave rooms and owners can remove members"
  on public.room_members for delete to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.rooms r where r.id = room_members.room_id and r.owner_id = auth.uid()));

create policy "Chat participants can read encrypted messages"
  on public.messages for select to authenticated
  using (
    (room_id is null and (sender_id = auth.uid() or receiver_id = auth.uid()))
    or (room_id is not null and exists (select 1 from public.room_members rm where rm.room_id = messages.room_id and rm.user_id = auth.uid()))
  );

create or replace function public.can_dm_with(peer_id uuid)
returns boolean language sql security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.contacts c
    where (c.owner_id = auth.uid() and c.contact_id = peer_id)
       or (c.owner_id = peer_id and c.contact_id = auth.uid())
  );
$$;
revoke all on function public.can_dm_with(uuid) from public, anon;
grant execute on function public.can_dm_with(uuid) to authenticated;

create policy "Contacts can send encrypted direct messages"
  on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid() and room_id is null and receiver_id is not null
    and public.can_dm_with(messages.receiver_id)
  );
create policy "Room members can send encrypted room messages"
  on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and receiver_id is null and room_id is not null and exists (
    select 1 from public.room_members rm where rm.room_id = messages.room_id and rm.user_id = auth.uid()
  ));
create policy "Users delete their own messages and room owners moderate"
  on public.messages for delete to authenticated
  using (sender_id = auth.uid() or (room_id is not null and exists (
    select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = auth.uid()
  )));

create or replace function public.consume_signup_invite(invite_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare consumed_code text; claim_token uuid;
begin
  update public.signup_invites set uses = uses + 1
  where code = upper(trim(invite_code)) and active = true and uses < max_uses
  returning code into consumed_code;
  if consumed_code is null then return null; end if;
  insert into public.signup_invite_claims(code) values (consumed_code) returning token into claim_token;
  return claim_token;
end;
$$;

create or replace function public.enforce_invite_signup()
returns trigger language plpgsql security definer set search_path = public as $$
declare claim_token uuid; consumed_token uuid;
begin
  begin claim_token := nullif(new.raw_user_meta_data->>'invite_claim', '')::uuid;
  exception when invalid_text_representation then claim_token := null; end;
  if claim_token is null then raise exception 'An active app invite is required to register.'; end if;
  delete from public.signup_invite_claims where token = claim_token and expires_at > now() returning token into consumed_token;
  if consumed_token is null then raise exception 'The app invite is invalid, expired, or already used.'; end if;
  return new;
end;
$$;

create trigger nexo_enforce_invite_signup before insert on auth.users for each row execute function public.enforce_invite_signup();

create or replace function public.lookup_profile_by_username(requested_username text)
returns table (id uuid, username text, avatar_url text, public_key jsonb)
language sql security definer set search_path = public as $$
  select p.id, p.username, p.avatar_url, p.public_key from public.profiles p
  where auth.uid() is not null and p.username = lower(regexp_replace(trim(requested_username), '^@', '')) and p.id <> auth.uid()
  limit 1;
$$;

create or replace function public.get_room_invite(requested_room_id uuid)
returns table (id uuid, name text, owner_id uuid, wrapped_room_key text, wrap_iv text, wrap_salt text)
language sql security definer set search_path = public as $$
  select r.id, r.name, r.owner_id, r.wrapped_room_key, r.wrap_iv, r.wrap_salt
  from public.rooms r where auth.uid() is not null and r.id = requested_room_id limit 1;
$$;

create or replace function public.create_encrypted_room(requested_room_id uuid, room_name text, wrapped_room_key text, wrap_iv text, wrap_salt text, pin_verifier text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Authentication is required.'; end if;
  insert into public.rooms(id, name, owner_id, wrapped_room_key, wrap_iv, wrap_salt)
  values (requested_room_id, trim(room_name), auth.uid(), wrapped_room_key, wrap_iv, wrap_salt);
  insert into public.room_pin_verifiers(room_id, verifier) values (requested_room_id, pin_verifier);
  insert into public.room_members(room_id, user_id) values (requested_room_id, auth.uid());
  return requested_room_id;
end;
$$;

create or replace function public.join_room_with_pin(requested_room_id uuid, supplied_pin_verifier text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_pin_verifiers v where v.room_id = requested_room_id and v.verifier = supplied_pin_verifier
  ) then return false; end if;
  insert into public.room_members(room_id, user_id) values (requested_room_id, auth.uid()) on conflict (room_id, user_id) do nothing;
  return true;
end;
$$;

grant execute on function public.consume_signup_invite(text) to anon, authenticated;
grant execute on function public.lookup_profile_by_username(text) to authenticated;
grant execute on function public.get_room_invite(uuid) to authenticated;
grant execute on function public.create_encrypted_room(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.join_room_with_pin(uuid, text) to authenticated;

create or replace function public.can_access_chat_attachment(object_name text, viewer uuid)
returns boolean language plpgsql security definer set search_path = public, storage as $$
declare folders text[]; requested_room uuid;
begin
  folders := storage.foldername(object_name);
  if folders[1] = 'dm' then return viewer::text = folders[2] or viewer::text = folders[3];
  elsif folders[1] = 'rooms' then
    begin requested_room := folders[2]::uuid;
    exception when invalid_text_representation then return false; end;
    return exists (select 1 from public.room_members rm where rm.room_id = requested_room and rm.user_id = viewer);
  end if;
  return false;
end;
$$;
grant execute on function public.can_access_chat_attachment(text, uuid) to authenticated;

insert into storage.buckets(id, name, public, file_size_limit)
values ('encrypted-attachments', 'encrypted-attachments', false, 15728656)
on conflict (id) do update set public = false, file_size_limit = 15728656;

drop policy if exists "Chat members can upload encrypted attachments" on storage.objects;
create policy "Chat members can upload encrypted attachments" on storage.objects for insert to authenticated
with check (bucket_id = 'encrypted-attachments' and public.can_access_chat_attachment(name, auth.uid()));
drop policy if exists "Chat members can read encrypted attachments" on storage.objects;
create policy "Chat members can read encrypted attachments" on storage.objects for select to authenticated
using (bucket_id = 'encrypted-attachments' and public.can_access_chat_attachment(name, auth.uid()));
drop policy if exists "Chat members can delete encrypted attachments" on storage.objects;
create policy "Chat members can delete encrypted attachments" on storage.objects for delete to authenticated
using (bucket_id = 'encrypted-attachments' and public.can_access_chat_attachment(name, auth.uid()));

alter table public.messages replica identity full;
alter table public.rooms replica identity full;

do $$ begin alter publication supabase_realtime add table public.messages; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.rooms; exception when duplicate_object then null; end $$;

-- Replace VIP1337 here to rotate the default invitation. Max uses are consumed atomically by the RPC.
insert into public.signup_invites(code, max_uses, uses, active) values ('VIP1337', 50, 0, true);
