-- =====================================================================
-- Finify — ARQUIVO 013: devolver ao consultor o acesso entre famílias
-- =====================================================================
-- CONSERTO. Rode ANTES do 014_fechar_cadastro_publico.sql.
--
-- O 009_acesso_todas_tabelas.sql trancou toda tabela com `familia_id` na família do próprio
-- usuário. Isso está certo para a família, e errado para VOCÊ: o painel
-- /consultor lê dados dos clientes, que são outras famílias.
--
-- O que quebrou: `consultorias` (o painel lê em 8 lugares) e `contas`
-- (em 3). As policies `admin_consultor_select_lancamentos` e
-- `admin_consultor_select_metas` do 002 sobreviveram, porque o 009 não
-- mexe em policy de SELECT que já existe — por isso lançamentos e metas
-- dos clientes continuaram aparecendo e o estrago ficou parcial.
--
-- `saude_financeira_familia` é view, não tabela: não foi afetada.
--
-- Seguro reexecutar.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. consultorias — o contrato é seu, não da família
-- ---------------------------------------------------------------------
-- A família LÊ a própria consultoria (para a tela mostrar "sua consultoria
-- vai até tal data"). Quem cria, edita e encerra é você.
--
-- A escrita NÃO passa por `pode_escrever`: se passasse, você perderia o
-- direito de encerrar a consultoria de uma família exatamente quando o
-- acesso dela vencesse.
do $$
declare pol record;
begin
  if not exists (select 1 from information_schema.tables
                  where table_schema='public' and table_name='consultorias') then
    raise notice '[consultorias] não existe aqui, pulando';
    return;
  end if;

  for pol in select policyname from pg_policies
              where schemaname='public' and tablename='consultorias'
  loop
    execute format('drop policy %I on public.consultorias', pol.policyname);
  end loop;

  create policy "consultorias_select" on public.consultorias
    for select to authenticated
    using (familia_id = minha_familia() or eh_admin());

  create policy "consultorias_insert_admin" on public.consultorias
    for insert to authenticated with check (eh_admin());
  create policy "consultorias_update_admin" on public.consultorias
    for update to authenticated using (eh_admin()) with check (eh_admin());
  create policy "consultorias_delete_admin" on public.consultorias
    for delete to authenticated using (eh_admin());

  raise notice '[consultorias] leitura = própria família ou admin | escrita = admin';
end $$;

-- ---------------------------------------------------------------------
-- 2. Leitura de admin nos dados financeiros dos CLIENTES
-- ---------------------------------------------------------------------
-- Aqui vale a SUA regra, não uma mais frouxa. O 002 já definia que o
-- consultor só enxerga lançamentos e metas de família com consultoria de
-- status 'ativo' — uma garantia de privacidade deliberada: você não
-- bisbilhota as transações de quem não é seu cliente.
--
-- Policies permissivas se somam com OR, então uma regra ampla aqui
-- AFROUXARIA aquela restrição. Por isso o mesmo critério é replicado, e
-- as tabelas que já têm policy de admin (lancamentos e metas, do 002)
-- são puladas em vez de ganharem uma segunda, mais larga.
create or replace function eh_consultor_da_familia(fid uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select eh_admin()
     and exists (
       select 1 from consultorias c
        where c.familia_id = fid and c.status = 'ativo'
     )
$$;

grant execute on function eh_consultor_da_familia(uuid) to authenticated;

do $$
declare
  t text;
  n int := 0;
  pulou int := 0;
begin
  for t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables tb
        on tb.table_schema=c.table_schema and tb.table_name=c.table_name
     where c.table_schema='public' and c.column_name='familia_id'
       and tb.table_type='BASE TABLE'
       and c.table_name not in ('profiles','acessos','consultorias')
     order by c.table_name
  loop
    -- já tem policy de admin sua? não mexe.
    if exists (
      select 1 from pg_policies
       where schemaname='public' and tablename=t
         and cmd='SELECT' and policyname like 'admin\_consultor%'
    ) then
      pulou := pulou + 1;
      raise notice '[%] já tem policy de admin do 002, preservada', t;
      continue;
    end if;

    if not exists (
      select 1 from pg_policies
       where schemaname='public' and tablename=t and policyname = t||'_select_admin'
    ) then
      execute format(
        'create policy %I on public.%I for select to authenticated using (eh_consultor_da_familia(familia_id))',
        t||'_select_admin', t);
      n := n + 1;
      raise notice '[%] leitura de admin liberada (só cliente com consultoria ativa)', t;
    end if;
  end loop;
  raise notice '% tabelas liberadas, % preservadas', n, pulou;
end $$;

-- ---------------------------------------------------------------------
-- 3. profiles — ver o nome e o e-mail dos membros do cliente
-- ---------------------------------------------------------------------
-- Aqui, ao contrário dos dados financeiros, a leitura é ampla de
-- propósito: para administrar acesso (conceder cortesia, lançar
-- consultoria, suspender) você precisa ver as famílias e seus membros
-- ANTES de existir consultoria — inclusive quem nunca foi seu cliente.
-- É nome e e-mail, não extrato. A policy da família fica como está;
-- esta é só um OR para admin.
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname='public' and tablename='profiles' and policyname='profiles_select_admin'
  ) then
    create policy "profiles_select_admin" on public.profiles
      for select to authenticated using (eh_admin());
    raise notice '[profiles] leitura de admin liberada';
  end if;
end $$;

commit;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
select tablename, policyname, cmd
  from pg_policies
 where schemaname='public'
   and (policyname like '%\_select\_admin' or tablename = 'consultorias')
 order by tablename, cmd, policyname;
