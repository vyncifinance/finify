// Relatório 5 — o diagnóstico virando ação.
//
// Motor de regras, não modelo de linguagem. Cada regra olha os indicadores e, se
// a evidência existir, emite uma recomendação com os sete campos que a seção 5
// do documento exige: problema, evidência, impacto, ação, prioridade, meta e
// indicador de acompanhamento.
//
// Por que regra e não LLM: o resultado é o mesmo amanhã, dá para auditar número
// por número, e não há como alucinar valor — todo número da frase vem do campo
// `evidencia`, que vem da query. Regra sem evidência não dispara, o que atende
// "não crie dados fictícios" por construção, não por vigilância.
//
// Se um dia valer a pena um texto mais humano, o lugar do LLM é a redação do
// parágrafo de abertura, recebendo estes números prontos. Nunca o cálculo.

import type { Indicadores } from './indicadores'
import type { Score } from './score'
import { rotuloLongo } from './periodo'

export type Prioridade = 1 | 2 | 3   // 1 = agora, 2 = este trimestre, 3 = quando der

export const PRIORIDADE_CONFIG: Record<Prioridade, { label: string; cor: string; fundo: string }> = {
  1: { label: 'Agora',        cor: '#9F1239', fundo: '#FFF1F2' },
  2: { label: 'Este mês',     cor: '#B45309', fundo: '#FFFBEB' },
  3: { label: 'Quando der',   cor: '#145A45', fundo: '#F0FDF4' },
}

export interface Recomendacao {
  chave: string
  problema: string
  evidencia: Record<string, unknown>
  evidenciaTexto: string
  impactoMensal: number | null       // R$/mês em jogo; null quando não é quantificável
  acao: string
  prioridade: Prioridade
  meta: string
  indicador: string                  // o que acompanhar no próximo mês
}

export interface Conquista {
  chave: string
  texto: string
  detalhe: string
}

export interface PlanoGerado {
  recomendacoes: Recomendacao[]
  conquistas: Conquista[]
  pendenciasDeDado: string[]         // o que falta cadastrar para o diagnóstico fechar
}

function reais(v: number): string {
  return `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function pct(v: number): string {
  return `${Math.round(v * 100)}%`
}

// ---------------------------------------------------------------------------

export function gerarPlano(ind: Indicadores, score: Score): PlanoGerado {
  const r: Recomendacao[] = []
  const eq = ind.equilibrio
  const po = ind.poupanca
  const en = ind.endividamento
  const re = ind.reserva
  const co = ind.comportamento

  // --- Equilíbrio ---------------------------------------------------------

  if (eq.temDados && eq.comprometimento !== null && eq.comprometimento > 1) {
    const excesso = eq.despesa - eq.receita
    r.push({
      chave: 'gasta_mais_que_ganha',
      problema: 'A família gasta mais do que ganha de forma sustentada',
      evidencia: { receita: eq.receita, despesa: eq.despesa, comprometimento: eq.comprometimento, meses: eq.mesesAvaliados },
      evidenciaTexto: `Mediana de ${eq.mesesAvaliados} meses fechados: receita de ${reais(eq.receita)} contra despesa de ${reais(eq.despesa)}.`,
      impactoMensal: excesso,
      acao: 'Cortar o excesso antes de qualquer outra ação — enquanto a despesa for maior que a receita, nenhuma meta de poupança se sustenta. Começar pelas categorias não essenciais de maior valor.',
      prioridade: 1,
      meta: `Reduzir a despesa mensal em ${reais(excesso)} para fechar o mês no zero`,
      indicador: 'Saldo mensal (receita − despesa)',
    })
  } else if (eq.temDados && eq.comprometimento !== null && eq.comprometimento > 0.85) {
    const alvo = eq.receita * 0.80
    r.push({
      chave: 'comprometimento_alto',
      problema: `${pct(eq.comprometimento)} da renda está comprometida com despesas`,
      evidencia: { comprometimento: eq.comprometimento, receita: eq.receita, despesa: eq.despesa },
      evidenciaTexto: `Sobram ${pct(1 - eq.comprometimento)} da renda, o que deixa a família sem folga para imprevisto.`,
      impactoMensal: eq.despesa - alvo,
      acao: 'Trazer o comprometimento para abaixo de 80% da renda, liberando folga para reserva e imprevistos.',
      prioridade: 2,
      meta: `Despesa mensal até ${reais(alvo)}`,
      indicador: 'Percentual da renda comprometida',
    })
  }

  if (eq.temDados && eq.mesesAvaliados >= 3 && eq.mesesNegativos >= Math.ceil(eq.mesesAvaliados / 2)) {
    r.push({
      chave: 'meses_negativos',
      problema: 'O mês fecha no vermelho com frequência',
      evidencia: { mesesNegativos: eq.mesesNegativos, mesesAvaliados: eq.mesesAvaliados },
      evidenciaTexto: `${eq.mesesNegativos} dos últimos ${eq.mesesAvaliados} meses fecharam com saldo negativo.`,
      impactoMensal: null,
      acao: 'Mapear os meses negativos e identificar se o furo é recorrente (despesa fixa alta demais) ou pontual (gasto sazonal sem provisão).',
      prioridade: 1,
      meta: 'Três meses seguidos com saldo positivo',
      indicador: 'Número de meses com saldo negativo',
    })
  }

  // --- Poupança: o diagnóstico central do produto -------------------------

  if (po.temDados && po.capacidade > 0 && po.guardado < po.capacidade * 0.3) {
    const perdido = po.capacidade - po.guardado
    r.push({
      chave: 'sobra_sem_poupanca',
      problema: 'A família tem capacidade de poupar, mas o dinheiro não vira reserva',
      evidencia: { capacidade: po.capacidade, sobra: po.sobra, guardado: po.guardado, taxa: po.taxa, mesesComAporte: po.mesesComAporte, mesesAvaliados: po.mesesAvaliados },
      evidenciaTexto: `A família tem ${reais(po.capacidade)} por mês de folga, mas só ${reais(po.guardado)} viraram aporte. Houve aporte em ${po.mesesComAporte} de ${po.mesesAvaliados} meses.`,
      impactoMensal: perdido,
      acao: 'Separar um percentual fixo assim que a receita entra, antes de gastar — transferência no dia do pagamento, não no fim do mês com o que sobrar.',
      prioridade: 1,
      meta: `Guardar ${reais(po.capacidade * 0.7)} por mês, todo mês`,
      indicador: 'Taxa de poupança efetiva (quanto virou patrimônio)',
    })
  }

  if (po.temDados && po.taxa !== null && po.taxa > 0 && po.taxa < 0.10 && po.guardado >= po.capacidade * 0.3) {
    r.push({
      chave: 'poupanca_baixa',
      problema: `A taxa de poupança está em ${pct(po.taxa)} da renda`,
      evidencia: { taxa: po.taxa, guardado: po.guardado, receita: ind.equilibrio.receita },
      evidenciaTexto: `A família guarda ${reais(po.guardado)} por mês. A referência de trabalho é 10% a 20% da renda.`,
      impactoMensal: ind.equilibrio.receita * 0.10 - po.guardado,
      acao: 'Subir o aporte em degraus, acompanhando a folga real do mês, em vez de um salto que não se sustenta.',
      prioridade: 2,
      meta: `Chegar a ${reais(ind.equilibrio.receita * 0.10)} por mês (10% da renda)`,
      indicador: 'Taxa de poupança efetiva',
    })
  }

  // --- Despesas e comportamento -------------------------------------------

  for (const alta of co.categoriasEmAlta.slice(0, 3)) {
    r.push({
      chave: `categoria_em_alta:${alta.categoria}`,
      problema: `Despesas com ${alta.categoria} subiram ${pct(alta.variacao)} sobre a própria média`,
      evidencia: { categoria: alta.categoria, valor: alta.valor, medianaAnterior: alta.medianaAnterior, variacao: alta.variacao },
      evidenciaTexto: `${reais(alta.valor)} no mês de referência contra ${reais(alta.medianaAnterior)} de mediana dos três meses anteriores.`,
      impactoMensal: alta.impacto,
      acao: `Definir um limite mensal para ${alta.categoria} e acompanhar o acumulado semanalmente, não só no fechamento.`,
      prioridade: alta.impacto >= ind.equilibrio.receita * 0.05 ? 1 : 2,
      meta: `Voltar ${alta.categoria} para ${reais(alta.medianaAnterior)} por mês`,
      indicador: `Gasto mensal em ${alta.categoria}`,
    })
  }

  const pesada = ind.despesas.categorias.find(c => c.aceitaCorte && c.pctRenda >= 0.15)
  if (pesada) {
    r.push({
      chave: `categoria_pesada:${pesada.categoria}`,
      problema: `${pesada.categoria} consome ${pct(pesada.pctRenda)} da renda`,
      evidencia: { categoria: pesada.categoria, valor: pesada.valor, pctRenda: pesada.pctRenda, pctDespesa: pesada.pctDespesa },
      evidenciaTexto: `${reais(pesada.valor)} no mês, ${pct(pesada.pctDespesa)} de toda a despesa — e é uma categoria não essencial.`,
      impactoMensal: pesada.valor * 0.3,
      acao: `Revisar ${pesada.categoria} item a item: é a categoria não essencial com maior peso na renda, então é onde o corte dói menos e rende mais.`,
      prioridade: 2,
      meta: `Reduzir ${pesada.categoria} em 30%, para ${reais(pesada.valor * 0.7)}`,
      indicador: `Participação de ${pesada.categoria} na renda`,
    })
  }

  if (co.despesaCresceMaisQueReceita) {
    r.push({
      chave: 'despesa_cresce_mais',
      problema: 'As despesas estão crescendo mais rápido que as receitas',
      evidencia: { tendenciaReceita: eq.tendenciaReceita, tendenciaDespesa: eq.tendenciaDespesa },
      evidenciaTexto: `Tendência de ${reais(eq.tendenciaDespesa)} por mês na despesa contra ${reais(eq.tendenciaReceita)} na receita.`,
      impactoMensal: eq.tendenciaDespesa - eq.tendenciaReceita,
      acao: 'Congelar o patamar de despesa no valor atual até a receita alcançar — o problema aqui é a velocidade, não o nível.',
      prioridade: 2,
      meta: 'Despesa estável por três meses',
      indicador: 'Tendência mensal de despesa × receita',
    })
  }

  for (const e of co.estourosOrcamento.slice(0, 2)) {
    r.push({
      chave: `orcamento_estourado:${e.categoria}`,
      problema: `O limite de ${e.categoria} foi estourado neste mês`,
      evidencia: { categoria: e.categoria, limite: e.limite, gasto: e.gasto },
      evidenciaTexto: `${reais(e.gasto)} gastos contra um limite de ${reais(e.limite)}.`,
      impactoMensal: e.gasto - e.limite,
      acao: 'Decidir entre ajustar o limite para um valor realista ou segurar o gasto — limite que estoura todo mês não é limite, é anotação.',
      prioridade: 3,
      meta: `Fechar ${e.categoria} dentro de ${reais(e.limite)}`,
      indicador: `Orçamento de ${e.categoria}`,
    })
  }

  if (ind.comprometimentoFixas !== null && ind.comprometimentoFixas > 0.5) {
    r.push({
      chave: 'fixas_altas',
      problema: `${pct(ind.comprometimentoFixas)} da renda já está comprometida com despesas fixas`,
      evidencia: { comprometimentoFixas: ind.comprometimentoFixas, receita: eq.receita },
      evidenciaTexto: 'Despesa fixa alta tira a capacidade de reagir: num mês de receita menor, não há o que cortar rápido.',
      impactoMensal: null,
      acao: 'Revisar contratos recorrentes um a um (assinaturas, planos, serviços) e renegociar ou cancelar o que não é usado.',
      prioridade: 2,
      meta: 'Despesas fixas abaixo de 50% da renda',
      indicador: 'Percentual da renda em despesas fixas',
    })
  }

  // --- Endividamento -------------------------------------------------------

  if (en.temDados && en.comprometimento !== null && en.comprometimento > 0.30) {
    const alvo = eq.receita * 0.30
    r.push({
      chave: 'endividamento_alto',
      problema: `${pct(en.comprometimento)} da renda está comprometida com parcelas e dívidas`,
      evidencia: { comprometimento: en.comprometimento, mensal: en.mensal, estoque: en.estoque, parcelasAbertas: en.parcelasAbertas },
      evidenciaTexto: `${reais(en.mensal)} por mês em compromissos${en.estoque > 0 ? `, com ${reais(en.estoque)} de saldo devedor registrado` : ''}.`,
      impactoMensal: en.mensal - alvo,
      acao: 'Listar as dívidas por taxa de juros e atacar a mais cara primeiro, sem assumir parcelamento novo durante o processo.',
      prioridade: 1,
      meta: `Trazer o compromisso mensal para ${reais(alvo)} (30% da renda)`,
      indicador: 'Percentual da renda em dívidas',
    })
  }

  if (en.temDados && en.tendencia > 0 && en.comprometimento !== null && en.comprometimento <= 0.30) {
    r.push({
      chave: 'divida_crescendo',
      problema: 'O compromisso mensal com dívidas está subindo',
      evidencia: { tendencia: en.tendencia, mensal: en.mensal, parcelasAbertas: en.parcelasAbertas },
      evidenciaTexto: `Crescimento de ${reais(en.tendencia)} por mês. Há ${en.parcelasAbertas} parcela(s) em aberto.`,
      impactoMensal: en.tendencia,
      acao: 'Parar de assumir parcelamento novo até as parcelas em aberto terminarem — o nível ainda é saudável, a direção não.',
      prioridade: 2,
      meta: 'Compromisso mensal estável ou em queda por três meses',
      indicador: 'Tendência do compromisso mensal',
    })
  }

  // --- Reserva --------------------------------------------------------------

  if (re.temDados && re.mesesCobertos !== null && re.mesesCobertos < 3) {
    const faltam = re.despesaEssencial * 3 - re.valor
    r.push({
      chave: 'reserva_curta',
      problema: `A reserva cobre ${re.mesesCobertos.toFixed(1)} mês(es) de despesa essencial`,
      evidencia: { valor: re.valor, despesaEssencial: re.despesaEssencial, mesesCobertos: re.mesesCobertos },
      evidenciaTexto: `${reais(re.valor)} de reserva contra ${reais(re.despesaEssencial)} de despesa essencial por mês.`,
      impactoMensal: null,
      acao: 'Levar a reserva a três meses antes de pensar em qualquer investimento de prazo mais longo.',
      prioridade: re.mesesCobertos < 1 ? 1 : 2,
      meta: `Acumular ${reais(faltam)} para chegar a três meses`,
      indicador: 'Meses de despesa essencial cobertos pela reserva',
    })
  }

  // --- Dízimo ---------------------------------------------------------------

  if (ind.dizimo.aplicavel && !ind.dizimo.emDia && ind.dizimo.alvo > 0) {
    const falta = ind.dizimo.alvo - ind.dizimo.pago
    r.push({
      chave: 'dizimo_pendente',
      problema: 'O dízimo do mês de referência ficou abaixo do valor calculado',
      evidencia: { base: ind.dizimo.base, alvo: ind.dizimo.alvo, pago: ind.dizimo.pago },
      evidenciaTexto: `${reais(ind.dizimo.pago)} registrados contra ${reais(ind.dizimo.alvo)} (10% de ${reais(ind.dizimo.base)}).`,
      impactoMensal: falta,
      acao: 'Lançar o dízimo junto com a receita, no mesmo dia, em vez de deixar para o fim do mês.',
      prioridade: 2,
      meta: `Dízimo de ${reais(ind.dizimo.alvo)} registrado todo mês`,
      indicador: 'Dízimo pago sobre o calculado',
    })
  }

  r.sort((a, b) => {
    if (a.prioridade !== b.prioridade) return a.prioridade - b.prioridade
    return (b.impactoMensal ?? 0) - (a.impactoMensal ?? 0)
  })

  return { recomendacoes: r, conquistas: gerarConquistas(ind), pendenciasDeDado: pendencias(ind, score) }
}

// ---------------------------------------------------------------------------
// O que a família está fazendo certo. O documento pede isso explicitamente, e
// não é cortesia: consultoria que só aponta erro não é seguida até o fim.
// ---------------------------------------------------------------------------

function gerarConquistas(ind: Indicadores): Conquista[] {
  const c: Conquista[] = []
  const eq = ind.equilibrio
  const po = ind.poupanca
  const co = ind.comportamento

  if (co.mesesSeguidosPositivos >= 3) {
    c.push({
      chave: 'meses_positivos',
      texto: `${co.mesesSeguidosPositivos} meses seguidos no azul`,
      detalhe: 'Fechar o mês positivo de forma repetida é o comportamento que sustenta todo o resto.',
    })
  }

  if (po.temDados && po.mesesAvaliados > 0 && po.mesesComAporte === po.mesesAvaliados && po.mesesAvaliados >= 3) {
    c.push({
      chave: 'aporte_todo_mes',
      texto: 'Guardou dinheiro em todos os meses avaliados',
      detalhe: `${reais(po.totalGuardadoJanela)} acumulados no período.`,
    })
  }

  if (po.temDados && po.taxa !== null && po.taxa >= 0.20) {
    c.push({
      chave: 'poupanca_alta',
      texto: `Taxa de poupança de ${pct(po.taxa)} da renda`,
      detalhe: 'Acima da referência de trabalho, que é de 10% a 20%.',
    })
  }

  if (eq.temDados && eq.comprometimento !== null && eq.comprometimento <= 0.65) {
    c.push({
      chave: 'folga',
      texto: `Só ${pct(eq.comprometimento)} da renda comprometida`,
      detalhe: 'Folga suficiente para absorver imprevisto sem recorrer a crédito.',
    })
  }

  if (ind.reserva.temDados && ind.reserva.mesesCobertos !== null && ind.reserva.mesesCobertos >= 6) {
    c.push({
      chave: 'reserva_completa',
      texto: `Reserva de ${ind.reserva.mesesCobertos.toFixed(1)} meses de despesa essencial`,
      detalhe: 'Meta de seis meses atingida.',
    })
  }

  if (ind.dizimo.aplicavel && ind.dizimo.mesesAvaliados >= 3 && ind.dizimo.mesesEmDia === ind.dizimo.mesesAvaliados) {
    c.push({
      chave: 'dizimo_em_dia',
      texto: 'Dízimo em dia em todos os meses avaliados',
      detalhe: 'Compromisso mantido mesmo nos meses de receita menor.',
    })
  }

  if (ind.endividamento.temDados && ind.endividamento.comprometimento !== null && ind.endividamento.comprometimento <= 0.10) {
    c.push({
      chave: 'pouca_divida',
      texto: 'Endividamento sob controle',
      detalhe: `Apenas ${pct(ind.endividamento.comprometimento)} da renda em parcelas e dívidas.`,
    })
  }

  if (co.oscilacao !== null && co.oscilacao <= 0.15 && eq.mesesAvaliados >= 3) {
    c.push({
      chave: 'previsivel',
      texto: 'Despesa previsível mês a mês',
      detalhe: `Variação de apenas ${pct(co.oscilacao)} entre os meses.`,
    })
  }

  return c
}

// ---------------------------------------------------------------------------
// O que falta cadastrar. Aparece na tela no lugar onde estaria o indicador —
// dizer "não sei" é informação; preencher com zero seria mentira.
// ---------------------------------------------------------------------------

function pendencias(ind: Indicadores, score: Score): string[] {
  const p: string[] = []

  if (!ind.reserva.temDados) {
    p.push('Nenhuma posição marcada como reserva de emergência. Marque em Investimentos para o indicador de reserva entrar no diagnóstico.')
  }
  if (ind.endividamento.semRegistro) {
    p.push('Nenhuma dívida, parcela ou financiamento registrado. Se a família tem financiamento, cadastre na categoria Empréstimos e financiamentos.')
  }
  if (score.limitadoPorHistorico) {
    p.push(`Apenas ${ind.equilibrio.mesesAvaliados} mês(es) fechado(s) com lançamento. A classificação fica limitada até haver três.`)
  }
  if (!ind.comportamento.temOrcamento) {
    p.push('Nenhum limite de orçamento definido. Sem limite, não há como medir disciplina contra meta.')
  }

  return p
}

/** Mês de referência do diagnóstico, por extenso — o último mês fechado com lançamento. */
export function mesReferenciaTexto(ind: Indicadores): string | null {
  const ultimo = [...ind.serieFechada].reverse().find(r => r.receita > 0 || r.despesa > 0)
  return ultimo ? rotuloLongo(ultimo.mes) : null
}
