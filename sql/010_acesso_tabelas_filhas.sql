-- =====================================================================
-- Finify — Controle de acesso | ARQUIVO 2c: tabelas filhas
-- =====================================================================
-- Para as tabelas que NÃO têm `familia_id` e dependem de um pai.
-- Se a "CONFERÊNCIA 2" do arquivo 2b voltou vazia, você não precisa deste
-- arquivo. Se voltou com outras tabelas além destas duas, me mande a lista.
--
-- Trata:
--   importacao_itens.importacao_id -> importacoes.familia_id
--   aportes_posicao.posicao_id     -> posicoes_investimento.familia_id
--
-- Seguro reexecutar.
-- =====================================================================

begin;

-- Um helper por pai: resolve a família e a trava numa só leitura.
-- security definer para não depender do RLS do pai.
create or replace function pode_escrever_importacao(iid uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select i.familia_id = minha_familia() and pode_escrever(i.familia_id)
       from importacoes i where i.id = iid), false)
$$;

create or replace function familia_da_importacao(iid uuid)
returns uuid language sql stable security definer set search_path = public
as $$ select familia_id from importacoes where id = iid $$;

create or replace function pode_escrever_posicao(pid uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select p.familia_id = minha_familia() and pode_escrever(p.familia_id)
       from posicoes_investimento p where p.id = pid), false)
$$;

create or replace function familia_da_posicao(pid uuid)
returns uuid language sql stable security definer set search_path = public
as $$ select familia_id from posicoes_investimento where id = pid $$;

revoke all on function familia_da_importacao(uuid), familia_da_posicao(uuid) from public;
grant execute on function pode_escrever_importacao(uuid), pode_escrever_posicao(uuid) to authenticated;
grant execute on function familia_da_importacao(uuid), familia_da_posicao(uuid) to authenticated;

do $$
declare
  pol record;
  cfg record;
begin
  for cfg in
    select * from (values
      ('importacao_itens','importacao_id','familia_da_importacao','pode_escrever_importacao'),
      ('aportes_posicao', 'posicao_id',   'familia_da_posicao',   'pode_escrever_posicao')
    ) as v(tabela, fk, fn_familia, fn_pode)
  loop
    -- a tabela pode não existir neste banco
    if not exists (select 1 from information_schema.tables
                    where table_schema='public' and table_name=cfg.tabela) then
      raise notice '[%] tabela não existe aqui, pulando', cfg.tabela;
      continue;
    end if;

    execute format('alter table public.%I enable row level security', cfg.tabela);

    -- derruba TODAS as policies: nas filhas a leitura também precisa ser
    -- reescrita, porque `using (true)` deixa qualquer um ler os itens.
    for pol in
      select policyname from pg_policies
       where schemaname='public' and tablename=cfg.tabela
    loop
      execute format('drop policy %I on public.%I', pol.policyname, cfg.tabela);
    end loop;

    -- leitura: membro da família do pai (vale em somente-leitura)
    execute format(
      'create policy %I on public.%I for select to authenticated using (%I(%I) = minha_familia())',
      cfg.tabela||'_select_familia', cfg.tabela, cfg.fn_familia, cfg.fk);

    -- escrita: só com acesso ativo
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (%I(%I))',
      cfg.tabela||'_insert_ativo', cfg.tabela, cfg.fn_pode, cfg.fk);
    execute format(
      'create policy %I on public.%I for update to authenticated using (%I(%I)) with check (%I(%I))',
      cfg.tabela||'_update_ativo', cfg.tabela, cfg.fn_pode, cfg.fk, cfg.fn_pode, cfg.fk);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (%I(%I))',
      cfg.tabela||'_delete_ativo', cfg.tabela, cfg.fn_pode, cfg.fk);

    raise notice '[%] travada via %', cfg.tabela, cfg.fk;
  end loop;
end $$;

commit;

select tablename, policyname, cmd from pg_policies
 where schemaname='public' and tablename in ('importacao_itens','aportes_posicao')
 order by tablename, cmd;
