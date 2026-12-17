// Janelas de tempo e estatística do motor de saúde financeira.
//
// Tudo em horário local de São Paulo, nunca UTC: `new Date('2026-03-01')` é
// interpretado como meia-noite UTC e no Brasil volta como 28/02 às 21h, o que
// jogaria o lançamento do dia 1º para o mês anterior. Por isso toda data de
// lançamento (YYYY-MM-DD, sem hora) é tratada como string ou com 'T12:00:00'
// grudado — meio-dia é o único horário que sobrevive a qualquer fuso.

export interface Janela {
  inicio: string   // YYYY-MM-DD, primeiro dia do mês mais antigo
  fim: string      // YYYY-MM-DD, último dia do mês corrente
  meses: string[]  // ['2026-07', ..., '2026-12'], do mais antigo ao mais novo
}

export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun',
                             'jul', 'ago', 'set', 'out', 'nov', 'dez']

export const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                             'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

function doisDigitos(n: number): string {
  return String(n).padStart(2, '0')
}

/** YYYY-MM-DD no fuso local, sem passar por UTC. */
export function dataLocalISO(d: Date): string {
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`
}

/** Chave de mês ('2026-12') a partir de uma data de lançamento 'YYYY-MM-DD'. */
export function chaveMes(data: string): string {
  return data.slice(0, 7)
}

export function chaveMesDe(d: Date): string {
  return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}`
}

/** 'dez/26' — rótulo curto de eixo de gráfico. */
export function rotuloCurto(chave: string): string {
  const [ano, mes] = chave.split('-')
  return `${MESES_CURTOS[Number(mes) - 1]}/${ano.slice(2)}`
}

/** 'Dezembro de 2026' — rótulo por extenso. */
export function rotuloLongo(chave: string): string {
  const [ano, mes] = chave.split('-')
  return `${MESES_LONGOS[Number(mes) - 1]} de ${ano}`
}

/**
 * Janela terminando no mês corrente (incluído).
 * `meses = 6` devolve os 5 anteriores mais o atual.
 */
export function janela(meses: number, referencia: Date = new Date()): Janela {
  const fimMes = new Date(referencia.getFullYear(), referencia.getMonth() + 1, 0)
  const iniMes = new Date(referencia.getFullYear(), referencia.getMonth() - (meses - 1), 1)

  const chaves: string[] = []
  for (let i = meses - 1; i >= 0; i--) {
    chaves.push(chaveMesDe(new Date(referencia.getFullYear(), referencia.getMonth() - i, 1)))
  }

  return { inicio: dataLocalISO(iniMes), fim: dataLocalISO(fimMes), meses: chaves }
}

/**
 * Os meses da janela que já fecharam — o corrente não conta.
 *
 * É a trava da regra 4 da metodologia: mês pela metade tem despesa pela metade
 * e inflaria qualquer média. Diagnóstico lê mês fechado; o mês corrente aparece
 * na tela como acompanhamento, nunca como base de nota.
 */
export function mesesFechados(j: Janela, referencia: Date = new Date()): string[] {
  const atual = chaveMesDe(referencia)
  return j.meses.filter(m => m !== atual)
}

export function mediana(valores: number[]): number {
  if (valores.length === 0) return 0
  const ord = [...valores].sort((a, b) => a - b)
  const meio = Math.floor(ord.length / 2)
  return ord.length % 2 === 0 ? (ord[meio - 1] + ord[meio]) / 2 : ord[meio]
}

export function media(valores: number[]): number {
  if (valores.length === 0) return 0
  return valores.reduce((s, v) => s + v, 0) / valores.length
}

export function desvioPadrao(valores: number[]): number {
  if (valores.length < 2) return 0
  const m = media(valores)
  return Math.sqrt(media(valores.map(v => (v - m) ** 2)))
}

/**
 * Inclinação da reta de tendência (mínimos quadrados), em unidades por mês.
 * Positivo = subindo. Usada para dizer "as despesas crescem mais rápido que as
 * receitas" sem depender de comparar só o primeiro com o último ponto, que
 * qualquer mês atípico distorce.
 */
export function tendencia(valores: number[]): number {
  const n = valores.length
  if (n < 2) return 0
  const mediaX = (n - 1) / 2
  const mediaY = media(valores)
  let num = 0
  let den = 0
  valores.forEach((y, x) => {
    num += (x - mediaX) * (y - mediaY)
    den += (x - mediaX) ** 2
  })
  return den === 0 ? 0 : num / den
}

/** Variação percentual de `de` para `para`, em fração (0.28 = +28%). */
export function variacao(de: number, para: number): number | null {
  if (de === 0) return null
  return (para - de) / Math.abs(de)
}
