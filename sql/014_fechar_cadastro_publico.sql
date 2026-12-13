-- =====================================================================
-- Finify — ARQUIVO 014: fechar o cadastro público
-- =====================================================================
-- RODE POR ÚLTIMO, e só depois de:
--   1. o 013_consultor_acesso.sql ter rodado (senão seu painel de
--      consultor perde as famílias dos clientes)
--   2. a rota /api/cadastro estar publicada na Vercel
--   3. "Allow new users to sign up" desligado no Supabase
--      (Authentication → Providers)
--
-- Este arquivo QUEBRA o cadastro por código de convite que está no ar
-- hoje: ele tira do cliente a permissão de ler a tabela `familias`.
-- Rodar antes do deploy deixa todo mundo sem conseguir se cadastrar.
--
-- O que ele fecha: a policy `familias for select using (true)` deixa
-- qualquer pessoa com a anon key — que está no bundle do browser — rodar
--     supabase.from('familias').select('*')
-- e listar TODOS os codigo_convite do sistema, entrando em qualquer
-- família e lendo os lançamentos dela. É o furo mais grave do app hoje.
--
-- Seguro reexecutar.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Fim da leitura pública de familias
-- ---------------------------------------------------------------------
do $$
declare pol record;
begin
  for pol in
    select policyname from pg_policies
     where schemaname='public' and tablename='familias' and cmd in ('SELECT','ALL')
  loop
    execute format('drop policy %I on public.familias', pol.policyname);
    raise notice '[familias] derrubada policy % (leitura pública/ampla)', pol.policyname;
  end loop;
end $$;

revoke select on familias from anon;

-- Membro lê a própria família. O `or eh_admin()` é o que mantém o painel
-- /consultor enxergando as famílias dos clientes — sem ele, a lista de
-- clientes volta vazia.
create policy "familias_select_propria" on familias
for select to authenticated
using (id = minha_familia() or eh_admin());

-- ---------------------------------------------------------------------
-- 2. Criar família deixa de ser coisa do cliente
-- ---------------------------------------------------------------------
-- Quem cria família é /api/cadastro, com service role (ignora RLS).
-- Sem isto, um usuário logado ainda consegue inserir famílias à vontade.
do $$
declare pol record;
begin
  for pol in
    select policyname, cmd from pg_policies
     where schemaname='public' and tablename='familias' and cmd in ('INSERT','UPDATE','DELETE')
  loop
    execute format('drop policy %I on public.familias', pol.policyname);
    raise notice '[familias] derrubada policy % (%)', pol.policyname, pol.cmd;
  end loop;
end $$;

revoke insert, delete on familias from authenticated;

-- Membro ainda renomeia a própria família, se tiver acesso ativo.
-- Você, como admin, edita qualquer uma (o painel ajusta dados de cliente).
-- status / acesso_ate / acesso_origem só mudam via service role: o grant
-- de coluna abaixo é o que garante isso, não a policy.
create policy "familias_update" on familias
for update to authenticated
using ((id = minha_familia() and pode_escrever(id)) or eh_admin())
with check ((id = minha_familia() and pode_escrever(id)) or eh_admin());

revoke update on familias from authenticated;
grant update (nome, dizimista) on familias to authenticated;

commit;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
select tablename, policyname, cmd from pg_policies
 where schemaname='public' and tablename='familias' order by cmd, policyname;

-- Colunas que o cliente pode escrever em familias (deve listar só nome e dizimista)
select string_agg(column_name, ', ') as colunas_graváveis_pelo_cliente
  from information_schema.column_privileges
 where table_schema='public' and table_name='familias'
   and grantee='authenticated' and privilege_type='UPDATE';
