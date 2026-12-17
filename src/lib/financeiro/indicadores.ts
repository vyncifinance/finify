// Os seis blocos de indicadores do documento de especificação (seção 3).
//
// Função pura: entra o que veio do Supabase, sai o retrato. Sem fetch aqui
// dentro — é o que permite testar a regra sem banco e sem app no ar, e é o que
// permite a mesma conta alimentar a ficha do cliente, o relatório imprimível e
// (quando chegar a hora) a tela da própria família.
//
// REGRA QUE ATRAVESSA O ARQUIVO INTEIRO: indicador sem dado devolve
// `temDados: false`, nunca zero. Zero é uma afirmação sobre a família
// ("não poupa nada"), e não se afirma o que não se sabe. Quem decide o que
// fazer com a ausência é score.ts, tirando o pilar do denominador.

import {
  normalizar, resumirPorMes,
  type LancamentoCru, type ContaCrua, type Lancamento, type ResumoMes,
} from './normalizar'
import { janela, mesesFechados, mediana, media, tendencia, variacao, type Janela } from './periodo'
import { grupoDe, aceitaCorte, type GrupoCategoria } from './categorias'

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

export interface DespesaFixaCrua {
  id?: string
  nome: string
  valor: number | string
  categoria: string
  dia_vencimento?: number | null
  ativo?: boolean | null
  empresa_id?: string | null
}

export interface OrcamentoCru {
  categoria: string
  valor_limite: number | string
  mes?: number
  ano?: number
}

export interface PosicaoCrua {
  id?: string
  nome?: string
  tipo?: string
  valor_investido: number | string
  valor_atual?: number | string | null
  eh_reserva?: boolean | null
}

export interface BemCru {
  valor: number | string
  eh_divida?: boolean | null
  tipo?: string
}

export interface EntradaMotor {
  lancamentos: LancamentoCru[]
  contas: ContaCrua[]
  despesasFixas?: DespesaFixaCrua[]
  orcamentos?: OrcamentoCru[]
  posicoes?: PosicaoCrua[]
  bens?: BemCru[]
  dizimista?: boolean
  mesesJanela?: number          // padrão 12
  referencia?: Date
}

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------

export interface ItemCategoria {
  categoria: string
  grupo: GrupoCategoria
  valor: number                 // mês de referência (último fechado)
  pctDespesa: number            // fração do total de despesa do mês
  pctRenda: number              // fração da renda do mês
  medianaAnterior: number       // mediana dos 3 meses fechados anteriores
  variacao: number | null       // fração; null quando não havia base
  aceitaCorte: boolean
}

export interface BlocoEquilibrio {
  temDados: boolean
  receita: number               // mediana dos meses fechados
  despesa: number               // saída total, para bater com as outras telas
  despesaCorrente: number       // saída menos aportes — é a base do comprometimento
  saldo: number
  comprometimento: number | null // fração da renda em despesa
  disponivel: number | null
  mesesNegativos: number
  mesesAvaliados: number
  tendenciaReceita: number      // R$/mês
  tendenciaDespesa: number
}

export interface BlocoDespesas {
  temDados: boolean
  total: number
  mesReferencia: string | null
  categorias: ItemCategoria[]   // ordenadas por valor, maior primeiro
  pctEssencial: number | null
  pctNaoEssencial: number | null
}

export interface BlocoPoupanca {
  temDados: boolean
  sobra: number                 // mediana do saldo em caixa, depois dos aportes
  capacidade: number            // sobra + aportes: o que a família de fato podia guardar
  guardado: number              // mediana do que virou patrimônio
  taxa: number | null           // guardado / receita
  taxaSobra: number | null      // sobra / receita
  mesesComSobra: number
  mesesComAporte: number
  mesesAvaliados: number
  totalGuardadoJanela: number
}

export interface BlocoEndividamento {
  temDados: boolean
  semRegistro: boolean          // nenhuma evidência: nem parcela, nem dívida, nem categoria
  mensal: number                // mediana do compromisso mensal
  comprometimento: number | null
  estoque: number               // saldo devedor vindo de bens.eh_divida
  parcelasAbertas: number
  tendencia: number
}

export interface BlocoReserva {
  temDados: boolean
  valor: number
  despesaEssencial: number      // mediana mensal
  mesesCobertos: number | null
  metaMeses: number
  pctMeta: number | null
}

export interface CategoriaEmAlta {
  categoria: string
  valor: number
  medianaAnterior: number
  variacao: number
  impacto: number               // R$/mês acima da própria média
}

export interface BlocoComportamento {
  temDados: boolean
  temOrcamento: boolean         // a família usa limites por categoria
  categoriasEmAlta: CategoriaEmAlta[]
  estourosOrcamento: { categoria: string; limite: number; gasto: number }[]
  oscilacao: number | null      // coeficiente de variação da despesa
  mesesSeguidosPositivos: number
  despesaCresceMaisQueReceita: boolean
}

export interface BlocoDizimo {
  aplicavel: boolean
  base: number
  alvo: number
  pago: number
  emDia: boolean
  mesesEmDia: number
  mesesAvaliados: number
}

export interface Indicadores {
  janela: Janela
  mesesFechados: string[]
  mesesComLancamento: number
  serie: ResumoMes[]            // janela inteira, mês corrente incluído
  serieFechada: ResumoMes[]
  mesCorrente: ResumoMes | null
  equilibrio: BlocoEquilibrio
  despesas: BlocoDespesas
  poupanca: BlocoPoupanca
  endividamento: BlocoEndividamento
  reserva: BlocoReserva
  comportamento: BlocoComportamento
  dizimo: BlocoDizimo
  comprometimentoFixas: number | null
}

// ---------------------------------------------------------------------------

const META_MESES_RESERVA = 6

function num(v: number | string | null | undefined): number {
  return Number(v) || 0
}

export function calcularIndicadores(entrada: EntradaMotor): Indicadores {
  const referencia = entrada.referencia ?? new Date()
  const j = janela(entrada.mesesJanela ?? 12, referencia)
  const fechados = mesesFechados(j, referencia)

  const lanc = normalizar(entrada.lancamentos, entrada.contas)
  const serie = resumirPorMes(lanc, j.meses)
  const serieFechada = serie.filter(r => fechados.includes(r.mes))
  const mesCorrenteChave = j.meses[j.meses.length - 1]
  const mesCorrente = serie.find(r => r.mes === mesCorrenteChave) ?? null

  // Meses que de fato têm lançamento. É o que distingue "família sem dado" de
  // "família com saldo zero" — e o que segura a classificação em parcial.
  const comLancamento = serie.filter(r => r.receita > 0 || r.despesa > 0)
  const fechadosComDado = serieFechada.filter(r => r.receita > 0 || r.despesa > 0)

  const equilibrio    = montarEquilibrio(fechadosComDado)
  const despesas      = montarDespesas(lanc, serieFechada, fechadosComDado)
  const poupanca      = montarPoupanca(fechadosComDado)
  const endividamento = montarEndividamento(lanc, fechadosComDado, entrada.bens ?? [])
  const reserva       = montarReserva(entrada.posicoes ?? [], fechadosComDado)
  const comportamento = montarComportamento(lanc, serieFechada, fechadosComDado, serie,
                                            entrada.orcamentos ?? [], mesCorrente)
  const dizimo        = montarDizimo(fechadosComDado, entrada.dizimista !== false)

  const fixasMensais = (entrada.despesasFixas ?? [])
    .filter(d => d.ativo !== false && !d.empresa_id)
    .reduce((s, d) => s + num(d.valor), 0)

  return {
    janela: j,
    mesesFechados: fechados,
    mesesComLancamento: comLancamento.length,
    serie,
    serieFechada,
    mesCorrente,
    equilibrio, despesas, poupanca, endividamento, reserva, comportamento, dizimo,
    comprometimentoFixas: equilibrio.receita > 0 ? fixasMensais / equilibrio.receita : null,
  }
}

// --- A. Equilíbrio ---------------------------------------------------------

function montarEquilibrio(fechados: ResumoMes[]): BlocoEquilibrio {
  if (fechados.length === 0) {
    return {
      temDados: false, receita: 0, despesa: 0, despesaCorrente: 0, saldo: 0,
      comprometimento: null, disponivel: null,
      mesesNegativos: 0, mesesAvaliados: 0, tendenciaReceita: 0, tendenciaDespesa: 0,
    }
  }

  // Mediana, não média: um 13º salário ou uma despesa de mudança não pode
  // redefinir o padrão da família.
  const receita = mediana(fechados.map(r => r.receita))
  const despesa = mediana(fechados.map(r => r.despesa))
  const corrente = mediana(fechados.map(r => r.despesaCorrente))

  return {
    temDados: true,
    receita, despesa,
    despesaCorrente: corrente,
    saldo: receita - despesa,
    // Comprometimento exclui aporte: dinheiro guardado não é dinheiro gasto.
    comprometimento: receita > 0 ? corrente / receita : null,
    disponivel:      receita > 0 ? Math.max(0, 1 - corrente / receita) : null,
    mesesNegativos: fechados.filter(r => r.saldo < 0).length,
    mesesAvaliados: fechados.length,
    tendenciaReceita: tendencia(fechados.map(r => r.receita)),
    tendenciaDespesa: tendencia(fechados.map(r => r.despesa)),
  }
}

// --- B. Distribuição das despesas -----------------------------------------

function montarDespesas(lanc: Lancamento[], serieFechada: ResumoMes[], fechadosComDado: ResumoMes[]): BlocoDespesas {
  const ultimo = [...fechadosComDado].reverse()[0]
  if (!ultimo || ultimo.despesa === 0) {
    return { temDados: false, total: 0, mesReferencia: null, categorias: [], pctEssencial: null, pctNaoEssencial: null }
  }

  // Base de comparação: os 3 meses fechados imediatamente anteriores ao de
  // referência. Mês de referência fora da base, senão ele se compara consigo.
  const idx = serieFechada.findIndex(r => r.mes === ultimo.mes)
  const anteriores = serieFechada.slice(Math.max(0, idx - 3), idx)

  const categorias: ItemCategoria[] = Object.entries(ultimo.porCategoria)
    .map(([categoria, valor]) => {
      const base = mediana(anteriores.map(r => r.porCategoria[categoria] || 0))
      return {
        categoria,
        grupo: grupoDe(categoria),
        valor,
        pctDespesa: ultimo.despesa > 0 ? valor / ultimo.despesa : 0,
        pctRenda:   ultimo.receita > 0 ? valor / ultimo.receita : 0,
        medianaAnterior: base,
        variacao: anteriores.length > 0 ? variacao(base, valor) : null,
        aceitaCorte: aceitaCorte(categoria),
      }
    })
    .sort((a, b) => b.valor - a.valor)

  return {
    temDados: true,
    total: ultimo.despesa,
    mesReferencia: ultimo.mes,
    categorias,
    pctEssencial:    ultimo.despesa > 0 ? ultimo.essencial / ultimo.despesa : null,
    pctNaoEssencial: ultimo.despesa > 0 ? ultimo.naoEssencial / ultimo.despesa : null,
  }
}

// --- C. Capacidade de poupança --------------------------------------------

function montarPoupanca(fechados: ResumoMes[]): BlocoPoupanca {
  if (fechados.length === 0) {
    return {
      temDados: false, sobra: 0, capacidade: 0, guardado: 0, taxa: null, taxaSobra: null,
      mesesComSobra: 0, mesesComAporte: 0, mesesAvaliados: 0, totalGuardadoJanela: 0,
    }
  }

  const receita  = mediana(fechados.map(r => r.receita))
  const sobra    = mediana(fechados.map(r => r.saldo))
  const guardado = mediana(fechados.map(r => r.aportes))

  return {
    temDados: true,
    sobra, guardado,
    capacidade: mediana(fechados.map(r => r.saldo + r.aportes)),
    // A distinção que o produto tem e o mercado não: sobrar não é guardar.
    taxa:      receita > 0 ? guardado / receita : null,
    taxaSobra: receita > 0 ? sobra / receita    : null,
    mesesComSobra:  fechados.filter(r => r.saldo > 0).length,
    mesesComAporte: fechados.filter(r => r.aportes > 0).length,
    mesesAvaliados: fechados.length,
    totalGuardadoJanela: fechados.reduce((s, r) => s + r.aportes, 0),
  }
}

// --- D. Endividamento ------------------------------------------------------

function montarEndividamento(lanc: Lancamento[], fechados: ResumoMes[], bens: BemCru[]): BlocoEndividamento {
  const estoque = bens.filter(b => b.eh_divida).reduce((s, b) => s + num(b.valor), 0)

  // Parcela "aberta" = série de parcelamento cuja última parcela vista ainda não
  // é a final. Só pega parcelamento feito dentro do app; financiamento de banco
  // cadastrado como despesa fixa não aparece aqui, e é por isso que existe a
  // categoria 'Empréstimos e financiamentos'.
  const parcelasAbertas = lanc.filter(l => l.parcela && l.parcela.atual < l.parcela.total).length

  const mensal = fechados.length > 0 ? mediana(fechados.map(r => r.divida)) : 0
  const receita = fechados.length > 0 ? mediana(fechados.map(r => r.receita)) : 0

  const semRegistro = mensal === 0 && estoque === 0 && parcelasAbertas === 0

  return {
    // Sem nenhum sinal de dívida o pilar não pontua: a ausência pode significar
    // "não deve nada" ou "não cadastrou", e nota alta pela segunda hipótese
    // premiaria quem não registra. Score.ts tira do denominador e a tela pede o
    // dado ao consultor.
    temDados: fechados.length > 0 && receita > 0 && !semRegistro,
    semRegistro,
    mensal,
    comprometimento: receita > 0 ? mensal / receita : null,
    estoque,
    parcelasAbertas,
    tendencia: fechados.length > 1 ? tendencia(fechados.map(r => r.divida)) : 0,
  }
}

// --- E. Reserva de emergência ---------------------------------------------

function montarReserva(posicoes: PosicaoCrua[], fechados: ResumoMes[]): BlocoReserva {
  const marcadas = posicoes.filter(p => p.eh_reserva)
  const despesaEssencial = fechados.length > 0 ? mediana(fechados.map(r => r.essencial)) : 0

  // Nada marcado como reserva: não se soma renda fixa e se chama de reserva.
  // A especificação é explícita — não presumir que a família tem reserva.
  if (marcadas.length === 0) {
    return {
      temDados: false, valor: 0, despesaEssencial,
      mesesCobertos: null, metaMeses: META_MESES_RESERVA, pctMeta: null,
    }
  }

  const valor = marcadas.reduce((s, p) => s + (p.valor_atual != null ? num(p.valor_atual) : num(p.valor_investido)), 0)
  const mesesCobertos = despesaEssencial > 0 ? valor / despesaEssencial : null

  return {
    temDados: true,
    valor, despesaEssencial,
    mesesCobertos,
    metaMeses: META_MESES_RESERVA,
    pctMeta: mesesCobertos !== null ? Math.min(mesesCobertos / META_MESES_RESERVA, 1) : null,
  }
}

// --- F. Comportamento ------------------------------------------------------

function montarComportamento(
  lanc: Lancamento[],
  serieFechada: ResumoMes[],
  fechadosComDado: ResumoMes[],
  serie: ResumoMes[],
  orcamentos: OrcamentoCru[],
  mesCorrente: ResumoMes | null,
): BlocoComportamento {
  if (fechadosComDado.length === 0) {
    return {
      temDados: false, temOrcamento: orcamentos.length > 0, categoriasEmAlta: [], estourosOrcamento: [],
      oscilacao: null, mesesSeguidosPositivos: 0, despesaCresceMaisQueReceita: false,
    }
  }

  const ultimo = [...fechadosComDado].reverse()[0]
  const idx = serieFechada.findIndex(r => r.mes === ultimo.mes)
  const anteriores = serieFechada.slice(Math.max(0, idx - 3), idx)
  const receitaMediana = mediana(fechadosComDado.map(r => r.receita))

  // Categoria "em alta": subiu mais de 15% sobre a própria mediana e o excesso é
  // material. Os dois cortes juntos existem para não disparar recomendação por
  // causa de R$ 12 a mais em Pet.
  const categoriasEmAlta: CategoriaEmAlta[] = anteriores.length >= 2
    ? Object.entries(ultimo.porCategoria)
        .map(([categoria, valor]) => {
          const base = mediana(anteriores.map(r => r.porCategoria[categoria] || 0))
          const varia = base > 0 ? (valor - base) / base : null
          return { categoria, valor, medianaAnterior: base, variacao: varia ?? 0, impacto: valor - base }
        })
        .filter(c => c.medianaAnterior > 0 && c.variacao >= 0.15)
        .filter(c => c.impacto >= 100 || (receitaMediana > 0 && c.impacto / receitaMediana >= 0.02))
        .sort((a, b) => b.impacto - a.impacto)
    : []

  // Orçamento é do mês corrente — é o único lugar em que o mês em andamento
  // entra, e entra como alerta, não como nota.
  const estouros = mesCorrente
    ? orcamentos
        .map(o => ({
          categoria: o.categoria,
          limite: num(o.valor_limite),
          gasto: mesCorrente.porCategoria[o.categoria] || 0,
        }))
        .filter(o => o.limite > 0 && o.gasto > o.limite)
        .sort((a, b) => (b.gasto - b.limite) - (a.gasto - a.limite))
    : []

  const despesas = fechadosComDado.map(r => r.despesa)
  const mediaDespesa = media(despesas)
  const oscilacao = mediaDespesa > 0 && despesas.length > 1
    ? Math.sqrt(media(despesas.map(d => (d - mediaDespesa) ** 2))) / mediaDespesa
    : null

  let seguidos = 0
  for (const r of [...fechadosComDado].reverse()) {
    if (r.saldo > 0) seguidos++
    else break
  }

  const tReceita = tendencia(fechadosComDado.map(r => r.receita))
  const tDespesa = tendencia(fechadosComDado.map(r => r.despesa))

  return {
    temDados: true,
    temOrcamento: orcamentos.length > 0,
    categoriasEmAlta,
    estourosOrcamento: estouros,
    oscilacao,
    mesesSeguidosPositivos: seguidos,
    despesaCresceMaisQueReceita: fechadosComDado.length >= 3 && tDespesa > tReceita && tDespesa > 0,
  }
}

// --- Dízimo ----------------------------------------------------------------

function montarDizimo(fechados: ResumoMes[], dizimista: boolean): BlocoDizimo {
  if (!dizimista || fechados.length === 0) {
    return { aplicavel: false, base: 0, alvo: 0, pago: 0, emDia: false, mesesEmDia: 0, mesesAvaliados: 0 }
  }
  const ultimo = [...fechados].reverse()[0]
  const alvo = ultimo.dizimoBase * 0.1
  return {
    aplicavel: true,
    base: ultimo.dizimoBase,
    alvo,
    pago: ultimo.dizimoPago,
    emDia: alvo === 0 || ultimo.dizimoPago >= alvo,
    mesesEmDia: fechados.filter(r => r.dizimoBase * 0.1 === 0 || r.dizimoPago >= r.dizimoBase * 0.1).length,
    mesesAvaliados: fechados.length,
  }
}
