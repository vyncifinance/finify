// Busca os dados e devolve o diagnóstico pronto.
//
// É o único lugar do módulo que fala com o Supabase. Tudo abaixo de
// indicadores.ts é função pura; tudo acima é tela. Esta é a costura.
//
// UMA CONSULTA POR TABELA, NÃO UMA POR MÊS. As telas que existem hoje fazem
// `select` dentro de um `for` de 6 meses — seis round-trips na ficha do cliente,
// outros seis no relatório. Com janela de 12 meses viram doze. Aqui o período
// inteiro vem numa consulta só e a agregação acontece em memória: um lançamento
// tem oito colunas, doze meses de uma família passam longe de ser muito dado.
// O resultado é que a ficha do cliente fica mais rápida do que é hoje.

import {
  calcularIndicadores, type EntradaMotor, type Indicadores,
  type DespesaFixaCrua, type OrcamentoCru, type PosicaoCrua, type BemCru,
} from './indicadores'
import { calcularScore, type Score } from './score'
import { gerarPlano, type PlanoGerado } from './recomendacoes'
import { janela, type Janela } from './periodo'
import { COLUNAS_LANCAMENTO, type LancamentoCru, type ContaCrua } from './normalizar'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface DiagnosticoCompleto {
  indicadores: Indicadores
  score: Score
  plano: PlanoGerado
  janela: Janela
  familiaId: string
  dizimista: boolean
}

export interface OpcoesDiagnostico {
  meses?: number            // janela, padrão 12
  referencia?: Date
}

export async function carregarDiagnostico(
  supabase: SupabaseClient,
  familiaId: string,
  opcoes: OpcoesDiagnostico = {},
): Promise<DiagnosticoCompleto> {
  const meses = opcoes.meses ?? 12
  const referencia = opcoes.referencia ?? new Date()
  const j = janela(meses, referencia)

  const agora = new Date()
  const mesAtual = agora.getMonth() + 1
  const anoAtual = agora.getFullYear()

  // Em paralelo: nenhuma destas consultas depende do resultado da outra.
  const [
    lancRes, contasRes, fixasRes, orcRes, posRes, bensRes, familiaRes,
  ] = await Promise.all([
    supabase.from('lancamentos')
      .select(COLUNAS_LANCAMENTO)
      .eq('familia_id', familiaId)
      .is('empresa_id', null)
      .gte('data', j.inicio)
      .lte('data', j.fim),

    supabase.from('contas')
      .select('id, tipo')
      .eq('familia_id', familiaId)
      .is('empresa_id', null),

    supabase.from('despesas_fixas')
      .select('id, nome, valor, categoria, dia_vencimento, ativo, empresa_id')
      .eq('familia_id', familiaId),

    supabase.from('orcamentos')
      .select('categoria, valor_limite, mes, ano')
      .eq('familia_id', familiaId)
      .eq('mes', mesAtual)
      .eq('ano', anoAtual),

    supabase.from('posicoes_investimento')
      .select('id, nome, tipo, valor_investido, valor_atual, eh_reserva')
      .eq('familia_id', familiaId),

    supabase.from('bens')
      .select('valor, eh_divida, tipo')
      .eq('familia_id', familiaId),

    supabase.from('familias')
      .select('dizimista')
      .eq('id', familiaId)
      .maybeSingle(),
  ])

  const dizimista = familiaRes?.data?.dizimista !== false

  const entrada: EntradaMotor = {
    lancamentos: (lancRes?.data ?? []) as LancamentoCru[],
    contas:      (contasRes?.data ?? []) as ContaCrua[],
    despesasFixas: (fixasRes?.data ?? []) as DespesaFixaCrua[],
    orcamentos:  (orcRes?.data ?? []) as OrcamentoCru[],
    // `eh_reserva` é coluna nova (sql/015). Enquanto o SQL não rodar, o select
    // falha e `posRes.data` vem nulo — a reserva aparece como "sem dados", que é
    // exatamente o comportamento correto, e nada mais quebra.
    posicoes:    (posRes?.data ?? []) as PosicaoCrua[],
    bens:        (bensRes?.data ?? []) as BemCru[],
    dizimista,
    mesesJanela: meses,
    referencia,
  }

  const indicadores = calcularIndicadores(entrada)
  const score = calcularScore(indicadores)
  const plano = gerarPlano(indicadores, score)

  return { indicadores, score, plano, janela: j, familiaId, dizimista }
}
