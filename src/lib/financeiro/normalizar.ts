// A regra. Cópia única.
//
// Antes deste arquivo, o recorte "o que conta como despesa de verdade" existia
// em sete lugares: dashboard, movimentos, OrcamentosSection, a ficha do cliente,
// o diagnóstico, o relatório e mais uma vez em SQL, na view
// saude_financeira_familia. O CLAUDE.md tem uma seção inteira ("Consistência
// entre Telas — REGRA CRÍTICA") escrita por causa de um bug que já aconteceu
// exatamente aí: a lógica de cartão entrou em Movimentos e o Dashboard continuou
// somando tudo cru, inflando o card de Despesas.
//
// Toda tela que soma lançamento deveria importar daqui. O módulo de saúde
// financeira importa; as telas da família ainda carregam a cópia local delas
// (ver o fim deste arquivo).
//
// AS DUAS REGRAS:
//
// 1. Contexto pessoal. `empresa_id` nulo. Lançamento de CNPJ não entra na saúde
//    financeira da família, e as contas/cartões lidos junto precisam do mesmo
//    corte — senão um cartão de empresa classifica errado a despesa pessoal.
//
// 2. Regime de competência no cartão. A compra no cartão vira despesa na hora,
//    pela categoria real. O lançamento consolidado "Pagamento de fatura"
//    (categoria 'Cartão de Crédito' debitado de uma conta que NÃO é cartão) é
//    só a transferência que quita a fatura — contar os dois é contar o mesmo
//    dinheiro duas vezes.

import { chaveMes } from './periodo'
import { grupoDe, type GrupoCategoria } from './categorias'

export interface LancamentoCru {
  id?: string
  tipo: 'receita' | 'despesa' | string
  valor: number | string
  categoria: string
  data: string                       // YYYY-MM-DD
  conta_id?: string | null
  empresa_id?: string | null
  dizimar?: boolean | null
  fatura_paga?: boolean | null
  despesa_fixa_id?: string | null
  posicao_investimento_id?: string | null
  descricao?: string | null
}

export interface ContaCrua {
  id: string
  tipo: string                       // 'corrente' | 'cartao_credito' | ...
}

export interface Lancamento {
  id: string
  tipo: 'receita' | 'despesa'
  valor: number
  categoria: string
  grupo: GrupoCategoria
  data: string
  mes: string                        // '2026-12'
  dizimar: boolean
  ehFixa: boolean
  ehAporte: boolean                  // virou patrimônio: foi para uma posição
  parcela: { atual: number; total: number } | null
  descricao: string | null
}

/** Colunas que o motor precisa. Usar em todo `select` de lançamento. */
export const COLUNAS_LANCAMENTO =
  'id, tipo, valor, categoria, data, conta_id, empresa_id, dizimar, fatura_paga, despesa_fixa_id, posicao_investimento_id, descricao'

/** 'Parcela 3/12' no campo de descrição, gravado pelo fluxo de compra parcelada. */
const PADRAO_PARCELA = /parcela\s+(\d{1,2})\s*\/\s*(\d{1,2})/i

function lerParcela(descricao: string | null | undefined) {
  if (!descricao) return null
  const m = descricao.match(PADRAO_PARCELA)
  if (!m) return null
  const atual = Number(m[1])
  const total = Number(m[2])
  if (!total || total < 2 || atual > total) return null
  return { atual, total }
}

export function idsDeCartao(contas: ContaCrua[]): Set<string> {
  return new Set(contas.filter(c => c.tipo === 'cartao_credito').map(c => c.id))
}

/**
 * `true` quando o lançamento é o consolidado que quita a fatura — o único caso
 * em que um lançamento de despesa real deve ser ignorado nas somas.
 */
export function ehPagamentoDeFatura(l: LancamentoCru, idsCartoes: Set<string>): boolean {
  return l.categoria === 'Cartão de Crédito' && !idsCartoes.has(l.conta_id || '')
}

/**
 * Série limpa, ordenada da mais antiga para a mais nova.
 * Entra o que veio do Supabase, sai o que pode ser somado.
 */
export function normalizar(lancamentos: LancamentoCru[], contas: ContaCrua[]): Lancamento[] {
  const idsCartoes = idsDeCartao(contas.filter(c => !!c.id))

  return lancamentos
    .filter(l => !l.empresa_id)
    .filter(l => !ehPagamentoDeFatura(l, idsCartoes))
    .filter(l => l.tipo === 'receita' || l.tipo === 'despesa')
    .map(l => ({
      id: l.id || '',
      tipo: l.tipo as 'receita' | 'despesa',
      valor: Number(l.valor) || 0,
      categoria: l.categoria,
      grupo: grupoDe(l.categoria),
      data: l.data,
      mes: chaveMes(l.data),
      // O default de `dizimar` é true para receita; só `false` explícito tira.
      dizimar: l.tipo === 'receita' ? l.dizimar !== false : false,
      ehFixa: !!l.despesa_fixa_id,
      ehAporte: !!l.posicao_investimento_id,
      parcela: lerParcela(l.descricao),
      descricao: l.descricao ?? null,
    }))
    .sort((a, b) => a.data.localeCompare(b.data))
}

// ---------------------------------------------------------------------------
// Agregações — todas leem a série já normalizada, nunca o dado cru.
// ---------------------------------------------------------------------------

export interface ResumoMes {
  mes: string
  receita: number
  despesa: number
  /**
   * Despesa menos o que virou patrimônio (aportes e categoria Investimentos).
   *
   * Existe porque "renda comprometida" não pode incluir dinheiro que a família
   * guardou: aporte sai da conta, mas continua sendo dela. Contar aporte como
   * comprometimento penaliza exatamente o comportamento que o diagnóstico quer
   * premiar — foi o que o primeiro teste do motor mostrou, com uma família que
   * poupava 17% da renda aparecendo com 78% comprometidos.
   *
   * `despesa` continua sendo o total de saída, para bater com o que as outras
   * telas mostram. O indicador de equilíbrio usa `despesaCorrente`.
   */
  despesaCorrente: number
  saldo: number
  essencial: number
  naoEssencial: number
  divida: number
  aportes: number
  dizimoBase: number       // receitas marcadas para dizimar
  dizimoPago: number
  porCategoria: Record<string, number>
}

function mesVazio(mes: string): ResumoMes {
  return {
    mes, receita: 0, despesa: 0, despesaCorrente: 0, saldo: 0,
    essencial: 0, naoEssencial: 0, divida: 0, aportes: 0,
    dizimoBase: 0, dizimoPago: 0, porCategoria: {},
  }
}

/**
 * Um resumo por mês da janela, inclusive meses sem lançamento nenhum — mês
 * ausente vira zero, não buraco: sem isso a média de 6 meses de uma família que
 * só lançou em 4 sai dividida por 4 e mente para cima.
 */
export function resumirPorMes(lancamentos: Lancamento[], meses: string[]): ResumoMes[] {
  const mapa = new Map<string, ResumoMes>(meses.map(m => [m, mesVazio(m)]))

  for (const l of lancamentos) {
    const r = mapa.get(l.mes)
    if (!r) continue

    if (l.tipo === 'receita') {
      r.receita += l.valor
      if (l.dizimar) r.dizimoBase += l.valor
      continue
    }

    r.despesa += l.valor
    r.porCategoria[l.categoria] = (r.porCategoria[l.categoria] || 0) + l.valor

    if (l.grupo === 'essencial')          r.essencial    += l.valor
    else if (l.grupo === 'nao_essencial') r.naoEssencial += l.valor
    else if (l.grupo === 'divida')        r.divida       += l.valor
    else if (l.grupo === 'dizimo')        r.dizimoPago   += l.valor

    // Parcela de compra parcelada é compromisso assumido com mês futuro, mesmo
    // quando a categoria é outra. Entra no bloco de dívida sem sair da própria
    // categoria — por isso soma aqui, fora do if/else acima.
    if (l.parcela && l.grupo !== 'divida') r.divida += l.valor

    if (l.ehAporte || l.grupo === 'poupanca') r.aportes += l.valor
  }

  for (const r of mapa.values()) {
    r.saldo = r.receita - r.despesa
    r.despesaCorrente = r.despesa - r.aportes
  }

  return meses.map(m => mapa.get(m)!)
}

export function somarPorCategoria(lancamentos: Lancamento[]): Record<string, number> {
  const m: Record<string, number> = {}
  for (const l of lancamentos) {
    if (l.tipo !== 'despesa') continue
    m[l.categoria] = (m[l.categoria] || 0) + l.valor
  }
  return m
}

export function totalDespesa(lancamentos: Lancamento[]): number {
  return lancamentos.filter(l => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0)
}

export function totalReceita(lancamentos: Lancamento[]): number {
  return lancamentos.filter(l => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0)
}

// ---------------------------------------------------------------------------
// PENDENTE, declarado de propósito (CLAUDE.md manda avisar em vez de assumir):
// dashboard/page.tsx, dashboard/movimentos/page.tsx e OrcamentosSection.tsx
// ainda têm a cópia local da regra do cartão. Elas continuam corretas — este
// arquivo reproduz exatamente a mesma regra, não uma nova. Migrar aquelas três
// é refactor de tela grande (165 KB em movimentos) e foi deixado para uma
// rodada própria, com o app no ar para conferir número por número.
// ---------------------------------------------------------------------------
