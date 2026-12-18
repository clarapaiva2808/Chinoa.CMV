-- =====================================================================
-- Chinoá | CMV e controle de estoque — preparação do banco no Supabase
-- Cole TUDO isto no "SQL Editor" do Supabase e clique em "Run".
-- Pode rodar de novo sem problema (não apaga dados).
-- =====================================================================

-- 1) Tabela única de "documentos".
--    Cada registro é um documento do site, identificado pelo caminho, como
--    "est/abc123" (estabelecimento) ou "est/abc123/produtos/xyz" (produto).
create table if not exists public.docs (
  path       text primary key,
  parent     text generated always as (regexp_replace(path, '/[^/]+$', '')) stored,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text default (auth.jwt() ->> 'email')
);
create index if not exists docs_parent_idx on public.docs (parent);

-- 2) Equipe: só quem estiver nesta lista consegue ver e alterar os dados.
create table if not exists public.equipe (
  email text primary key check (email = lower(email))
);

create or replace function public.na_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.equipe where email = lower(auth.jwt() ->> 'email'));
$$;

alter table public.docs   enable row level security;
alter table public.equipe enable row level security;  -- sem políticas: ninguém lê a lista pelo site

drop policy if exists "equipe le"     on public.docs;
drop policy if exists "equipe cria"   on public.docs;
drop policy if exists "equipe altera" on public.docs;
drop policy if exists "equipe apaga"  on public.docs;
create policy "equipe le"     on public.docs for select to authenticated using (public.na_equipe());
create policy "equipe cria"   on public.docs for insert to authenticated with check (public.na_equipe());
create policy "equipe altera" on public.docs for update to authenticated using (public.na_equipe()) with check (public.na_equipe());
create policy "equipe apaga"  on public.docs for delete to authenticated using (public.na_equipe());

-- 3) Mescla de objetos: gravar {"lanc": {"x": ...}} acrescenta a compra "x"
--    sem apagar as outras. Feito no banco, numa única operação, para que duas
--    nutricionistas lançando ao mesmo tempo não sobrescrevam uma à outra.
create or replace function public.jsonb_deep_merge(a jsonb, b jsonb) returns jsonb
language plpgsql immutable as $$
declare k text; v jsonb; r jsonb;
begin
  if a is null or jsonb_typeof(a) <> 'object' or b is null or jsonb_typeof(b) <> 'object' then
    return b;
  end if;
  r := a;
  for k, v in select * from jsonb_each(b) loop
    if jsonb_typeof(v) = 'object' and jsonb_typeof(r -> k) = 'object' then
      r := jsonb_set(r, array[k], public.jsonb_deep_merge(r -> k, v));
    else
      r := r || jsonb_build_object(k, v);
    end if;
  end loop;
  return r;
end $$;

-- grava um documento inteiro (p_merge = false) ou mesclando (p_merge = true)
create or replace function public.doc_set(p_path text, p_data jsonb, p_merge boolean default false)
returns void language plpgsql security invoker set search_path = public as $$
begin
  insert into public.docs as d (path, data) values (p_path, p_data)
  on conflict (path) do update
    set data = case when p_merge then public.jsonb_deep_merge(d.data, excluded.data) else excluded.data end,
        updated_at = now(),
        updated_by = auth.jwt() ->> 'email';
end $$;

-- altera um documento que já existe, mesclando
create or replace function public.doc_update(p_path text, p_data jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  update public.docs
     set data = public.jsonb_deep_merge(data, p_data),
         updated_at = now(),
         updated_by = auth.jwt() ->> 'email'
   where path = p_path;
  if not found then
    raise exception 'Documento não encontrado: %', p_path;
  end if;
end $$;

revoke execute on function public.doc_set(text, jsonb, boolean) from public, anon;
revoke execute on function public.doc_update(text, jsonb)       from public, anon;
grant  execute on function public.doc_set(text, jsonb, boolean) to authenticated;
grant  execute on function public.doc_update(text, jsonb)       to authenticated;
revoke execute on function public.na_equipe() from public, anon;
grant  execute on function public.na_equipe() to authenticated;
alter function public.jsonb_deep_merge(jsonb, jsonb) set search_path = public;

-- 4) Atualização ao vivo: quando uma nutricionista grava, a tela das outras atualiza.
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- 5) Quem pode entrar. Troque pelo(s) e-mail(s) real(is), em minúsculas,
--    e rode só esta parte de novo sempre que entrar alguém novo na equipe.
insert into public.equipe (email) values
  ('troque-pelo-seu-email@exemplo.com')
on conflict do nothing;
