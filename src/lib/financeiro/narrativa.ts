// Números viram frases em português claro (seção 6 do documento).
//
// Toda frase daqui é montada a partir de um número que veio da query. Não há
// texto genérico de preenchimento: se o indicador não tem dado, a frase não
// existe — some da tela em vez de virar "dados insuficientes para análise".
//
// Linguagem: terceira pessoa ("a família"), porque o consumidor hoje é o
// consultor. Quando a tela da família entrar, muda o sujeito aqui, num lugar só.

import type { Indicadores } from './indicadores'
import type { Score } from './score'
import { CLASSIFICACAO_CONFIG } from './score'
import type { PlanoGerado } from './recomendacoes'

function reais(v: number): string {
  return `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function pct(v: number): string {
  return `${Math.round(v * 100)}%`
}

export interface BlocoNarrativo {
  titulo: string
  frases: string[]
}

/** Parágrafo de abertura do diagnóstico. */
export function abertura(ind: Indicadores, score: Score): string {
  const eq = ind.equilibrio

  if (!eq.temDados) {
    return 'Ainda não há mês fechado com lançamento suficiente para um diagnóstico. Assim que a família registrar um mês completo, os indicadores passam a ser calculados.'
  }

  const partes: string[] = []

  if (score.nota !== null && score.limitadoPorHistorico) {
    // Nota alta com histórico curto não vira elogio: a frase diz o número e diz
    // por que ele ainda não sustenta classificação.
    partes.push(`A nota calculada é ${score.nota} de 100, mas com apenas ${eq.mesesAvaliados} ${eq.mesesAvaliados === 1 ? 'mês fechado' : 'meses fechados'} ela ainda não sustenta uma classificação — são necessários três meses para que a leitura deixe de ser provisória.`)
  } else if (score.nota !== null && score.classificacao !== 'parcial') {
    partes.push(`A saúde financeira da família está em ${score.nota} de 100, o que classifica a situação como ${CLASSIFICACAO_CONFIG[score.classificacao].label.toLowerCase()}.`)
  } else if (score.nota !== null) {
    partes.push(`A nota calculada é ${score.nota} de 100, mas o diagnóstico é parcial: ${pct(score.cobertura)} dos indicadores têm dado suficiente.`)
  }

  if (eq.comprometimento !== null) {
    partes.push(`Hoje ${pct(eq.comprometimento)} da renda está comprometida com despesas, considerando a mediana de ${eq.mesesAvaliados} ${eq.mesesAvaliados === 1 ? 'mês fechado' : 'meses fechados'}.`)
  }

  const po = ind.poupanca
  if (po.temDados && po.capacidade > 0 && po.guardado < po.capacidade * 0.3) {
    partes.push(`A folga mensal é de ${reais(po.capacidade)}, mas apenas ${reais(po.guardado)} viraram patrimônio — a capacidade de poupar existe e ainda não virou hábito.`)
  } else if (po.temDados && po.taxa !== null && po.taxa > 0) {
    partes.push(`A família guarda ${pct(po.taxa)} da renda por mês, com aporte em ${po.mesesComAporte} de ${po.mesesAvaliados} meses.`)
  }

  return partes.join(' ')
}

/** Relatório 2 — diagnóstico em blocos. */
export function diagnostico(ind: Indicadores, score: Score, plano: PlanoGerado): BlocoNarrativo[] {
  const blocos: BlocoNarrativo[] = []
  const eq = ind.equilibrio
  const po = ind.poupanca
  const de = ind.despesas

  // O que está indo bem
  if (plano.conquistas.length > 0) {
    blocos.push({
      titulo: 'O que a família está fazendo bem',
      frases: plano.conquistas.map(c => `${c.texto}. ${c.detalhe}`),
    })
  }

  // Onde está errando
  const erros = plano.recomendacoes.filter(r => r.prioridade <= 2).slice(0, 4)
  if (erros.length > 0) {
    blocos.push({
      titulo: 'Onde está o problema',
      frases: erros.map(r => `${r.problema}. ${r.evidenciaTexto}`),
    })
  }

  // Riscos
  const riscos: string[] = []
  if (eq.temDados && eq.comprometimento !== null && eq.comprometimento > 0.90) {
    riscos.push('Com mais de 90% da renda comprometida, qualquer imprevisto vira dívida: não há folga no orçamento para absorver.')
  }
  if (!ind.reserva.temDados) {
    riscos.push('Não há reserva de emergência registrada. Sem reserva, um mês de receita menor é resolvido com crédito.')
  } else if (ind.reserva.mesesCobertos !== null && ind.reserva.mesesCobertos < 3) {
    riscos.push(`A reserva cobre ${ind.reserva.mesesCobertos.toFixed(1)} mês(es) de despesa essencial — abaixo dos três meses que dão margem para uma troca de emprego ou um problema de saúde.`)
  }
  if (ind.comportamento.despesaCresceMaisQueReceita) {
    riscos.push('A despesa cresce mais rápido que a receita. Mesmo com saldo positivo hoje, o cruzamento é questão de tempo se o ritmo continuar.')
  }
  if (ind.endividamento.temDados && ind.endividamento.comprometimento !== null && ind.endividamento.comprometimento > 0.30) {
    riscos.push(`${pct(ind.endividamento.comprometimento)} da renda já está presa a parcelas, o que reduz a capacidade de reagir a qualquer mudança de cenário.`)
  }
  if (riscos.length > 0) blocos.push({ titulo: 'Principais riscos', frases: riscos })

  // Despesas que merecem atenção
  if (de.temDados) {
    const atencao: string[] = []
    const top = de.categorias.slice(0, 3)
    if (top.length > 0) {
      atencao.push(`As três maiores categorias do mês são ${top.map(c => `${c.categoria} (${pct(c.pctDespesa)})`).join(', ')}.`)
    }
    for (const alta of ind.comportamento.categoriasEmAlta.slice(0, 3)) {
      atencao.push(`${alta.categoria} subiu ${pct(alta.variacao)} sobre a mediana dos três meses anteriores, ${reais(alta.impacto)} a mais por mês.`)
    }
    if (de.pctNaoEssencial !== null && de.pctNaoEssencial > 0.35) {
      atencao.push(`${pct(de.pctNaoEssencial)} da despesa está em categorias não essenciais — é a parte do orçamento com corte possível sem perda de qualidade de vida relevante.`)
    }
    if (atencao.length > 0) blocos.push({ titulo: 'Despesas que merecem atenção', frases: atencao })
  }

  // Comportamentos a mudar
  const mudar: string[] = []
  if (po.temDados && po.capacidade > 0 && po.mesesComAporte < po.mesesAvaliados) {
    mudar.push('Guardar no começo do mês, não no fim: hoje o aporte depende do que sobra, e o que sobra depende do que não foi gasto.')
  }
  if (ind.comportamento.oscilacao !== null && ind.comportamento.oscilacao > 0.35) {
    mudar.push(`A despesa oscila ${pct(ind.comportamento.oscilacao)} entre os meses, o que torna qualquer planejamento frágil. Identificar o que causa os picos é o primeiro passo.`)
  }
  if (ind.comprometimentoFixas !== null && ind.comprometimentoFixas > 0.5) {
    mudar.push(`${pct(ind.comprometimentoFixas)} da renda já sai em despesa fixa, o que deixa pouca margem de manobra num mês ruim.`)
  }
  if (mudar.length > 0) blocos.push({ titulo: 'Comportamentos que precisam mudar', frases: mudar })

  // Oportunidades de economia
  const oportunidades = plano.recomendacoes
    .filter(r => r.impactoMensal !== null && r.impactoMensal > 0)
    .slice(0, 4)
    .map(r => `${r.meta} — impacto estimado de ${reais(r.impactoMensal as number)} por mês.`)
  if (oportunidades.length > 0) {
    blocos.push({ titulo: 'Oportunidades de economia', frases: oportunidades })
  }

  return blocos
}

/** Resumo executivo: a frase única de destaque positivo e a de atenção. */
export function destaques(ind: Indicadores, plano: PlanoGerado): { positivo: string | null; atencao: string | null } {
  return {
    positivo: plano.conquistas[0]?.texto ?? null,
    atencao: plano.recomendacoes[0]?.problema ?? null,
  }
}

/** Leitura da evolução (Relatório 4) em uma frase por tendência relevante. */
export function evolucao(ind: Indicadores): string[] {
  const f: string[] = []
  const eq = ind.equilibrio
  if (!eq.temDados || eq.mesesAvaliados < 2) return f

  if (eq.tendenciaReceita > 0) f.push(`A receita vem crescendo cerca de ${reais(eq.tendenciaReceita)} por mês.`)
  else if (eq.tendenciaReceita < 0) f.push(`A receita vem caindo cerca de ${reais(Math.abs(eq.tendenciaReceita))} por mês.`)

  if (eq.tendenciaDespesa > 0) f.push(`A despesa vem crescendo cerca de ${reais(eq.tendenciaDespesa)} por mês.`)
  else if (eq.tendenciaDespesa < 0) f.push(`A despesa vem caindo cerca de ${reais(Math.abs(eq.tendenciaDespesa))} por mês.`)

  const po = ind.poupanca
  if (po.temDados && po.mesesAvaliados >= 3) {
    f.push(po.mesesComAporte === 0
      ? 'Nenhum aporte foi registrado no período.'
      : `Houve aporte em ${po.mesesComAporte} dos ${po.mesesAvaliados} meses, somando ${reais(po.totalGuardadoJanela)}.`)
  }

  if (ind.comportamento.mesesSeguidosPositivos >= 2) {
    f.push(`São ${ind.comportamento.mesesSeguidosPositivos} meses seguidos com saldo positivo.`)
  }

  return f
}
