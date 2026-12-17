// Nota de saúde financeira, 0 a 100.
//
// Cinco pilares. Os pesos e a justificativa estão em
// claude/saude-financeira-proposta.md, seção 2 — resumo:
//
//   Equilíbrio 25 + Poupança 25  são metade da nota porque são os dois únicos
//   que, sustentados, resolvem os outros três sozinhos. Família que gasta menos
//   do que ganha e guarda a diferença constrói reserva e sai da dívida por
//   consequência; o inverso não é verdade.
//   Endividamento 20 — destrói mais rápido, mas é consequência, e hoje é o
//   indicador de dado mais fraco. Peso alto demais num número aproximado
//   contamina a nota inteira.
//   Reserva 15 — o mais dependente de dado que pode não estar cadastrado.
//   Comportamento 15 — o sinal mais precoce e o mais ruidoso.
//
// AS CINCO REGRAS (todas implementadas aqui, nenhuma na tela):
//
// 1. Denominador móvel. Pilar sem dado sai do numerador E do denominador. A
//    nota é renormalizada sobre o que sobrou e vem com `cobertura`.
// 2. Cobertura abaixo de 60% não recebe classificação — devolve 'parcial'.
// 3. Nenhum limite em reais em lugar nenhum. Tudo é percentual da renda da
//    própria família ou meses da própria despesa essencial. É isso que impede
//    renda menor de ser penalizada: não há um patamar absoluto a atingir.
// 4. Mediana de meses fechados, nunca o mês corrente (garantido em
//    indicadores.ts). Com menos de 3 meses fechados com lançamento, o teto é
//    'Atenção' por melhor que esteja o número.
// 5. A nota é reprodutível: `retrato()` devolve o JSON que foi para
//    diagnosticos.indicadores, para que nota de agosto não mude porque a regra
//    mudou em dezembro.

import type { Indicadores } from './indicadores'

export const VERSAO_METODOLOGIA = 1

export type Classificacao = 'excelente' | 'boa' | 'atencao' | 'critica' | 'parcial'

export const CLASSIFICACAO_CONFIG: Record<Classificacao, { label: string; cor: string; fundo: string }> = {
  excelente: { label: 'Excelente', cor: '#0F6E56', fundo: '#ECFDF5' },
  boa:       { label: 'Boa',       cor: '#145A45', fundo: '#F0FDF4' },
  atencao:   { label: 'Atenção',   cor: '#B45309', fundo: '#FFFBEB' },
  critica:   { label: 'Crítica',   cor: '#9F1239', fundo: '#FFF1F2' },
  parcial:   { label: 'Parcial',   cor: '#6B7280', fundo: '#F7F8FA' },
}

export interface SubIndicador {
  chave: string
  rotulo: string
  pontos: number
  maximo: number
  temDados: boolean
  detalhe?: string
}

export interface Pilar {
  chave: 'equilibrio' | 'poupanca' | 'endividamento' | 'reserva' | 'comportamento'
  rotulo: string
  peso: number
  temDados: boolean
  motivo: string | null        // por que saiu do cálculo, quando saiu
  pontos: number               // 0..peso, já na escala do peso
  itens: SubIndicador[]
}

export interface Score {
  nota: number | null
  classificacao: Classificacao
  cobertura: number            // fração do peso total com dado
  parcial: boolean
  limitadoPorHistorico: boolean
  mesesAvaliados: number
  pilares: Pilar[]
  versao: number
}

// --- escalas ---------------------------------------------------------------

/** Quanto menor, melhor. `melhor` pontua cheio, `pior` zera. */
function decrescente(valor: number, melhor: number, pior: number, maximo: number): number {
  if (valor <= melhor) return maximo
  if (valor >= pior) return 0
  return maximo * (1 - (valor - melhor) / (pior - melhor))
}

/** Quanto maior, melhor. `piso` zera, `teto` pontua cheio. */
function crescente(valor: number, piso: number, teto: number, maximo: number): number {
  if (valor <= piso) return 0
  if (valor >= teto) return maximo
  return maximo * ((valor - piso) / (teto - piso))
}

function arredondar(v: number, casas = 1): number {
  const f = 10 ** casas
  return Math.round(v * f) / f
}

// --- pilares ---------------------------------------------------------------

function pilarEquilibrio(ind: Indicadores): Pilar {
  const e = ind.equilibrio
  const itens: SubIndicador[] = []

  if (e.temDados && e.comprometimento !== null) {
    // 65% da renda em despesa pontua cheio; acima de 105% (gasta mais do que
    // ganha, de forma sustentada) zera.
    itens.push({
      chave: 'comprometimento', rotulo: 'Renda comprometida', maximo: 15, temDados: true,
      pontos: decrescente(e.comprometimento, 0.65, 1.05, 15),
      detalhe: `${Math.round(e.comprometimento * 100)}% da renda em despesas`,
    })
  }

  if (e.temDados && e.mesesAvaliados > 0) {
    const prop = e.mesesNegativos / e.mesesAvaliados
    itens.push({
      chave: 'meses_negativos', rotulo: 'Meses no vermelho', maximo: 10, temDados: true,
      pontos: decrescente(prop, 0, 0.5, 10),
      detalhe: `${e.mesesNegativos} de ${e.mesesAvaliados} meses com saldo negativo`,
    })
  }

  return montar('equilibrio', 'Equilíbrio', 25, itens,
    e.temDados ? null : 'Sem meses fechados com lançamento')
}

function pilarPoupanca(ind: Indicadores): Pilar {
  const p = ind.poupanca
  const itens: SubIndicador[] = []

  if (p.temDados && p.taxa !== null) {
    // Mede o que virou patrimônio, não o que sobrou na conta. Sobra que não vira
    // aporte não pontua aqui — é o ponto central do diagnóstico.
    itens.push({
      chave: 'taxa_poupanca', rotulo: 'Taxa de poupança efetiva', maximo: 15, temDados: true,
      pontos: crescente(p.taxa, 0, 0.20, 15),
      detalhe: `${Math.round(p.taxa * 100)}% da renda guardada`,
    })
  }

  if (p.temDados && p.mesesAvaliados > 0) {
    itens.push({
      chave: 'recorrencia', rotulo: 'Recorrência dos aportes', maximo: 10, temDados: true,
      pontos: crescente(p.mesesComAporte / p.mesesAvaliados, 0, 1, 10),
      detalhe: `Guardou em ${p.mesesComAporte} de ${p.mesesAvaliados} meses`,
    })
  }

  return montar('poupanca', 'Poupança', 25, itens,
    p.temDados ? null : 'Sem meses fechados com lançamento')
}

function pilarEndividamento(ind: Indicadores): Pilar {
  const d = ind.endividamento
  const itens: SubIndicador[] = []

  if (d.temDados && d.comprometimento !== null) {
    // Até 10% da renda em parcelas e dívidas pontua cheio; 40% zera.
    itens.push({
      chave: 'comprometimento_divida', rotulo: 'Renda em dívidas', maximo: 15, temDados: true,
      pontos: decrescente(d.comprometimento, 0.10, 0.40, 15),
      detalhe: `${Math.round(d.comprometimento * 100)}% da renda em parcelas e dívidas`,
    })

    const receita = ind.equilibrio.receita
    const crescimentoRelativo = receita > 0 ? Math.max(0, d.tendencia) / receita : 0
    itens.push({
      chave: 'tendencia_divida', rotulo: 'Tendência do compromisso', maximo: 5, temDados: true,
      pontos: decrescente(crescimentoRelativo, 0, 0.02, 5),
      detalhe: d.tendencia > 0 ? 'Compromisso mensal subindo' : 'Compromisso estável ou caindo',
    })
  }

  return montar('endividamento', 'Endividamento', 20, itens,
    d.semRegistro
      ? 'Nenhuma dívida, parcela ou financiamento registrado — não dá para afirmar que não existe'
      : d.temDados ? null : 'Sem receita registrada para comparar')
}

function pilarReserva(ind: Indicadores): Pilar {
  const r = ind.reserva
  const itens: SubIndicador[] = []

  if (r.temDados && r.mesesCobertos !== null) {
    itens.push({
      chave: 'meses_cobertos', rotulo: 'Meses de despesa essencial cobertos', maximo: 15, temDados: true,
      pontos: crescente(r.mesesCobertos, 0, r.metaMeses, 15),
      detalhe: `${arredondar(r.mesesCobertos)} de ${r.metaMeses} meses`,
    })
  }

  return montar('reserva', 'Reserva de emergência', 15, itens,
    r.temDados ? null : 'Nenhuma posição marcada como reserva de emergência')
}

function pilarComportamento(ind: Indicadores): Pilar {
  const c = ind.comportamento
  const itens: SubIndicador[] = []

  if (c.temDados && c.oscilacao !== null) {
    itens.push({
      chave: 'oscilacao', rotulo: 'Previsibilidade da despesa', maximo: 5, temDados: true,
      pontos: decrescente(c.oscilacao, 0.15, 0.60, 5),
      detalhe: `Variação de ${Math.round(c.oscilacao * 100)}% entre os meses`,
    })
  }

  if (c.temDados) {
    itens.push({
      chave: 'categorias_em_alta', rotulo: 'Categorias em alta', maximo: 4, temDados: true,
      pontos: decrescente(c.categoriasEmAlta.length, 0, 3, 4),
      detalhe: c.categoriasEmAlta.length === 0
        ? 'Nenhuma categoria acima da própria média'
        : `${c.categoriasEmAlta.length} categoria(s) acima da própria média`,
    })

    itens.push({
      chave: 'tendencia', rotulo: 'Despesa × receita', maximo: 3, temDados: true,
      pontos: c.despesaCresceMaisQueReceita ? 0 : 3,
      detalhe: c.despesaCresceMaisQueReceita
        ? 'Despesas crescendo mais rápido que as receitas'
        : 'Receitas acompanhando ou superando as despesas',
    })
  }

  // Orçamento só pontua para quem usa orçamento. Quem não usa não é penalizado:
  // o item sai e os 15 pontos se redistribuem entre os demais.
  if (c.temDados && c.temOrcamento) {
    itens.push({
      chave: 'orcamento', rotulo: 'Limites de orçamento', maximo: 3, temDados: true,
      pontos: decrescente(c.estourosOrcamento.length, 0, 3, 3),
      detalhe: c.estourosOrcamento.length === 0
        ? 'Nenhum limite estourado'
        : `${c.estourosOrcamento.length} limite(s) estourado(s) neste mês`,
    })
  }

  // Dízimo entra como comportamento positivo, não como despesa a cortar — para
  // o público do produto é compromisso assumido.
  if (ind.dizimo.aplicavel && ind.dizimo.mesesAvaliados > 0) {
    itens.push({
      chave: 'dizimo', rotulo: 'Dízimo em dia', maximo: 3, temDados: true,
      pontos: crescente(ind.dizimo.mesesEmDia / ind.dizimo.mesesAvaliados, 0, 1, 3),
      detalhe: `Em dia em ${ind.dizimo.mesesEmDia} de ${ind.dizimo.mesesAvaliados} meses`,
    })
  }

  return montar('comportamento', 'Comportamento', 15, itens,
    c.temDados ? null : 'Sem histórico suficiente')
}

/**
 * Soma os sub-indicadores e reescala para o peso do pilar.
 * Sub-indicador ausente não zera o pilar: o pilar é pontuado sobre o máximo do
 * que de fato foi medido (mesma regra do denominador móvel, um nível abaixo).
 */
function montar(
  chave: Pilar['chave'], rotulo: string, peso: number,
  itens: SubIndicador[], motivo: string | null,
): Pilar {
  const disponiveis = itens.filter(i => i.temDados)
  const maximoMedido = disponiveis.reduce((s, i) => s + i.maximo, 0)

  if (disponiveis.length === 0 || maximoMedido === 0) {
    return { chave, rotulo, peso, temDados: false, motivo: motivo ?? 'Sem dados', pontos: 0, itens }
  }

  const obtidos = disponiveis.reduce((s, i) => s + i.pontos, 0)
  return {
    chave, rotulo, peso, temDados: true, motivo: null,
    pontos: arredondar((obtidos / maximoMedido) * peso, 2),
    itens,
  }
}

// --- nota ------------------------------------------------------------------

export function calcularScore(ind: Indicadores): Score {
  const pilares = [
    pilarEquilibrio(ind),
    pilarPoupanca(ind),
    pilarEndividamento(ind),
    pilarReserva(ind),
    pilarComportamento(ind),
  ]

  const comDados  = pilares.filter(p => p.temDados)
  const pesoTotal = pilares.reduce((s, p) => s + p.peso, 0)
  const pesoVivo  = comDados.reduce((s, p) => s + p.peso, 0)
  const cobertura = pesoTotal > 0 ? pesoVivo / pesoTotal : 0

  const mesesAvaliados = ind.equilibrio.mesesAvaliados

  if (pesoVivo === 0) {
    return {
      nota: null, classificacao: 'parcial', cobertura: 0, parcial: true,
      limitadoPorHistorico: true, mesesAvaliados, pilares, versao: VERSAO_METODOLOGIA,
    }
  }

  const nota = arredondar((comDados.reduce((s, p) => s + p.pontos, 0) / pesoVivo) * 100)
  const limitadoPorHistorico = mesesAvaliados < 3

  // Regra 2: sem cobertura não há rótulo. A nota continua visível — ela é
  // verdadeira sobre o que foi medido —, mas sem classificação, porque
  // classificar 40% da vida financeira de alguém é opinião, não medida.
  if (cobertura < 0.6) {
    return {
      nota, classificacao: 'parcial', cobertura, parcial: true,
      limitadoPorHistorico, mesesAvaliados, pilares, versao: VERSAO_METODOLOGIA,
    }
  }

  let classificacao: Classificacao =
    nota >= 85 ? 'excelente' :
    nota >= 70 ? 'boa' :
    nota >= 50 ? 'atencao' : 'critica'

  // Regra 4: um mês bom não promove ninguém.
  if (limitadoPorHistorico && (classificacao === 'excelente' || classificacao === 'boa')) {
    classificacao = 'atencao'
  }

  return {
    nota, classificacao, cobertura,
    parcial: limitadoPorHistorico,
    limitadoPorHistorico, mesesAvaliados, pilares, versao: VERSAO_METODOLOGIA,
  }
}

/**
 * O que vai para `diagnosticos.indicadores`. Guarda número, não texto: o rótulo
 * pode mudar de redação sem invalidar o histórico, o número não pode mudar.
 */
export function retrato(ind: Indicadores, score: Score) {
  return {
    versao: VERSAO_METODOLOGIA,
    gerado_em: new Date().toISOString(),
    janela: { inicio: ind.janela.inicio, fim: ind.janela.fim, meses_fechados: ind.mesesFechados.length },
    nota: score.nota,
    classificacao: score.classificacao,
    cobertura: score.cobertura,
    pilares: score.pilares.map(p => ({
      chave: p.chave, peso: p.peso, pontos: p.pontos, tem_dados: p.temDados, motivo: p.motivo,
      itens: p.itens.map(i => ({ chave: i.chave, pontos: i.pontos, maximo: i.maximo, tem_dados: i.temDados })),
    })),
    equilibrio: ind.equilibrio,
    poupanca: ind.poupanca,
    endividamento: ind.endividamento,
    reserva: ind.reserva,
    dizimo: ind.dizimo,
    serie: ind.serie.map(r => ({
      mes: r.mes, receita: r.receita, despesa: r.despesa, saldo: r.saldo,
      essencial: r.essencial, divida: r.divida, aportes: r.aportes,
    })),
  }
}
