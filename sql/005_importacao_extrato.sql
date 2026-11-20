-- =========================================================
-- Importação de extrato bancário
-- =========================================================
-- Fluxo: o usuário envia o OFX/CSV do banco, o sistema lê cada
-- transação, compara com o que já existe em `lancamentos` para não
-- duplicar, sugere categoria e pergunta só o que ficou em dúvida.
--
-- Três objetos novos:
--   importacoes          — um registro por arquivo enviado
--   importacao_itens     — uma linha do extrato, com o que foi decidido
--   regras_categorizacao — o que o usuário ensinou ("contém X -> Y")
--
-- E três colunas em `lancamentos` para rastrear a origem e permitir
-- desfazer uma importação inteira.
--
-- Este arquivo é idempotente: pode ser executado mais de uma vez sem
-- efeito colateral. Mesma convenção dos arquivos 002, 003 e 004.
-- =========================================================


-- ---------------------------------------------------------
-- 1. Colunas novas em lancamentos
-- ---------------------------------------------------------
-- origem        : 'manual' (digitado na tela) ou 'importacao' (veio do extrato).
--                 Default 'manual' para que todo lançamento antigo continue
--                 se comportando exatamente como antes.
-- fitid         : identificador único da transação dado pelo próprio banco
--                 no OFX. É a chave forte de deduplicação entre importações.
-- importacao_id : qual importação criou este lançamento. Permite o
--                 "desfazer importação" apagando só o que veio dela.
alter table lancamentos
  add column if not exists origem text not null default 'manual';

alter table lancamentos
  add column if not exists fitid text;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name   = 'lancamentos'
       and column_name  = 'origem'
  ) then
    raise exception 'lancamentos.origem nao foi criada';
  end if;
end $$;

-- Dois extratos do mesmo mês não podem gerar o mesmo lançamento duas
-- vezes. O índice é parcial: lançamentos manuais (fitid null) não são
-- afetados e podem repetir à vontade.
create unique index if not exists lancamentos_familia_fitid_uniq
  on lancamentos (familia_id, fitid)
  where fitid is not null;

create index if not exists lancamentos_origem_idx
  on lancamentos (familia_id, origem);


-- ---------------------------------------------------------
-- 2. Tabela: importacoes
-- ---------------------------------------------------------
-- empresa_id null = importação do contexto Pessoal (família).
-- conta_id diz de qual conta/cartão o extrato veio — é o que decide se
-- a despesa entra como já efetivada (conta corrente) ou como fatura
-- pendente (cartão de crédito).
create table if not exists importacoes (
  id                uuid primary key default gen_random_uuid(),
  familia_id        uuid not null references familias(id) on delete cascade,
  empresa_id        uuid references empresas(id) on delete cascade,
  conta_id          uuid references contas(id) on delete set null,
  user_id           uuid not null references profiles(id) on delete cascade,

  arquivo_nome      text not null,
  formato           text not null default 'ofx',   -- 'ofx' | 'csv'
  banco             text,

  periodo_inicio    date,
  periodo_fim       date,

  total_transacoes  integer not null default 0,
  total_duplicadas  integer not null default 0,
  total_prontas     integer not null default 0,
  total_duvidas     integer not null default 0,
  total_lancadas    integer not null default 0,

  -- 'revisando' : usuário ainda está conciliando
  -- 'concluida' : lançamentos criados
  -- 'cancelada' : abandonada ou desfeita
  status            text not null default 'revisando',

  created_at        timestamptz not null default now(),
  concluida_em      timestamptz
);

create index if not exists importacoes_familia_idx
  on importacoes (familia_id, created_at desc);

create index if not exists importacoes_familia_empresa_idx
  on importacoes (familia_id, empresa_id);


-- ---------------------------------------------------------
-- 3. Tabela: importacao_itens
-- ---------------------------------------------------------
-- Uma linha por transação lida do arquivo. Guarda tanto o que o banco
-- mandou (descricao_original, fitid) quanto o que o sistema decidiu
-- (categoria_sugerida, confianca) e o que o usuário confirmou
-- (categoria_final, membro).
create table if not exists importacao_itens (
  id                    uuid primary key default gen_random_uuid(),
  importacao_id         uuid not null references importacoes(id) on delete cascade,
  familia_id            uuid not null references familias(id) on delete cascade,

  -- dados crus do extrato
  fitid                 text,
  data                  date not null,
  valor                 numeric(14,2) not null,
  tipo                  text not null,              -- 'receita' | 'despesa'
  descricao_original    text not null,

  -- o que o motor sugeriu
  categoria_sugerida    text,
  confianca             integer not null default 0, -- 0 a 100
  -- de onde veio o palpite: 'regra' | 'historico' | 'dicionario' | 'nenhuma'
  origem_sugestao       text not null default 'nenhuma',

  -- situação na conciliação
  -- 'duplicada' | 'pronta' | 'duvida' | 'lancada' | 'ignorada'
  situacao              text not null default 'duvida',
  lancamento_duplicado_id uuid references lancamentos(id) on delete set null,
  lancamento_id         uuid references lancamentos(id) on delete set null,

  -- o que o usuário confirmou
  categoria_final       text,
  membro                text,

  created_at            timestamptz not null default now()
);

create index if not exists importacao_itens_importacao_idx
  on importacao_itens (importacao_id, situacao);

create index if not exists importacao_itens_familia_idx
  on importacao_itens (familia_id);


-- ---------------------------------------------------------
-- 4. Tabela: regras_categorizacao
-- ---------------------------------------------------------
-- O aprendizado do sistema. Quando o usuário resolve uma dúvida e marca
-- "criar regra", nasce uma linha aqui — e na próxima importação aquela
-- descrição nem chega a virar pergunta.
--
-- padrao é sempre guardado em MAIÚSCULAS e sem acento, porque é assim
-- que os bancos escrevem o descritor. A comparação é feita sobre a
-- descrição do extrato normalizada da mesma forma.
create table if not exists regras_categorizacao (
  id                uuid primary key default gen_random_uuid(),
  familia_id        uuid not null references familias(id) on delete cascade,
  empresa_id        uuid references empresas(id) on delete cascade,
  user_id           uuid references profiles(id) on delete set null,

  padrao            text not null,
  -- 'contem' : a descrição contém o padrão (caso comum)
  -- 'igual'  : a descrição é exatamente o padrão
  comparacao        text not null default 'contem',

  categoria         text not null,
  tipo_lancamento   text not null default 'despesa', -- 'receita' | 'despesa'
  membro            text,
  dizimar           boolean,

  criada_de_importacao_id uuid references importacoes(id) on delete set null,
  vezes_aplicada    integer not null default 0,
  ativa             boolean not null default true,

  created_at        timestamptz not null default now()
);

-- A mesma família não deve ter duas regras idênticas competindo.
create unique index if not exists regras_familia_padrao_uniq
  on regras_categorizacao (familia_id, padrao, tipo_lancamento);

create index if not exists regras_familia_ativa_idx
  on regras_categorizacao (familia_id, ativa);


-- ---------------------------------------------------------
-- 5. RLS
-- ---------------------------------------------------------
-- Mesmo isolamento do resto do projeto: cada usuário só enxerga dados
-- da própria família. As quatro operações são declaradas explicitamente
-- em cada tabela — esquecer UPDATE/DELETE é a causa mais comum de
-- "editei e não salvou" neste projeto.
alter table importacoes          enable row level security;
alter table importacao_itens     enable row level security;
alter table regras_categorizacao enable row level security;

-- importacoes
drop policy if exists "importacoes_select" on importacoes;
create policy "importacoes_select" on importacoes
  for select
  using (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "importacoes_insert" on importacoes;
create policy "importacoes_insert" on importacoes
  for insert
  with check (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "importacoes_update" on importacoes;
create policy "importacoes_update" on importacoes
  for update
  using (familia_id in (select familia_id from profiles where id = auth.uid()))
  with check (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "importacoes_delete" on importacoes;
create policy "importacoes_delete" on importacoes
  for delete
  using (familia_id in (select familia_id from profiles where id = auth.uid()));

-- importacao_itens
drop policy if exists "importacao_itens_select" on importacao_itens;
create policy "importacao_itens_select" on importacao_itens
  for select
  using (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "importacao_itens_insert" on importacao_itens;
create policy "importacao_itens_insert" on importacao_itens
  for insert
  with check (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "importacao_itens_update" on importacao_itens;
create policy "importacao_itens_update" on importacao_itens
  for update
  using (familia_id in (select familia_id from profiles where id = auth.uid()))
  with check (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "importacao_itens_delete" on importacao_itens;
create policy "importacao_itens_delete" on importacao_itens
  for delete
  using (familia_id in (select familia_id from profiles where id = auth.uid()));

-- regras_categorizacao
drop policy if exists "regras_select" on regras_categorizacao;
create policy "regras_select" on regras_categorizacao
  for select
  using (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "regras_insert" on regras_categorizacao;
create policy "regras_insert" on regras_categorizacao
  for insert
  with check (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "regras_update" on regras_categorizacao;
create policy "regras_update" on regras_categorizacao
  for update
  using (familia_id in (select familia_id from profiles where id = auth.uid()))
  with check (familia_id in (select familia_id from profiles where id = auth.uid()));

drop policy if exists "regras_delete" on regras_categorizacao;
create policy "regras_delete" on regras_categorizacao
  for delete
  using (familia_id in (select familia_id from profiles where id = auth.uid()));


-- ---------------------------------------------------------
-- 6. Conferência das policies
-- ---------------------------------------------------------
-- Mesmo bloco de aviso usado no arquivo 004.
do $$
declare
  t        text;
  faltando text;
begin
  foreach t in array array['importacoes', 'importacao_itens', 'regras_categorizacao']
  loop
    select string_agg(op, ', ')
      into faltando
    from (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) as esperado(op)
    where not exists (
      select 1
        from pg_policies
       where schemaname = 'public'
         and tablename  = t
         and (cmd = esperado.op or cmd = 'ALL')
    );

    if faltando is not null then
      raise warning '%: sem policy de RLS para %. Revise antes de usar em producao.', t, faltando;
    end if;
  end loop;
end $$;


-- ---------------------------------------------------------
-- 7. Backfill
-- ---------------------------------------------------------
-- Nada é alterado em lançamentos existentes. Todos continuam com
-- origem = 'manual' e fitid = null, exatamente como antes, e nenhuma
-- tela que já soma `lancamentos` muda de comportamento por causa deste
-- arquivo. As colunas novas só passam a ser preenchidas pelos
-- lançamentos criados pela tela de importação.
