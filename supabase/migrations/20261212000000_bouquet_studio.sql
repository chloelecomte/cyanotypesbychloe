-- Bouquet Studio: the Garden (cut-out flowers), vase patterns, and bouquets arranged from them.
-- Images go in the private `garden` Storage bucket, under <user id>/. A flower's files are
-- named by revision (<user id>/flowers/<flower id>/<revision>-cutout.png…), so a saved file never
-- changes and browsers can keep a copy.

create table public.garden_flowers (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  name          text not null check (char_length(name) between 1 and 200),
  notes         text not null default '' check (char_length(notes) <= 2000),
  -- How it was cut out (see lib/bouquet-studio/cutout.ts).
  cut           jsonb not null check (jsonb_typeof(cut) = 'object'),
  -- The scan or photo (at most 3000 px), the cut-out PNG, and brush marks (a PNG) if any.
  original_path text not null,
  cutout_path   text not null,
  edits_path    text,
  width         integer not null check (width > 0),
  height        integer not null check (height > 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.vase_patterns (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null check (char_length(name) between 1 and 200),
  image_path  text not null,
  width       integer not null check (width > 0),
  height      integer not null check (height > 0),
  created_at  timestamptz not null default now()
);

create table public.bouquets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null check (char_length(name) between 1 and 200),
  -- Paper, background and the placed flowers and vases (see lib/bouquet-studio/bouquet.ts).
  design      jsonb not null check (jsonb_typeof(design) = 'object'),
  -- A small JPEG data URL, for the list of bouquets.
  thumbnail   text check (thumbnail is null or char_length(thumbnail) <= 200000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index garden_flowers_user_id_idx on public.garden_flowers (user_id, created_at desc);
create index vase_patterns_user_id_idx on public.vase_patterns (user_id, created_at desc);
create index bouquets_user_id_idx on public.bouquets (user_id, updated_at desc);

create trigger garden_flowers_touch before update on public.garden_flowers
  for each row execute function public.touch_updated_at();
create trigger bouquets_touch before update on public.bouquets
  for each row execute function public.touch_updated_at();

alter table public.garden_flowers enable row level security;
alter table public.vase_patterns enable row level security;
alter table public.bouquets enable row level security;

create policy "own flowers" on public.garden_flowers
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and original_path like (select auth.uid())::text || '/%'
    and cutout_path like (select auth.uid())::text || '/%'
    and (edits_path is null or edits_path like (select auth.uid())::text || '/%')
  );
create policy "own patterns" on public.vase_patterns
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and image_path like (select auth.uid())::text || '/%');
create policy "own bouquets" on public.bouquets
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.garden_flowers, public.vase_patterns, public.bouquets from anon;
grant select, insert, update, delete on public.garden_flowers, public.vase_patterns, public.bouquets to authenticated;

-- ---------- Storage for the images ----------

insert into storage.buckets (id, name, public, file_size_limit)
values ('garden', 'garden', false, 52428800)
on conflict (id) do nothing;

-- Each user reads and writes only the files in their own folder.
create policy "own garden files: read" on storage.objects
  for select to authenticated
  using (bucket_id = 'garden' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own garden files: add" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'garden' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own garden files: replace" on storage.objects
  for update to authenticated
  using (bucket_id = 'garden' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own garden files: delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'garden' and (storage.foldername(name))[1] = (select auth.uid())::text);
