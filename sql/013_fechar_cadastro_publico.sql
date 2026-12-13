-- =====================================================================
-- Finify — Controle de acesso | ARQUIVO 3 de 3: fechar o cadastro
-- =====================================================================
-- ATENÇÃO À ORDEM. Este arquivo QUEBRA o cadastro por código de convite
-- que está no ar hoje, porque ele tira do cliente a permissão de ler a
-- tabela `familias`.
--
-- Rode SOMENTE depois que a rota /api/cadastro (service role) estiver
-- publicada em produção. Se rodar antes, ninguém consegue se cadastrar
-- até o deploy sair.
--
-- Hoje a policy `familias for select using (true)` deixa qualquer pessoa
-- com a anon key — que está no bundle do browser — rodar
--     supabase.from('familias').select('*')
-- e listar TODOS os codigo_convite do sistema, entrando em qualquer
-- família e lendo os lançamentos dela. É o furo mais grave do app hoje.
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

-- membro lê apenas a própria família
create policy "familias_select_propria" on familias
for select to authenticated
using (id = minha_familia());

-- ---------------------------------------------------------------------
-- 2. Criar família deixa de ser coisa do cliente
-- ---------------------------------------------------------------------
-- Quem cria família é /api/cadastro, com service role (ignora RLS).
-- Sem isso, um usuário logado ainda consegue inserir famílias à vontade.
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

-- membro ainda pode renomear a própria família, se tiver acesso ativo.
-- status / acesso_ate / acesso_origem só mudam via service role.
create policy "familias_update_nome" on familias
for update to authenticated
using (id = minha_familia() and pode_escrever(id))
with check (id = minha_familia() and pode_escrever(id));

revoke update on familias from authenticated;
grant update (nome, dizimista) on familias to authenticated;

commit;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
select tablename, policyname, cmd from pg_policies
 where schemaname='public' and tablename='familias' order by cmd;
