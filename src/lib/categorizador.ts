// lib/categorizador.ts
// O "cérebro" da importação de extrato. Faz duas coisas, nesta ordem:
//
//   1. Conciliação  — esta transação já está lançada no Finify?
//   2. Categorização — se não está, em qual categoria ela entra?
//
// A categorização é determinística e roda no próprio servidor, sem API
// externa e sem custo. Ela olha, em ordem de autoridade:
//
//   a) as regras que o usuário ensinou   -> confiança 100
//   b) o histórico de lançamentos dele   -> confiança 70 a 96
//   c) um dicionário de estabelecimentos -> confiança 88
//
// Quem não passa do corte vira pergunta na tela, e a resposta do usuário
// pode virar regra — que é como o acerto sobe a cada importação.

import { normalizarDescricao, type TransacaoExtrato } from './extrato-parser'

// Acima disto o sistema lança sozinho; abaixo, pergunta.
export const CORTE_CONFIANCA = 85

export type Regra = {
  id: string
  padrao: string
  comparacao: 'contem' | 'igual'
  categoria: string
  tipo_lancamento: 'receita' | 'despesa'
  membro: string | null
  dizimar: boolean | null
}

export type LancamentoExistente = {
  id: string
  data: string
  valor: number | string
  tipo: 'receita' | 'despesa'
  categoria: string
  descricao: string | null
  fitid: string | null
}

export type Sugestao = {
  categoria: string | null
  confianca: number
  origem: 'regra' | 'historico' | 'dicionario' | 'nenhuma'
  membro: string | null
  dizimar: boolean | null
  /** Em linguagem de gente, para a tela mostrar o porquê. */
  motivo: string
}

export type ItemConciliado = {
  transacao: TransacaoExtrato
  situacao: 'duplicada' | 'pronta' | 'duvida'
  /** Preenchido quando situacao = 'duplicada'. */
  duplicadoDe: string | null
  motivoDuplicata: string | null
  sugestao: Sugestao
}

// ---------------------------------------------------------------------
// Dicionário de estabelecimentos
// ---------------------------------------------------------------------
// Padrões que aparecem no descritor dos bancos brasileiros. A chave é
// comparada com `includes` sobre a descrição já normalizada.
// As categorias são exatamente as do CLAUDE.md — não inventar categoria
// nova aqui, senão a tela de Movimentos não reconhece o ícone.

const DICIONARIO_DESPESA: Array<[string[], string]> = [
  [['IFOOD', 'RAPPI', 'UBER EATS', 'AIQFOME', 'ZE DELIVERY', 'RESTAURANTE', 'PIZZARIA',
    'LANCHONETE', 'PADARIA', 'CAFE', 'BURGER', 'MC DONALDS', 'MCDONALDS', 'BURGER KING',
    'SUBWAY', 'HABIBS', 'OUTBACK', 'SUPERMERCADO', 'MERCADO', 'ATACADAO', 'ASSAI',
    'CARREFOUR', 'PAO DE ACUCAR', 'EXTRA ', 'BIG BOMPRECO', 'ANGELONI', 'ZAFFARI',
    'CONDOR', 'MUFFATO', 'HORTIFRUTI', 'ACOUGUE', 'EMPORIO', 'SWIFT'], 'Alimentação'],

  [['UBER', '99APP', '99 TECNOLOGIA', 'CABIFY', 'POSTO', 'SHELL', 'IPIRANGA', 'PETROBRAS',
    'BR DISTRIBUIDORA', 'ALE COMBUSTIVEL', 'ESTACIONAMENTO', 'ESTAPAR', 'PEDAGIO',
    'SEM PARAR', 'CONECTCAR', 'VELOE', 'AUTOPASS', 'BILHETE UNICO', 'METRO ',
    'LOCALIZA', 'MOVIDA', 'UNIDAS', 'DETRAN', 'IPVA', 'LICENCIAMENTO',
    'OFICINA', 'AUTO CENTER', 'PNEU'], 'Transporte'],

  [['ALUGUEL', 'IMOBILIARIA', 'IMOB ', 'CONDOMINIO', 'COPASA', 'SABESP', 'SANEPAR',
    'CAGECE', 'CEMIG', 'COPEL', 'ENEL', 'LIGHT ', 'CPFL', 'CELESC', 'EQUATORIAL',
    'NEOENERGIA', 'COMGAS', 'ENERGIA', 'AGUA E ESGOTO', 'IPTU', 'VIVO FIBRA',
    'CLARO NET', 'NET SERVICOS', 'OI FIBRA', 'INTERNET', 'TIM FIBRA'], 'Moradia'],

  [['NETFLIX', 'SPOTIFY', 'DISNEY', 'HBO', 'MAX ', 'PRIME VIDEO', 'GLOBOPLAY',
    'DEEZER', 'YOUTUBE PREMIUM', 'TWITCH', 'STEAM', 'PLAYSTATION', 'XBOX',
    'NINTENDO', 'CINEMA', 'CINEMARK', 'KINOPLEX', 'INGRESSO.COM', 'TICKET',
    'SYMPLA', 'CLUBE', 'ACADEMIA', 'SMARTFIT', 'SMART FIT', 'BIOA'], 'Lazer'],

  [['DROGARIA', 'DROGASIL', 'DROGA RAIA', 'RAIA ', 'PAGUE MENOS', 'PACHECO',
    'FARMACIA', 'PANVEL', 'NISSEI', 'UNIMED', 'AMIL', 'BRADESCO SAUDE', 'SULAMERICA',
    'HAPVIDA', 'NOTREDAME', 'LABORATORIO', 'FLEURY', 'DASA', 'HERMES PARDINI',
    'CLINICA', 'HOSPITAL', 'ODONTO', 'DENTISTA', 'PSICOLOG', 'FISIOTERAPIA'], 'Saúde'],

  [['ESCOLA', 'COLEGIO', 'FACULDADE', 'UNIVERSIDADE', 'UNIP', 'ESTACIO', 'ANHANGUERA',
    'KUMON', 'WIZARD', 'CCAA', 'CNA ', 'FISK', 'CURSO', 'UDEMY', 'ALURA', 'HOTMART',
    'COURSERA', 'LIVRARIA', 'SARAIVA', 'MENSALIDADE ESCOLAR'], 'Educação'],

  [['MERCADO LIVRE', 'MERCADOLIVRE', 'MERCADOPAGO', 'SHOPEE', 'AMAZON', 'ALIEXPRESS',
    'SHEIN', 'MAGAZINE LUIZA', 'MAGALU', 'AMERICANAS', 'CASAS BAHIA', 'PONTO FRIO',
    'RENNER', 'RIACHUELO', 'C&A', 'ZARA', 'CENTAURO', 'NIKE', 'ADIDAS', 'NETSHOES',
    'LEROY MERLIN', 'TELHANORTE', 'HAVAN', 'LOJA', 'PAG*', 'PAGSEGURO'], 'Compras'],

  [['IGREJA', 'DIZIMO', 'PAROQUIA', 'MINISTERIO', 'CONGREGACAO', 'ASSEMBLEIA DE DEUS',
    'BATISTA', 'PRESBITERIANA', 'OFERTA'], 'Dízimo'],

  [['FATURA CARTAO', 'PAGAMENTO DE FATURA', 'PAGTO FATURA', 'PAGAMENTO FATURA'], 'Cartão de Crédito'],

  [['TARIFA', 'ANUIDADE', 'IOF', 'JUROS', 'MULTA', 'TAXA ', 'CESTA DE SERVICOS',
    'PACOTE DE SERVICOS', 'MANUTENCAO DE CONTA', 'SEGURO'], 'Outros'],
]

const DICIONARIO_RECEITA: Array<[string[], string]> = [
  [['SALARIO', 'FOLHA DE PAGAMENTO', 'PAGTO SALARIO', 'REMUNERACAO', 'PRO LABORE',
    'PROLABORE', 'ADIANTAMENTO SALARIAL', '13 SALARIO', 'FERIAS'], 'Salário'],
  [['RENDIMENTO', 'JUROS SOBRE', 'CDB', 'TESOURO', 'LCI', 'LCA', 'DIVIDENDO',
    'JCP', 'RESGATE APLICACAO', 'POUPANCA'], 'Investimento'],
  [['FREELA', 'FREELANCE', 'NOTA FISCAL', 'PRESTACAO DE SERVICO', 'HONORARIO'], 'Freelance'],
  [['RESTITUICAO', 'REEMBOLSO', 'ESTORNO', 'DEVOLUCAO', 'CASHBACK'], 'Outros'],
]

// Palavras que todo extrato tem e que não dizem nada sobre a categoria.
// Ficam de fora do casamento por histórico, senão "COMPRA" casaria tudo
// com tudo.
const PALAVRAS_VAZIAS = new Set([
  'COMPRA', 'DEBITO', 'CREDITO', 'CARTAO', 'PIX', 'ENVIADO', 'RECEBIDO',
  'TRANSFERENCIA', 'TED', 'DOC', 'PAGAMENTO', 'PAGTO', 'SAQUE', 'DEPOSITO',
  'LANCAMENTO', 'AUTORIZADO', 'PARCELA', 'LTDA', 'ME', 'EIRELI', 'SA',
  'BRASIL', 'BRA', 'APP', 'ELO', 'VISA', 'MASTERCARD', 'CONTA', 'BANCO',
  'DIA', 'REF', 'NRO', 'NUM', 'DOCUMENTO',
])

function tokens(descricao: string): string[] {
  return normalizarDescricao(descricao)
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(' ')
    .filter(t => t.length >= 4 && !/^\d+$/.test(t) && !PALAVRAS_VAZIAS.has(t))
}

// ---------------------------------------------------------------------
// Conciliação: isso já está lançado?
// ---------------------------------------------------------------------

function mesmoValor(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005
}

function diasEntre(a: string, b: string): number {
  const ms = Math.abs(new Date(a + 'T12:00:00').getTime() - new Date(b + 'T12:00:00').getTime())
  return Math.round(ms / 86400000)
}

/**
 * Procura, entre os lançamentos que a família já tem no período, um que
 * seja a mesma transação do extrato.
 *
 * Três níveis, do mais forte para o mais fraco:
 *   FITID igual                      -> é a mesma transação, sem dúvida
 *   mesma data + mesmo valor + tipo  -> praticamente certo
 *   ±3 dias + mesmo valor + palavra em comum -> provável (banco lança D+1)
 */
export function acharDuplicata(
  t: TransacaoExtrato,
  existentes: LancamentoExistente[]
): { lancamento: LancamentoExistente; motivo: string } | null {
  if (t.fitid) {
    const porId = existentes.find(l => l.fitid && l.fitid === t.fitid)
    if (porId) {
      return { lancamento: porId, motivo: 'Mesmo identificador do banco (FITID)' }
    }
  }

  const candidatos = existentes.filter(
    l => l.tipo === t.tipo && mesmoValor(Number(l.valor), t.valor)
  )
  if (candidatos.length === 0) return null

  const exato = candidatos.find(l => l.data === t.data)
  if (exato) {
    return { lancamento: exato, motivo: 'Mesma data e mesmo valor, ao centavo' }
  }

  // O banco costuma registrar a compra um ou dois dias depois de ela
  // acontecer. Só aceitamos essa folga se algo na descrição bater, para
  // não casar duas compras iguais feitas em dias diferentes.
  const palavras = new Set(tokens(t.descricao))
  for (const l of candidatos) {
    const dist = diasEntre(l.data, t.data)
    if (dist > 3) continue

    const texto = `${l.categoria} ${l.descricao || ''}`
    const palavrasLanc = new Set(tokens(texto))
    const temPalavraEmComum = [...palavras].some(p => palavrasLanc.has(p))

    if (temPalavraEmComum) {
      return {
        lancamento: l,
        motivo: `Mesmo valor, ${dist} ${dist === 1 ? 'dia' : 'dias'} de diferença e descrição compatível`,
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------
// Categorização
// ---------------------------------------------------------------------

function porRegra(t: TransacaoExtrato, regras: Regra[]): Sugestao | null {
  const desc = normalizarDescricao(t.descricao)

  for (const r of regras) {
    if (r.tipo_lancamento !== t.tipo) continue
    const padrao = normalizarDescricao(r.padrao)
    const bate = r.comparacao === 'igual' ? desc === padrao : desc.includes(padrao)
    if (!bate) continue

    return {
      categoria: r.categoria,
      confianca: 100,
      origem: 'regra',
      membro: r.membro,
      dizimar: r.dizimar,
      motivo: `Sua regra: descrição contém "${r.padrao}"`,
    }
  }
  return null
}

function porHistorico(t: TransacaoExtrato, historico: LancamentoExistente[]): Sugestao | null {
  const palavras = tokens(t.descricao)
  if (palavras.length === 0) return null

  // Conta, por categoria, quantas palavras significativas batem com
  // lançamentos anteriores do mesmo tipo.
  const placar = new Map<string, { pontos: number; ocorrencias: number }>()

  for (const l of historico) {
    if (l.tipo !== t.tipo) continue
    const texto = `${l.descricao || ''} ${l.categoria}`
    const palavrasLanc = new Set(tokens(texto))
    if (palavrasLanc.size === 0) continue

    const comuns = palavras.filter(p => palavrasLanc.has(p)).length
    if (comuns === 0) continue

    const atual = placar.get(l.categoria) || { pontos: 0, ocorrencias: 0 }
    atual.pontos += comuns
    atual.ocorrencias += 1
    placar.set(l.categoria, atual)
  }

  if (placar.size === 0) return null

  const ordenado = [...placar.entries()].sort((a, b) => b[1].pontos - a[1].pontos)
  const [categoria, melhor] = ordenado[0]
  const segundo = ordenado[1]?.[1].pontos || 0

  // Confiança sobe com a repetição e cai quando outra categoria disputa.
  let confianca = 62
  confianca += Math.min(melhor.ocorrencias, 6) * 5          // até +30
  if (segundo === 0) confianca += 8                          // ninguém discorda
  else confianca -= Math.min(20, Math.round((segundo / melhor.pontos) * 25))

  confianca = Math.max(40, Math.min(96, confianca))

  return {
    categoria,
    confianca,
    origem: 'historico',
    membro: null,
    dizimar: null,
    motivo:
      melhor.ocorrencias === 1
        ? 'Você já lançou algo parecido nesta categoria'
        : `Você já lançou ${melhor.ocorrencias} vezes algo parecido em ${categoria}`,
  }
}

function porDicionario(t: TransacaoExtrato): Sugestao | null {
  const desc = normalizarDescricao(t.descricao)
  const tabela = t.tipo === 'receita' ? DICIONARIO_RECEITA : DICIONARIO_DESPESA

  for (const [padroes, categoria] of tabela) {
    const achou = padroes.find(p => desc.includes(p))
    if (achou) {
      return {
        categoria,
        confianca: 88,
        origem: 'dicionario',
        membro: null,
        dizimar: null,
        motivo: `"${achou.trim()}" é um estabelecimento conhecido de ${categoria}`,
      }
    }
  }
  return null
}

const SEM_PALPITE: Sugestao = {
  categoria: null,
  confianca: 0,
  origem: 'nenhuma',
  membro: null,
  dizimar: null,
  motivo: 'Estabelecimento novo — nunca vi esta descrição antes',
}

export function sugerirCategoria(
  t: TransacaoExtrato,
  regras: Regra[],
  historico: LancamentoExistente[]
): Sugestao {
  // Ordem de autoridade: o que o usuário ensinou vence o resto.
  const daRegra = porRegra(t, regras)
  if (daRegra) return daRegra

  const doHistorico = porHistorico(t, historico)
  const doDicionario = porDicionario(t)

  if (doHistorico && doDicionario) {
    // Concordando, a confiança sobe; discordando, o histórico do próprio
    // usuário manda, mas com confiança reduzida — vira pergunta.
    if (doHistorico.categoria === doDicionario.categoria) {
      return {
        ...doHistorico,
        confianca: Math.min(98, doHistorico.confianca + 10),
        motivo: `${doHistorico.motivo}, e o estabelecimento confirma`,
      }
    }
    return {
      ...doHistorico,
      confianca: Math.min(doHistorico.confianca, 70),
      motivo: `Seu histórico aponta ${doHistorico.categoria}, mas o estabelecimento parece ${doDicionario.categoria}`,
    }
  }

  return doHistorico || doDicionario || SEM_PALPITE
}

// ---------------------------------------------------------------------
// Passada completa
// ---------------------------------------------------------------------

/**
 * @param existentesNoPeriodo lançamentos com data perto do extrato — é
 *        contra estes que se procura duplicata.
 * @param historico lançamentos antigos da família, de qualquer período —
 *        é deles que o sistema aprende a categoria.
 */
export function conciliar(
  transacoes: TransacaoExtrato[],
  existentesNoPeriodo: LancamentoExistente[],
  historico: LancamentoExistente[],
  regras: Regra[]
): ItemConciliado[] {
  // Dentro do próprio arquivo pode haver repetição (extrato reexportado
  // com sobreposição de período). O que já foi visto nesta passada conta
  // como duplicata também.
  const vistos = new Set<string>()

  return transacoes.map(t => {
    const chave = t.fitid ? `f:${t.fitid}` : `d:${t.data}|${t.valor}|${normalizarDescricao(t.descricao)}`

    if (vistos.has(chave)) {
      return {
        transacao: t,
        situacao: 'duplicada' as const,
        duplicadoDe: null,
        motivoDuplicata: 'Linha repetida dentro do próprio arquivo',
        sugestao: SEM_PALPITE,
      }
    }
    vistos.add(chave)

    const dup = acharDuplicata(t, existentesNoPeriodo)
    if (dup) {
      return {
        transacao: t,
        situacao: 'duplicada' as const,
        duplicadoDe: dup.lancamento.id,
        motivoDuplicata: dup.motivo,
        sugestao: SEM_PALPITE,
      }
    }

    const sugestao = sugerirCategoria(t, regras, historico)

    return {
      transacao: t,
      situacao: (sugestao.confianca >= CORTE_CONFIANCA ? 'pronta' : 'duvida') as 'pronta' | 'duvida',
      duplicadoDe: null,
      motivoDuplicata: null,
      sugestao,
    }
  })
}

// ---------------------------------------------------------------------
// Virar regra
// ---------------------------------------------------------------------

/**
 * Extrai da descrição do extrato o trecho que vale a pena virar regra.
 * "PG *HORTIFRUTI CENTRAL 0291" -> "HORTIFRUTI CENTRAL"
 *
 * A ideia é pegar o nome do estabelecimento sem o lixo da operadora nem
 * o número da transação, que muda toda vez.
 */
export function sugerirPadraoDeRegra(descricao: string): string {
  const limpo = normalizarDescricao(descricao)
    .replace(/^(PG|PAG|PAGTO|COMPRA|DEBITO|CREDITO|PIX|TED|DOC)\s*\*?\s*/g, '')
    .replace(/\*/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')          // números de transação
    .replace(/\b(LTDA|ME|EIRELI|SA|S A)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // Duas ou três palavras já identificam o estabelecimento sem engessar.
  const partes = limpo.split(' ').filter(p => p.length >= 3)
  return partes.slice(0, 3).join(' ') || limpo || normalizarDescricao(descricao)
}
