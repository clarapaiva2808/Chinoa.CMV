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

-- Tipo da conta: "profissional" vê e altera tudo; "cliente" só visualiza o estabelecimento da coluna est.
-- (quem já estava na lista quando a coluna foi criada fica como profissional; daí em diante o padrão é cliente)
alter table public.equipe add column if not exists papel text not null default 'profissional'
  check (papel in ('profissional', 'cliente'));
alter table public.equipe alter column papel set default 'cliente';
alter table public.equipe add column if not exists est text;   -- id do estabelecimento do cliente

create or replace function public.na_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.equipe where email = lower(auth.jwt() ->> 'email'));
$$;

create or replace function public.meu_papel() returns text
language sql stable security definer set search_path = '' as $$
  select papel from public.equipe where email = lower(auth.jwt() ->> 'email');
$$;

create or replace function public.e_profissional() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.meu_papel() = 'profissional', false);
$$;

-- o que cada conta pode ler
create or replace function public.pode_ler(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.equipe e
     where e.email = lower(auth.jwt() ->> 'email')
       and (e.papel = 'profissional'
            or p_path like 'categorias/%'              -- nomes das categorias, comuns a todos
            or p_path = 'est/' || e.est
            or starts_with(p_path, 'est/' || e.est || '/')));
$$;

alter table public.docs   enable row level security;
alter table public.equipe enable row level security;  -- sem políticas: ninguém lê a lista pelo site

drop policy if exists "equipe le"     on public.docs;
drop policy if exists "equipe cria"   on public.docs;
drop policy if exists "equipe altera" on public.docs;
drop policy if exists "equipe apaga"  on public.docs;
create policy "equipe le"     on public.docs for select to authenticated using (public.pode_ler(path));
create policy "equipe cria"   on public.docs for insert to authenticated with check (public.e_profissional());
create policy "equipe altera" on public.docs for update to authenticated using (public.e_profissional()) with check (public.e_profissional());
create policy "equipe apaga"  on public.docs for delete to authenticated using (public.e_profissional());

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
revoke execute on function public.meu_papel()      from public, anon;
revoke execute on function public.e_profissional() from public, anon;
revoke execute on function public.pode_ler(text)   from public, anon;
grant  execute on function public.pode_ler(text)   to authenticated;
grant  execute on function public.meu_papel()      to authenticated;
grant  execute on function public.e_profissional() to authenticated;
alter function public.jsonb_deep_merge(jsonb, jsonb) set search_path = public;

-- 4) Atualização ao vivo: quando uma nutricionista grava, a tela das outras atualiza.
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- 5) Contas criadas no site entram na hora, sempre como cliente e sem estabelecimento.
create or replace function public.liberar_conta_nova() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is not null and new.email <> '' then
    insert into public.equipe (email, papel) values (lower(new.email), 'cliente')
    on conflict (email) do update set papel = 'cliente', est = null;
  end if;
  return new;
end $$;
revoke execute on function public.liberar_conta_nova() from public, anon, authenticated;

drop trigger if exists liberar_conta_nova on auth.users;
create trigger liberar_conta_nova after insert on auth.users
  for each row execute function public.liberar_conta_nova();

-- Aba "Clientes" do site: só profissionais listam os clientes e escolhem o estabelecimento de cada um.
create or replace function public.listar_clientes() returns table (email text, est text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.e_profissional() then raise exception 'Só profissionais podem ver os clientes.'; end if;
  return query select e.email, e.est from public.equipe e where e.papel = 'cliente' order by e.email;
end $$;

create or replace function public.ligar_cliente(p_email text, p_est text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.e_profissional() then raise exception 'Só profissionais podem ligar clientes.'; end if;
  if p_est is not null and not exists (select 1 from public.docs where path = 'est/' || p_est and parent = 'est') then
    raise exception 'Estabelecimento não encontrado.';
  end if;
  update public.equipe set est = p_est where email = lower(p_email) and papel = 'cliente';
  if not found then raise exception 'Cliente não encontrado.'; end if;
end $$;
revoke execute on function public.listar_clientes()          from public, anon;
revoke execute on function public.ligar_cliente(text, text)  from public, anon;
grant  execute on function public.listar_clientes()          to authenticated;
grant  execute on function public.ligar_cliente(text, text)  to authenticated;

-- 6) Profissionais. Rode só esta parte DEPOIS de a pessoa ter conta (Authentication > Users),
--    com o e-mail em minúsculas e sem os dois traços do começo da linha.
-- update public.equipe set papel = 'profissional', est = null where email in ('troque-pelo-email@exemplo.com');
