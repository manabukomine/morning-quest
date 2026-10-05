-- Run once in the Supabase SQL Editor. No personal data goes into GitHub.
begin;
create table if not exists public.morning_quest_states (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);
alter table public.morning_quest_states enable row level security;
revoke all on public.morning_quest_states from public, anon, authenticated;
grant select on public.morning_quest_states to authenticated;
drop policy if exists mq_read_own on public.morning_quest_states;
create policy mq_read_own on public.morning_quest_states for select to authenticated using ((select auth.uid()) = user_id);

-- Atomic compare-and-swap prevents a stale/offline device overwriting newer data.
create or replace function public.mq_save_state(expected_revision bigint, new_state jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare saved public.morning_quest_states; owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Authentication required'; end if;
  if expected_revision < 0 or expected_revision is null or jsonb_typeof(new_state) is distinct from 'object'
     or octet_length(new_state::text) > 1048576 then raise exception 'Invalid state'; end if;
  if expected_revision = 0 then
    insert into public.morning_quest_states(user_id, state, revision)
    values (owner_id, new_state, 1) on conflict (user_id) do nothing returning * into saved;
  else
    update public.morning_quest_states set state = new_state, revision = revision + 1, updated_at = now()
    where user_id = owner_id and revision = expected_revision returning * into saved;
  end if;
  if saved.user_id is null then return null; end if;
  return jsonb_build_object('revision', saved.revision);
end;
$$;
revoke all on function public.mq_save_state(bigint, jsonb) from public, anon;
grant execute on function public.mq_save_state(bigint, jsonb) to authenticated;
commit;
