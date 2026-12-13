-- =====================================================================
-- Finify — Controle de acesso | ARQUIVO 2 de 3: policies de escrita
-- =====================================================================
-- Rodar DEPOIS do arquivo 1. A partir daqui, família fora do estado
-- "ativo" não consegue mais criar/editar/apagar lançamento nem meta —
-- a trava é do banco, não da interface.
--
-- O script é defensivo: ele NÃO precisa saber o nome das suas policies.
-- 1) garante a policy de SELECT antes de mexer em qualquer coisa
-- 2) só então derruba as policies de escrita (inclusive FOR ALL)
-- 3) recria as de escrita com a checagem de acesso
--
-- Ao final, lista o que foi derrubado. Guarde essa saída.
-- =====================================================================

begin;

do $$
declare
  t    text;
  pol  record;
  v_tem_select boolean;
  tabelas text[] := array['lancamentos','metas'];   -- acrescente tabelas novas aqui
begin
  foreach t in array tabelas loop

    -- 1) SELECT garantido, mas SEM duplicar.
    --    Policies permissivas são combinadas com OR: criar uma policy de
    --    SELECT ao lado de outra que já exista AMPLIARIA a leitura se a sua
    --    for mais restritiva que esta. Então só criamos a de SELECT quando a
    --    tabela não tem nenhuma — caso em que a leitura vinha de uma policy
    --    FOR ALL que este script está a ponto de derrubar.
    select exists (
      select 1 from pg_policies
       where schemaname='public' and tablename=t and cmd='SELECT'
    ) into v_tem_select;

    if v_tem_select then
      raise notice '[%] policy de SELECT já existe, preservada como está', t;
    else
      execute format(
        'create policy %I on public.%I for select to authenticated using (familia_id = minha_familia())',
        t||'_select_familia', t);
      raise notice '[%] criada policy de SELECT (não havia nenhuma): %', t, t||'_select_familia';
    end if;

    -- 2) derruba toda policy de escrita (INSERT/UPDATE/DELETE) e as FOR ALL
    for pol in
      select policyname, cmd from pg_policies
       where schemaname='public' and tablename=t
         and cmd in ('INSERT','UPDATE','DELETE','ALL')
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
      raise notice '[%] derrubada policy % (%)', t, pol.policyname, pol.cmd;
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

    raise notice '[%] policies de escrita recriadas com trava de acesso', t;

  end loop;
end $$;

commit;

-- ---------------------------------------------------------------------
-- Conferência: como ficaram as policies
-- ---------------------------------------------------------------------
select tablename, policyname, cmd
  from pg_policies
 where schemaname='public' and tablename in ('lancamentos','metas','acessos')
 order by tablename, cmd, policyname;

-- ---------------------------------------------------------------------
-- DIAGNÓSTICO: policies frágeis que já existem (não criadas por aqui)
-- ---------------------------------------------------------------------
-- Qualquer linha que apareça aqui lê `profiles` por dentro da policy e
-- pode estourar "infinite recursion detected in policy for relation
-- profiles". Se vier alguma linha, rode o arquivo 4.
select tablename, policyname, cmd,
       case when tablename='profiles' then 'RECURSÃO: policy de profiles lê profiles'
            else 'FRÁGIL: troque pela função minha_familia()' end as problema
  from pg_policies
 where schemaname = 'public'
   and (qual ilike '%from profiles%' or with_check ilike '%from profiles%')
 order by tablename, policyname;
