// Saldo da conta corrente — fonte única, usada por Movimentos e pelo Dashboard.
//
// O saldo deixou de ser um número digitado que fica parado até alguém lembrar de
// atualizar. Ele parte de um MARCO — quanto a pessoa tinha quando se cadastrou,
// gravado em `contas.saldo_inicial` com a data em `contas.data_referencia` — e
// anda sozinho: soma o que entrou e subtrai o que saiu da conta depois dessa data.
//
// O ponto delicado é o cartão, e ele é fácil de errar em dobro:
//
//   • A compra no cartão NÃO passa pela conta corrente. Ela debita o cartão.
//   • Quando a fatura é paga, o app faz duas coisas: marca cada compra daquele
//     cartão como `fatura_paga = true` E cria um lançamento único, o "Pagamento
//     de fatura", debitado da conta corrente.
//
// Ou seja: filtrar por `fatura_paga` aqui subtrairia o mesmo dinheiro duas vezes —
// uma por cada compra quitada, outra pelo pagamento consolidado. O que decide é a
// CONTA do lançamento: se saiu de um cartão, não encostou no saldo da conta
// corrente; se saiu de qualquer outra (ou de nenhuma, nos lançamentos antigos),
// saiu da conta.
//
// Repare que é o espelho da regra do orçamento (OrcamentosSection), e de propósito:
// lá se quer o gasto por categoria, então valem as compras e se descarta o
// pagamento da fatura; aqui se quer o caixa, então vale o pagamento da fatura e se
// descartam as compras.
//
// Lançamento anterior ao marco é ignorado — já está embutido no valor informado.
//
// Este módulo é compartilhado de propósito. Pela regra de consistência entre telas
// do CLAUDE.md, toda tela que mostra saldo precisa usar esta mesma conta; mudou
// aqui, muda em todas.

export type LancamentoSaldo = {
  tipo: string
  valor: number | string
  data: string
  conta_id?: string | null
}

export type MarcoConta = {
  saldo_inicial?: number | string | null
  data_referencia?: string | null
} | null | undefined

/**
 * Saldo da conta corrente hoje.
 *
 * @param conta       a conta corrente (marco e data de referência)
 * @param lancamentos lançamentos da família, do marco até hoje
 * @param idsCartoes  ids das contas do tipo cartão — o que sai delas não toca no saldo
 *
 * Devolve `null` quando não existe conta corrente. Nesse caso a tela deve omitir o
 * saldo, nunca mostrar zero: zero é uma afirmação sobre o dinheiro da pessoa, e
 * "não sei" não é a mesma coisa que "você não tem nada".
 */
export function calcularSaldoConta(
  conta: MarcoConta,
  lancamentos: LancamentoSaldo[],
  idsCartoes: Set<string> | string[] = [],
): number | null {
  if (!conta) return null

  const cartoes = idsCartoes instanceof Set ? idsCartoes : new Set(idsCartoes || [])
  const marco = Number(conta.saldo_inicial) || 0
  const desde = conta.data_referencia || null

  return (lancamentos || []).reduce((saldo, l) => {
    if (desde && l.data < desde) return saldo
    if (l.conta_id && cartoes.has(l.conta_id)) return saldo
    const valor = Number(l.valor) || 0
    if (l.tipo === 'receita') return saldo + valor
    if (l.tipo === 'despesa') return saldo - valor
    return saldo
  }, marco)
}
