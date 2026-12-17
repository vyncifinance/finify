-- =====================================================================
-- Finify — Módulo de relatórios e diagnóstico de saúde financeira
-- =====================================================================
-- Tudo aditivo. Nenhuma coluna existente muda de significado, nenhuma
-- policy existente é derrubada, nenhuma tela atual quebra se este arquivo
-- não rodar — o módulo degrada: a reserva aparece como "sem dados" e o
-- diagnóstico salva sem nota.
--
-- Seguro reexecutar. Rodar depois do 011.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. diagnosticos — a nota deixa de ser efêmera
-- ---------------------------------------------------------------------
-- Hoje a tabela guarda o que o consultor digitou. Passa a guardar também
-- o retrato que produziu a nota.
--
-- `indicadores` em jsonb é o ponto importante, e não é preguiça de
-- modelar: é o que torna a nota reprodutível. A metodologia vai mudar —
-- peso se ajusta, faixa se calibra —, e quando mudar, a nota de agosto
-- não pode mudar junto. Com o retrato gravado, o gráfico de evolução da
-- consultoria continua verdadeiro; sem ele, cada deploy reescreve o
-- passado. `versao` dentro do json diz com que régua aquela nota foi
-- medida.
alter table diagnosticos
  add column if not exists nota            numeric(5,2),
  add column if not exists classificacao   text,
  add column if not exists cobertura       numeric(5,4),
  add column if not exists indicadores     jsonb,
  add column if not exists periodo_inicio  date,
  add column if not exists periodo_fim     date,
  add column if not exists resumo          text;

-- Vale para linha nova; as antigas ficam com nota nula, que é a verdade:
-- foram diagnósticos escritos à mão, sem nota calculada.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'diagnosticos_classificacao_valida') then
    alter table diagnosticos add constraint diagnosticos_classificacao_valida
      check (classificacao is null or classificacao in ('excelente','boa','atencao','critica','parcial'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'diagnosticos_nota_valida') then
    alter table diagnosticos add constraint diagnosticos_nota_valida
      check (nota is null or (nota >= 0 and nota <= 100));
  end if;
end $$;

create index if not exists diagnosticos_consultoria_data_idx
  on diagnosticos (consultoria_id, created_at desc);

-- ---------------------------------------------------------------------
-- 2. planos_acao — os sete campos que a recomendação precisa ter
-- ---------------------------------------------------------------------
-- A especificação exige, de cada recomendação: problema, evidência,
-- impacto financeiro, ação, prioridade, meta e indicador de
-- acompanhamento. A tabela tinha `descricao` e `prazo`.
--
-- `descricao` continua sendo a ação (é o que as telas já leem). O resto
-- entra ao lado. `origem` separa o que o motor sugeriu do que o consultor
-- escreveu — sem isso não dá para medir se as recomendações automáticas
-- são aceitas ou descartadas, que é a única forma de calibrar as regras.
alter table planos_acao
  add column if not exists problema        text,
  add column if not exists evidencia       jsonb,
  add column if not exists impacto_mensal  numeric(14,2),
  add column if not exists prioridade      smallint,
  add column if not exists meta_sugerida   text,
  add column if not exists indicador       text,
  add column if not exists origem          text not null default 'consultor',
  add column if not exists diagnostico_id  uuid references diagnosticos(id) on delete set null,
  add column if not exists concluida_em    timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'planos_acao_prioridade_valida') then
    alter table planos_acao add constraint planos_acao_prioridade_valida
      check (prioridade is null or prioridade between 1 and 3);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'planos_acao_origem_valida') then
    alter table planos_acao add constraint planos_acao_origem_valida
      check (origem in ('consultor','motor'));
  end if;
end $$;

create index if not exists planos_acao_consultoria_prioridade_idx
  on planos_acao (consultoria_id, prioridade nulls last, created_at);

-- ---------------------------------------------------------------------
-- 3. posicoes_investimento — qual posição é a reserva de emergência
-- ---------------------------------------------------------------------
-- Sem esta coluna o indicador de reserva não existe. A alternativa seria
-- somar toda a renda fixa e chamar de reserva, o que é inventar dado: a
-- especificação é explícita em não presumir que a família tem reserva.
-- Enquanto ninguém marcar nada, o indicador aparece como "sem dados" e
-- sai do denominador da nota — não como zero, que seria uma afirmação
-- falsa sobre a família.
alter table posicoes_investimento
  add column if not exists eh_reserva boolean not null default false;

create index if not exists posicoes_reserva_idx
  on posicoes_investimento (familia_id) where eh_reserva;

-- ---------------------------------------------------------------------
-- 4. A família marca ação como concluída
-- ---------------------------------------------------------------------
-- Decisão: sim. Sem isso o indicador de acompanhamento mede só o que o
-- consultor lembrou de marcar, e o plano de ação vira relatório em vez
-- de ferramenta.
--
-- NÃO é uma policy de UPDATE em planos_acao. Policy de linha não sabe
-- restringir coluna: a família poderia reescrever a própria recomendação,
-- o impacto e a meta — e aí "ação concluída" deixa de significar nada.
-- Grant de coluna também não serve, porque o consultor usa o mesmo papel
-- `authenticated` e perderia o direito de editar o resto.
--
-- Então a escrita continua restrita a admin e a família passa por esta
-- função, que troca exatamente um campo e nada mais.
create or replace function concluir_acao(acao_id uuid, concluida boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  fid uuid;
begin
  select familia_da_consultoria(p.consultoria_id) into fid
    from planos_acao p where p.id = acao_id;

  if fid is null then
    raise exception 'Ação não encontrada';
  end if;

  -- A própria família, ou o consultor. Família em somente-leitura não
  -- marca nada: `pode_escrever` é a mesma trava do resto do app.
  if not (eh_admin() or (fid = minha_familia() and pode_escrever(fid))) then
    raise exception 'Sem permissão para alterar esta ação';
  end if;

  update planos_acao
     set status       = case when concluida then 'concluida' else 'pendente' end,
         concluida_em = case when concluida then now() else null end
   where id = acao_id;
end $$;

revoke all on function concluir_acao(uuid, boolean) from public;
grant execute on function concluir_acao(uuid, boolean) to authenticated;

commit;

-- ---------------------------------------------------------------------
-- CONFERÊNCIA
-- ---------------------------------------------------------------------
-- Espera-se: as colunas novas presentes e a RLS das três tabelas ligada.
select 'diagnosticos' as tabela,
       count(*) filter (where column_name in ('nota','classificacao','cobertura','indicadores','periodo_inicio','periodo_fim','resumo')) as colunas_novas,
       7 as esperado
  from information_schema.columns
 where table_schema = 'public' and table_name = 'diagnosticos'
union all
select 'planos_acao',
       count(*) filter (where column_name in ('problema','evidencia','impacto_mensal','prioridade','meta_sugerida','indicador','origem','diagnostico_id','concluida_em')),
       9
  from information_schema.columns
 where table_schema = 'public' and table_name = 'planos_acao'
union all
select 'posicoes_investimento',
       count(*) filter (where column_name = 'eh_reserva'),
       1
  from information_schema.columns
 where table_schema = 'public' and table_name = 'posicoes_investimento';
