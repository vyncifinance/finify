-- =====================================================================
-- Finify — Controle de acesso | ARQUIVO 2d: módulo de consultoria
-- =====================================================================
-- Fecha o que sobrou da CONFERÊNCIA 2 do arquivo 2b:
--   sessoes, diagnosticos, notas_consultor, planos_acao  (via consultoria_id)
--   planos                                               (catálogo, não é dado de família)
-- E conserta importacao_itens, que tem familia_id e não precisava passar
-- pelo pai como o 2c fez.
--
-- DECISÃO IMPORTANTE, leia:
-- Diagnóstico, sessão, nota e plano de ação são produzidos por VOCÊ, o
-- consultor — não pela família. Então a escrita neles fica restrita a
-- `profiles.role = 'admin'`, e NÃO depende de `pode_escrever`. Se
-- dependesse, você perderia o direito de escrever nas suas próprias notas
-- no dia em que o contrato da família vencesse.
-- A família LÊ (inclusive em somente-leitura) e não escreve.
--
-- Se você quiser que a família marque plano de ação como concluído, me
-- avise: é uma policy a mais, não uma mudança de desenho.
--
-- Seguro reexecutar. Rodar depois do 2b e do 2c.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function eh_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select role = 'admin' from profiles where id = auth.uid()), false) $$;

create or replace function familia_da_consultoria(cid uuid)
returns uuid language sql stable security definer set search_path = public
as $$ select familia_id from consultorias where id = cid $$;

revoke all on function familia_da_consultoria(uuid) from public;
grant execute on function eh_admin() to authenticated;
grant execute on function familia_da_consultoria(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 1. Filhas de consultorias
-- ---------------------------------------------------------------------
do $$
declare
  t   text;
  pol record;
  tabelas text[] := array['sessoes','diagnosticos','notas_consultor','planos_acao'];
begin
  foreach t in array tabelas loop
    if not exists (select 1 from information_schema.tables
                    where table_schema='public' and table_name=t) then
      raise notice '[%] não existe aqui, pulando', t; continue;
    end if;

    execute format('alter table public.%I enable row level security', t);

    for pol in select policyname from pg_policies
                where schemaname='public' and tablename=t
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;

    -- leitura: a família da consultoria, ou você
    execute format($f$
      create policy %I on public.%I for select to authenticated
      using (familia_da_consultoria(consultoria_id) = minha_familia() or eh_admin())
    $f$, t||'_select_familia', t);

    -- escrita: só admin (o consultor)
    execute format($f$
      create policy %I on public.%I for insert to authenticated
      with check (eh_admin())
    $f$, t||'_insert_admin', t);

    execute format($f$
      create policy %I on public.%I for update to authenticated
      using (eh_admin()) with check (eh_admin())
    $f$, t||'_update_admin', t);

    execute format($f$
      create policy %I on public.%I for delete to authenticated
      using (eh_admin())
    $f$, t||'_delete_admin', t);

    raise notice '[%] leitura = família da consultoria | escrita = admin', t;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. planos — catálogo de preços, não é dado de família
-- ---------------------------------------------------------------------
-- Estava com RLS ligada e ZERO policies: nesse estado ninguém lê nada
-- (nem você, pelo app), o que silenciosamente quebra qualquer tela de
-- preço. Aqui ela fica legível por todo usuário logado e gravável só por
-- admin — preço não se edita pelo cliente.
do $$
declare pol record;
begin
  if not exists (select 1 from information_schema.tables
                  where table_schema='public' and table_name='planos') then
    raise notice '[planos] não existe aqui, pulando';
  else
    alter table public.planos enable row level security;
    for pol in select policyname from pg_policies
                where schemaname='public' and tablename='planos'
    loop
      execute format('drop policy %I on public.planos', pol.policyname);
    end loop;

    create policy "planos_select_todos" on public.planos
      for select to authenticated using (true);

    -- nenhuma policy de escrita, de propósito: tabela de preço não se
    -- edita pelo cliente. Você muda preço pelo Table Editor do Supabase
    -- ou por rota com service role. Menos uma superfície de ataque.
    revoke insert, update, delete on public.planos from authenticated;

    raise notice '[planos] leitura = todo usuário logado | escrita = só service role';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. importacao_itens — aceita os DOIS caminhos
-- ---------------------------------------------------------------------
-- Ela tem `familia_id` E `importacao_id`. Exigir só `familia_id` quebraria
-- a importação se o seu código insere o item sem preencher essa coluna,
-- confiando no pai. Exigir só o pai quebraria se `importacao_id` vier nulo.
-- Então a regra resolve a família por `familia_id` quando ela existe e
-- cai para o pai quando é nula. Funciona nos dois casos.
do $$
declare
  pol record;
  tem_familia boolean;
  tem_pai boolean;
begin
  if not exists (select 1 from information_schema.tables
                  where table_schema='public' and table_name='importacao_itens') then
    raise notice '[importacao_itens] não existe aqui, pulando';
    return;
  end if;

  select exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='importacao_itens'
                    and column_name='familia_id') into tem_familia;
  select exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='importacao_itens'
                    and column_name='importacao_id') into tem_pai;

  if not tem_familia then
    raise notice '[importacao_itens] sem familia_id, fica como o 2c deixou';
    return;
  end if;

  for pol in select policyname from pg_policies
              where schemaname='public' and tablename='importacao_itens'
  loop
    execute format('drop policy %I on public.importacao_itens', pol.policyname);
  end loop;

  if tem_pai then
    -- familia_id quando preenchido, senão resolve pelo pai
    create policy "importacao_itens_select_familia" on public.importacao_itens
      for select to authenticated
      using (coalesce(familia_id, familia_da_importacao(importacao_id)) = minha_familia());
    create policy "importacao_itens_insert_ativo" on public.importacao_itens
      for insert to authenticated
      with check (coalesce(familia_id, familia_da_importacao(importacao_id)) = minha_familia()
                  and pode_escrever(coalesce(familia_id, familia_da_importacao(importacao_id))));
    create policy "importacao_itens_update_ativo" on public.importacao_itens
      for update to authenticated
      using (coalesce(familia_id, familia_da_importacao(importacao_id)) = minha_familia()
             and pode_escrever(coalesce(familia_id, familia_da_importacao(importacao_id))))
      with check (coalesce(familia_id, familia_da_importacao(importacao_id)) = minha_familia()
                  and pode_escrever(coalesce(familia_id, familia_da_importacao(importacao_id))));
    create policy "importacao_itens_delete_ativo" on public.importacao_itens
      for delete to authenticated
      using (coalesce(familia_id, familia_da_importacao(importacao_id)) = minha_familia()
             and pode_escrever(coalesce(familia_id, familia_da_importacao(importacao_id))));
    raise notice '[importacao_itens] travada por familia_id com fallback no pai';
  else
    create policy "importacao_itens_select_familia" on public.importacao_itens
      for select to authenticated using (familia_id = minha_familia());
    create policy "importacao_itens_insert_ativo" on public.importacao_itens
      for insert to authenticated with check (familia_id = minha_familia() and pode_escrever(familia_id));
    create policy "importacao_itens_update_ativo" on public.importacao_itens
      for update to authenticated using (familia_id = minha_familia() and pode_escrever(familia_id))
      with check (familia_id = minha_familia() and pode_escrever(familia_id));
    create policy "importacao_itens_delete_ativo" on public.importacao_itens
      for delete to authenticated using (familia_id = minha_familia() and pode_escrever(familia_id));
    raise notice '[importacao_itens] travada por familia_id';
  end if;
end $$;

commit;

-- ---------------------------------------------------------------------
-- CONFERÊNCIA FINAL: sobrou alguma tabela sem nenhuma proteção?
-- ---------------------------------------------------------------------
-- Espera-se ZERO linhas. Qualquer linha aqui é tabela que família em
-- somente-leitura ainda consegue escrever.
select tb.table_name as tabela,
       (select count(*) from pg_policies p
         where p.schemaname='public' and p.tablename=tb.table_name) as policies,
       case when (select bool_or(c.relrowsecurity) from pg_class c
                   join pg_namespace n on n.oid=c.relnamespace
                  where n.nspname='public' and c.relname=tb.table_name)
            then 'RLS ligada' else 'RLS DESLIGADA' end as rls
  from information_schema.tables tb
 where tb.table_schema='public' and tb.table_type='BASE TABLE'
   -- protegidas por outro mecanismo, de propósito:
   --   planos   -> catálogo, só leitura
   --   profiles -> grant de coluna (nome, email)
   --   familias -> grant de coluna (nome, dizimista) + policy própria
   --   acessos  -> só leitura da própria família, escrita só service role
   and tb.table_name not in ('planos','profiles','familias','acessos')
   and not exists (
     select 1 from pg_policies p
      where p.schemaname='public' and p.tablename=tb.table_name
        and (p.policyname like '%\_ativo' or p.policyname like '%\_admin'))
 order by 1;
