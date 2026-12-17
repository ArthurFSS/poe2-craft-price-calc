-- Banco público de recipes (sem conta).
-- Rode uma vez no Supabase: Dashboard → SQL Editor → cole este arquivo → Run.
-- Pode rodar de novo sem problema (é idempotente).
--
-- Regras de acesso para quem usa a chave pública (anon) do site:
--   * pode LER todas as recipes;
--   * pode INSERIR só os campos name, author, description e craft;
--   * NÃO pode editar nem apagar (só o dono do projeto, pelo painel).
-- slug, created_at e search_text são sempre preenchidos pelo banco.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.recipes (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null check (char_length(btrim(name)) between 3 and 80),
  author      text check (author is null or char_length(author) <= 40),
  description text check (description is null or char_length(description) <= 500),
  craft       jsonb not null check (jsonb_typeof(craft) = 'object' and pg_column_size(craft) <= 32000),
  step_count  int not null default 0,
  search_text text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists recipes_created_at_idx on public.recipes (created_at desc);
create index if not exists recipes_search_idx on public.recipes using gin (search_text extensions.gin_trgm_ops);

-- Preenche os campos do servidor e valida o conteúdo do craft.
create or replace function public.recipes_before_insert()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  recent int;
  items text;
begin
  -- Freio contra spam: no máximo 30 recipes por minuto no site inteiro.
  select count(*) into recent from public.recipes where created_at > now() - interval '1 minute';
  if recent >= 30 then
    raise exception 'Too many recipes published right now. Try again in a minute.';
  end if;

  if coalesce(jsonb_typeof(new.craft -> 'steps'), '') <> 'array' then
    raise exception 'Recipe has no steps.';
  end if;

  new.step_count := jsonb_array_length(new.craft -> 'steps');
  if new.step_count < 1 or new.step_count > 60 then
    raise exception 'A recipe needs between 1 and 60 steps.';
  end if;

  new.name := btrim(new.name);
  new.author := nullif(btrim(coalesce(new.author, '')), '');
  new.description := nullif(btrim(coalesce(new.description, '')), '');
  new.slug := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  new.created_at := now();

  -- Texto de busca: nome, autor, descrição, item base e todos os itens usados.
  select string_agg(distinct value #>> '{}', ' ')
    into items
    from jsonb_path_query(new.craft, '$.steps[*].lines[*].item') as value
   where value #>> '{}' <> '';

  new.search_text := lower(concat_ws(' ',
    new.name, new.author, new.description, new.craft #>> '{base,item}', items));
  return new;
end;
$$;

drop trigger if exists recipes_before_insert on public.recipes;
create trigger recipes_before_insert
  before insert on public.recipes
  for each row execute function public.recipes_before_insert();

-- Permissões: leitura de tudo, inserção só dos campos do usuário.
alter table public.recipes enable row level security;

revoke all on public.recipes from anon, authenticated;
grant select on public.recipes to anon, authenticated;
grant insert (name, author, description, craft) on public.recipes to anon, authenticated;

drop policy if exists "recipes are public" on public.recipes;
create policy "recipes are public" on public.recipes
  for select to anon, authenticated using (true);

drop policy if exists "anyone can publish" on public.recipes;
create policy "anyone can publish" on public.recipes
  for insert to anon, authenticated with check (true);
