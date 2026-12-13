-- =====================================================================
-- Finify — Consultas de operação (SQL Editor do Supabase)
-- =====================================================================
-- Enquanto a tela /admin não existe, este arquivo é o painel.
-- NÃO rode tudo de uma vez: copie o bloco que você precisa.
-- =====================================================================


-- ─────────────────────────────────────────────────────────────────────
-- PAINEL: quem tem acesso, até quando, por qual motivo
-- ─────────────────────────────────────────────────────────────────────
select f.nome                                            as familia,
       f.codigo_convite                                  as codigo,
       (select count(*) from profiles p where p.familia_id = f.id) as membros,
       f.acesso_origem                                   as origem,
       f.acesso_ate                                      as vence_em,
       f.acesso_ate - (now() at time zone 'America/Sao_Paulo')::date as dias,
       f.status,
       estado_acesso(f.id)                               as estado
  from familias f
 order by case estado_acesso(f.id)
            when 'leitura' then 1      -- urgente: janela de conversão aberta
            when 'ativo'   then 2
            else 3 end,
          f.acesso_ate nulls first;


-- ─────────────────────────────────────────────────────────────────────
-- VENCENDO: quem precisa de contato nos próximos 15 dias
-- ─────────────────────────────────────────────────────────────────────
select f.nome, f.acesso_origem, f.acesso_ate,
       f.acesso_ate - (now() at time zone 'America/Sao_Paulo')::date as faltam_dias,
       (select string_agg(p.email, ', ') from profiles p where p.familia_id = f.id) as emails
  from familias f
 where estado_acesso(f.id) = 'ativo'
   and f.acesso_ate <= (now() at time zone 'America/Sao_Paulo')::date + 15
 order by f.acesso_ate;


-- ─────────────────────────────────────────────────────────────────────
-- JANELA DE CONVERSÃO: em somente-leitura, ainda dá para vender
-- ─────────────────────────────────────────────────────────────────────
select f.nome, f.acesso_origem as origem_anterior, f.acesso_ate as venceu_em,
       30 - ((now() at time zone 'America/Sao_Paulo')::date - f.acesso_ate) as dias_restantes_leitura,
       (select count(*) from lancamentos l where l.familia_id = f.id) as lancamentos_na_conta,
       (select string_agg(p.email, ', ') from profiles p where p.familia_id = f.id) as emails
  from familias f
 where estado_acesso(f.id) = 'leitura'
 order by f.acesso_ate;


-- ─────────────────────────────────────────────────────────────────────
-- CONCEDER: liberar de graça (grupo 1)
-- ─────────────────────────────────────────────────────────────────────
-- Troque o código da família e o prazo. 12 meses é o padrão recomendado;
-- para sem prazo use date '2099-12-31' (mas prefira ter prazo).
insert into acessos (familia_id, origem, inicio, fim, observacao)
select f.id, 'cortesia', current_date,
       (current_date + interval '12 months')::date,
       'Cortesia — motivo aqui'
  from familias f
 where f.codigo_convite = 'XXX-0000';          -- <<< trocar


-- ─────────────────────────────────────────────────────────────────────
-- CONCEDER: consultoria de N meses (grupo 2)
-- ─────────────────────────────────────────────────────────────────────
insert into acessos (familia_id, origem, inicio, fim, observacao)
select f.id, 'consultoria', current_date,
       (current_date + interval '3 months')::date,   -- <<< 3, 6 ou 12
       'Consultoria — contrato de 3 meses, assinado em ' || current_date
  from familias f
 where f.codigo_convite = 'XXX-0000';          -- <<< trocar


-- ─────────────────────────────────────────────────────────────────────
-- RENOVAR: nova concessão, não UPDATE na antiga
-- ─────────────────────────────────────────────────────────────────────
-- Inserir uma linha nova preserva o histórico. O cache pega a data mais
-- distante automaticamente. Nunca edite o `fim` de uma concessão antiga
-- só para esticar o prazo — você apaga o registro do que aconteceu.
insert into acessos (familia_id, origem, inicio, fim, observacao)
select f.id, f.acesso_origem, current_date,
       (greatest(f.acesso_ate, current_date) + interval '3 months')::date,
       'Renovação'
  from familias f
 where f.codigo_convite = 'XXX-0000';          -- <<< trocar


-- ─────────────────────────────────────────────────────────────────────
-- CANCELAR uma concessão (chargeback, distrato)
-- ─────────────────────────────────────────────────────────────────────
-- O acesso volta para a concessão vigente anterior, se houver.
update acessos set cancelado_em = now()
 where familia_id = (select id from familias where codigo_convite = 'XXX-0000')
   and origem = 'assinatura'
   and cancelado_em is null;


-- ─────────────────────────────────────────────────────────────────────
-- SUSPENDER / REATIVAR (tranca administrativa, independe do prazo)
-- ─────────────────────────────────────────────────────────────────────
update familias set status = 'suspensa' where codigo_convite = 'XXX-0000';
update familias set status = 'ativa'    where codigo_convite = 'XXX-0000';


-- ─────────────────────────────────────────────────────────────────────
-- HISTÓRICO de uma família
-- ─────────────────────────────────────────────────────────────────────
select a.origem, a.inicio, a.fim, a.observacao, a.cancelado_em, a.created_at
  from acessos a
  join familias f on f.id = a.familia_id
 where f.codigo_convite = 'XXX-0000'           -- <<< trocar
 order by a.created_at;


-- ─────────────────────────────────────────────────────────────────────
-- CRON diário — rodar 1x por dia (Vercel Cron -> rota -> esta query)
-- ─────────────────────────────────────────────────────────────────────
-- Necessário porque concessão com `inicio` no futuro não dispara trigger
-- no dia em que entra em vigor.
select recalcular_acesso(id) from familias;


-- ─────────────────────────────────────────────────────────────────────
-- PROMOVER você a admin (uma vez, pelo SQL Editor)
-- ─────────────────────────────────────────────────────────────────────
-- O cliente não pode escrever na coluna `role`, de propósito.
update profiles set role = 'admin' where email = 'seu@email.com';   -- <<< trocar
