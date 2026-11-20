// lib/extrato-parser.ts
// Lê o arquivo de extrato que o usuário envia e devolve uma lista
// normalizada de transações. Dois formatos:
//
//   OFX — o bom. Todo banco grande exporta. Traz FITID, que é o
//         identificador único da transação dado pelo próprio banco e a
//         chave forte de deduplicação entre importações.
//   CSV — o comum. Não tem identificador, então a deduplicação cai para
//         data + valor + descrição.
//
// Nada aqui toca em banco de dados nem em React: é texto entrando e
// objeto saindo, para poder ser testado isolado.

export type TransacaoExtrato = {
  /** Identificador do banco (só OFX). Null em CSV. */
  fitid: string | null
  /** YYYY-MM-DD */
  data: string
  /** Sempre positivo — o sinal vira `tipo`. */
  valor: number
  tipo: 'receita' | 'despesa'
  /** Descrição exatamente como o banco escreveu. */
  descricao: string
}

export type ExtratoLido = {
  formato: 'ofx' | 'csv'
  banco: string | null
  periodoInicio: string | null
  periodoFim: string | null
  transacoes: TransacaoExtrato[]
}

export class ExtratoInvalidoError extends Error {}

// ---------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------

/**
 * OFX de banco brasileiro quase sempre vem em cp1252/ISO-8859-1, e o
 * cabeçalho diz qual. Decodificar como UTF-8 cego transforma "ALIMENTAÇÃO"
 * em "ALIMENTA��O" e estraga a categorização inteira.
 */
export function decodificarArquivo(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)

  // BOM de UTF-8
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }

  // O cabeçalho do OFX 1.x e a declaração XML do 2.x são ASCII puro,
  // então dá para lê-los antes de decidir o encoding do resto.
  const inicio = new TextDecoder('ascii').decode(bytes.subarray(0, 512)).toUpperCase()

  const declaraUtf8 =
    inicio.includes('CHARSET:UTF-8') ||
    inicio.includes('ENCODING:UTF-8') ||
    inicio.includes('ENCODING="UTF-8"')

  const declaraLatin =
    inicio.includes('CHARSET:1252') ||
    inicio.includes('CHARSET:ISO-8859-1') ||
    inicio.includes('ENCODING="ISO-8859-1"') ||
    inicio.includes('ENCODING:USASCII')

  if (declaraUtf8) return new TextDecoder('utf-8').decode(bytes)
  if (declaraLatin) return new TextDecoder('windows-1252').decode(bytes)

  // Sem declaração: tenta UTF-8 estrito e cai para cp1252 se quebrar.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * MAIÚSCULAS, sem acento, espaços colapsados. É nesta forma que as
 * descrições são comparadas com as regras e com o histórico — o banco
 * escreve "Mercado São José" num mês e "MERCADO SAO JOSE" no outro.
 */
export function normalizarDescricao(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------------
// OFX
// ---------------------------------------------------------------------

/** Pega o valor de uma tag SGML/XML, com ou sem tag de fechamento. */
function tagOfx(bloco: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i')
  const m = bloco.match(re)
  if (!m) return null
  const valor = m[1].trim()
  return valor.length ? valor : null
}

/** DTPOSTED vem como YYYYMMDD, YYYYMMDDHHMMSS ou com fuso: 20260925120000[-3:BRT] */
function dataOfx(bruto: string | null): string | null {
  if (!bruto) return null
  const m = bruto.match(/^(\d{4})(\d{2})(\d{2})/)
  if (!m) return null
  const [, ano, mes, dia] = m
  const mesNum = Number(mes)
  const diaNum = Number(dia)
  if (mesNum < 1 || mesNum > 12 || diaNum < 1 || diaNum > 31) return null
  return `${ano}-${mes}-${dia}`
}

export function lerOfx(texto: string): ExtratoLido {
  const blocos = texto.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi)

  if (!blocos || blocos.length === 0) {
    throw new ExtratoInvalidoError(
      'Não encontrei transações neste OFX. Confira se o arquivo é o extrato e não o comprovante.'
    )
  }

  const transacoes: TransacaoExtrato[] = []

  for (const bloco of blocos) {
    const data = dataOfx(tagOfx(bloco, 'DTPOSTED'))
    const brutoValor = tagOfx(bloco, 'TRNAMT')
    if (!data || !brutoValor) continue

    // TRNAMT usa ponto decimal, mas há banco que manda vírgula.
    const valorNum = Number(brutoValor.replace(/\./g, (m, i, s) =>
      s.indexOf(',') >= 0 ? '' : m
    ).replace(',', '.'))
    if (!Number.isFinite(valorNum) || valorNum === 0) continue

    // MEMO é o descritor; alguns bancos só preenchem NAME.
    const memo = tagOfx(bloco, 'MEMO')
    const nome = tagOfx(bloco, 'NAME')
    const descricao = (memo || nome || 'Sem descrição').trim()

    transacoes.push({
      fitid: tagOfx(bloco, 'FITID'),
      data,
      valor: Math.abs(valorNum),
      tipo: valorNum > 0 ? 'receita' : 'despesa',
      descricao,
    })
  }

  if (transacoes.length === 0) {
    throw new ExtratoInvalidoError('O arquivo foi lido, mas nenhuma transação tinha data e valor válidos.')
  }

  const datas = transacoes.map(t => t.data).sort()

  return {
    formato: 'ofx',
    banco: tagOfx(texto, 'ORG') || tagOfx(texto, 'FID') || null,
    periodoInicio: dataOfx(tagOfx(texto, 'DTSTART')) || datas[0],
    periodoFim: dataOfx(tagOfx(texto, 'DTEND')) || datas[datas.length - 1],
    transacoes,
  }
}

// ---------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------

function detectarSeparador(linha: string): string {
  const ponto = (linha.match(/;/g) || []).length
  const virgula = (linha.match(/,/g) || []).length
  const tab = (linha.match(/\t/g) || []).length
  if (tab > ponto && tab > virgula) return '\t'
  return ponto >= virgula ? ';' : ','
}

/** Split de uma linha de CSV respeitando aspas. */
function dividirLinha(linha: string, sep: string): string[] {
  const campos: string[] = []
  let atual = ''
  let dentroDeAspas = false

  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]
    if (c === '"') {
      if (dentroDeAspas && linha[i + 1] === '"') { atual += '"'; i++ }
      else dentroDeAspas = !dentroDeAspas
    } else if (c === sep && !dentroDeAspas) {
      campos.push(atual)
      atual = ''
    } else {
      atual += c
    }
  }
  campos.push(atual)
  return campos.map(c => c.trim().replace(/^"|"$/g, ''))
}

/**
 * Aceita "1.234,56" (pt-BR), "1234.56" (en) e "R$ -1.234,56".
 * A regra: se tem vírgula, a vírgula é o decimal.
 */
function lerValorBr(bruto: string): number | null {
  let s = bruto.replace(/[R$\s ]/gi, '').trim()
  if (!s) return null

  const negativo = s.startsWith('-') || /\(.*\)/.test(s) || /D$/i.test(s)
  s = s.replace(/[()]/g, '').replace(/^[-+]/, '').replace(/[CD]$/i, '')

  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')

  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return negativo ? -n : n
}

/** Aceita dd/mm/aaaa, dd-mm-aaaa, aaaa-mm-dd e dd/mm/aa. */
function lerDataBr(bruto: string): string | null {
  const s = bruto.trim()

  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`

  const br = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/)
  if (br) {
    const dia = br[1].padStart(2, '0')
    const mes = br[2].padStart(2, '0')
    let ano = br[3]
    if (ano.length === 2) ano = `20${ano}`
    if (Number(mes) < 1 || Number(mes) > 12) return null
    return `${ano}-${mes}-${dia}`
  }

  return null
}

function acharColuna(cabecalho: string[], candidatos: string[]): number {
  const normalizado = cabecalho.map(c => normalizarDescricao(c))
  for (const alvo of candidatos) {
    const i = normalizado.findIndex(c => c.includes(alvo))
    if (i >= 0) return i
  }
  return -1
}

export function lerCsv(texto: string): ExtratoLido {
  const linhas = texto
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0)

  if (linhas.length < 2) {
    throw new ExtratoInvalidoError('O CSV parece vazio — não achei nem cabeçalho nem transações.')
  }

  const sep = detectarSeparador(linhas[0])

  // Alguns bancos põem linhas de resumo antes do cabeçalho de verdade.
  // O cabeçalho é a primeira linha que tenha uma coluna de data e uma de valor.
  let idxCabecalho = -1
  let colData = -1
  let colValor = -1
  let colDescricao = -1
  let colId = -1

  for (let i = 0; i < Math.min(linhas.length, 15); i++) {
    const campos = dividirLinha(linhas[i], sep)
    const d = acharColuna(campos, ['DATA', 'DATE'])
    const v = acharColuna(campos, ['VALOR', 'AMOUNT', 'QUANTIA', 'MONTANTE'])
    if (d >= 0 && v >= 0) {
      idxCabecalho = i
      colData = d
      colValor = v
      colDescricao = acharColuna(campos, ['DESCRICAO', 'HISTORICO', 'LANCAMENTO', 'MEMO', 'TITULO', 'ESTABELECIMENTO'])
      colId = acharColuna(campos, ['IDENTIFICADOR', 'FITID', 'ID'])
      break
    }
  }

  if (idxCabecalho < 0) {
    throw new ExtratoInvalidoError(
      'Não consegui identificar as colunas de data e valor neste CSV. Se puder, exporte o extrato em OFX — é mais confiável.'
    )
  }

  const transacoes: TransacaoExtrato[] = []

  for (let i = idxCabecalho + 1; i < linhas.length; i++) {
    const campos = dividirLinha(linhas[i], sep)
    if (campos.length <= Math.max(colData, colValor)) continue

    const data = lerDataBr(campos[colData] || '')
    const valor = lerValorBr(campos[colValor] || '')
    if (!data || valor === null || valor === 0) continue

    const descricao =
      (colDescricao >= 0 ? campos[colDescricao] : '') ||
      campos.find((c, idx) => idx !== colData && idx !== colValor && c.length > 3) ||
      'Sem descrição'

    transacoes.push({
      fitid: colId >= 0 && campos[colId] ? campos[colId] : null,
      data,
      valor: Math.abs(valor),
      tipo: valor > 0 ? 'receita' : 'despesa',
      descricao: descricao.trim(),
    })
  }

  if (transacoes.length === 0) {
    throw new ExtratoInvalidoError('Li o cabeçalho do CSV, mas nenhuma linha tinha data e valor válidos.')
  }

  const datas = transacoes.map(t => t.data).sort()

  return {
    formato: 'csv',
    banco: null,
    periodoInicio: datas[0],
    periodoFim: datas[datas.length - 1],
    transacoes,
  }
}

// ---------------------------------------------------------------------
// Entrada única
// ---------------------------------------------------------------------

export function lerExtrato(texto: string, nomeArquivo: string): ExtratoLido {
  const ehOfx =
    /\.ofx$/i.test(nomeArquivo) ||
    /<OFX>/i.test(texto.slice(0, 4000)) ||
    /OFXHEADER/i.test(texto.slice(0, 500))

  if (ehOfx) return lerOfx(texto)

  if (/\.csv$|\.txt$/i.test(nomeArquivo) || texto.includes(';') || texto.includes(',')) {
    return lerCsv(texto)
  }

  throw new ExtratoInvalidoError(
    'Formato não reconhecido. Envie o extrato em OFX ou CSV — é o que o banco chama de "exportar para Money/Excel".'
  )
}
