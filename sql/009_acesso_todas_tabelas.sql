-- =====================================================================
-- Finify — Controle de acesso | ARQUIVO 2b: travar TODAS as tabelas
-- =====================================================================
-- O arquivo 02 travou só `lancamentos` e `metas`. O banco do Finify tem
-- muito mais tabela com dado de família, e cada uma sem trava é uma porta
-- aberta: família em somente-leitura continuaria cadastrando conta, bem,
-- orçamento, investimento.
--
-- Este arquivo NÃO tem lista fixa. Ele descobre sozinho toda tabela do
-- schema `public` que tenha uma coluna `familia_id` e aplica a trava.
-- Tabela nova no futuro: rode este arquivo de novo e ela entra.
--
-- Tabelas sem `familia_id` (filhas, que dependem de um pai) são
-- PULADAS e listadas no fim — essas precisam de tratamento à mão.
--
-- Seguro reexecutar. Rodar DEPOIS do 01 e do 02.
-- =====================================================================

begin;

do $$
declare
  t        text;
  pol      record;
  v_select boolean;
  n_travadas int := 0;
begin
  for t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables tb
        on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     where c.table_schema = 'public'
       and c.column_name  = 'familia_id'
       and tb.table_type  = 'BASE TABLE'
       -- fora da regra de propósito:
       -- profiles: protegida por grant de coluna (role/familia_id)
       -- acessos : só service role escreve
       and c.table_name not in ('profiles','acessos')
     order by c.table_name
  loop
    -- garante RLS ligado
    execute format('alter table public.%I enable row level security', t);

    -- 1) SELECT: só cria se não houver nenhuma, para não ampliar leitura
    select exists (
      select 1 from pg_policies
       where schemaname='public' and tablename=t and cmd='SELECT'
    ) into v_select;

    if not v_select then
      execute format(
        'create policy %I on public.%I for select to authenticated using (familia_id = minha_familia())',
        t||'_select_familia', t);
      raise notice '[%] criada policy de SELECT (não havia nenhuma)', t;
    end if;

    -- 2) derruba escrita antiga (inclusive FOR ALL)
    for pol in
      select policyname, cmd from pg_policies
       where schemaname='public' and tablename=t
         and cmd in ('INSERT','UPDATE','DELETE','ALL')
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;

    -- 3) escrita só com acesso ativo
    execute format($f$
      create policy %I on public.%I for insert to authenticated
      with check (familia_id = minha_familia() and pode_escrever(familia_id))
    $f$, t||'_insert_ativo', t);

    execute format($f$
      create policy %I on public.%I for update to authenticated
      using (familia_id = minha_familia() and pode_escrever(familia_id))
      with check (familia_id = minha_familia() and pode_escrever(familia_id))
    $f$, t||'_update_ativo', t);

    execute format($f$
      create policy %I on public.%I for delete to authenticated
      using (familia_id = minha_familia() and pode_escrever(familia_id))
    $f$, t||'_delete_ativo', t);

    n_travadas := n_travadas + 1;
    raise notice '[%] travada', t;
  end loop;

  raise notice '----------------------------------------';
  raise notice '% tabelas travadas', n_travadas;
end $$;

commit;

-- ---------------------------------------------------------------------
-- CONFERÊNCIA 1: toda tabela com familia_id está travada?
-- ---------------------------------------------------------------------
-- Espera-se "TRAVADA" em todas. "FALTANDO" = algo deu errado.
select c.table_name as tabela,
       case when (select count(*) from pg_policies p
                   where p.schemaname='public' and p.tablename=c.table_name
                     and p.policyname like '%\_ativo') = 3
            then 'TRAVADA' else 'FALTANDO' end as situacao
  from information_schema.columns c
  join information_schema.tables tb
    on tb.table_schema=c.table_schema and tb.table_name=c.table_name
 where c.table_schema='public' and c.column_name='familia_id'
   and tb.table_type='BASE TABLE'
   and c.table_name not in ('profiles','acessos')
 order by 2 desc, 1;

-- ---------------------------------------------------------------------
-- CONFERÊNCIA 2: tabelas que FICARAM DE FORA (não têm familia_id)
-- ---------------------------------------------------------------------
-- Estas dependem de um pai (ex: importacao_itens -> importacoes).
-- Enquanto não forem tratadas, família em somente-leitura ainda escreve
-- nelas. Me mande esta lista que eu escrevo a policy de cada uma.
select tb.table_name as tabela_sem_familia_id,
       (select string_agg(k.column_name, ', ')
          from information_schema.columns k
         where k.table_schema='public' and k.table_name=tb.table_name
           and k.column_name like '%\_id') as colunas_de_ligacao,
       (select count(*) from pg_policies p
         where p.schemaname='public' and p.tablename=tb.table_name) as policies
  from information_schema.tables tb
 where tb.table_schema='public' and tb.table_type='BASE TABLE'
   and tb.table_name not in ('profiles','acessos','familias')
   and not exists (
     select 1 from information_schema.columns c
      where c.table_schema='public' and c.table_name=tb.table_name
        and c.column_name='familia_id')
 order by 1;
