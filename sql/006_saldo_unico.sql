-- =========================================================
-- Saldo num lugar só: marco no cadastro + lançamentos
-- =========================================================
-- Problema: existiam três portas para "saldo", com duas mecânicas
-- diferentes. No cadastro e no Perfil, o valor digitado virava um
-- lançamento de receita com categoria "Ajuste de Saldo" — dinheiro que
-- a pessoa já tinha entrava como dinheiro que ela ganhou no mês,
-- inflando Receitas e Economia. Em Movimentos, o valor ia para
-- `contas.saldo_inicial` e não entrava em total nenhum: era um número
-- parado, que só envelhecia.
--
-- Pior: nada no app criava a conta do tipo 'corrente'. Quem se
-- cadastrou pelo app ficou sem ela e, com isso, sem conseguir pagar
-- fatura de cartão — o botão recusava dizendo que não havia conta.
--
-- Agora o saldo tem uma origem só: o valor informado no cadastro, com a
-- data em `data_referencia`. Desse marco em diante o saldo é calculado
-- (receitas menos despesas efetivadas), e corrigi-lo é reescrever o
-- marco no Perfil — não mais inventar uma receita.
--
-- Este arquivo é idempotente: pode ser executado mais de uma vez sem
-- efeito colateral. Mesma convenção dos arquivos 002 a 005.
-- =========================================================

-- 1. Toda família passa a ter conta corrente, nem que seja com saldo zero.
--    Sem isso, quem se cadastrou antes desta mudança continua travado no
--    "Você ainda não tem conta corrente" ao tentar pagar a fatura.
insert into contas (familia_id, nome, tipo, saldo_inicial, data_referencia)
select f.id, 'Conta Corrente', 'corrente', 0, current_date
from familias f
where not exists (
  select 1 from contas c
  where c.familia_id = f.id
    and c.tipo = 'corrente'
    and c.empresa_id is null
);

-- 2. Marco das contas que já existiam.
--    O valor que está em `saldo_inicial` hoje foi digitado como "o que eu
--    tenho na conta AGORA", não como "o que eu tinha quando comecei". Por
--    isso o marco é a data de hoje: sem ele, o cálculo sairia subtraindo
--    de novo lançamentos que esse número já considerava.
update contas
set data_referencia = current_date
where tipo = 'corrente'
  and data_referencia is null;

-- 3. Conferência (não altera nada).
--    Esperado: nenhuma linha com data_referencia nula e uma conta
--    corrente por família.
-- select f.nome, c.saldo_inicial, c.data_referencia
-- from familias f
-- left join contas c
--   on c.familia_id = f.id and c.tipo = 'corrente' and c.empresa_id is null
-- order by f.nome;
