// app/api/importacoes/route.ts
//
// GET  — histórico de importações da família.
// POST — recebe o arquivo do extrato, lê, concilia e devolve o que
//        encontrou. NÃO cria lançamento nenhum: só prepara a revisão.
//        Lançar é a rota /confirmar, depois que o usuário conferiu.

import { NextResponse } from 'next/server'
import { autenticar, deslocarData } from '@/lib/api-auth'
import { decodificarArquivo, lerExtrato, ExtratoInvalidoError } from '@/lib/extrato-parser'
import { conciliar, type LancamentoExistente, type Regra } from '@/lib/categorizador'

export const dynamic = 'force-dynamic'

const TAMANHO_MAXIMO = 20 * 1024 * 1024 // 20 MB
// Quantos lançamentos antigos alimentam o aprendizado. O suficiente para
// reconhecer os estabelecimentos recorrentes sem pesar a requisição.
const HISTORICO_LIMITE = 400

export async function GET() {
  const sessao = await autenticar()
  if (!sessao) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const { data, error } = await sessao.admin
    .from('importacoes')
    .select('*')
    .eq('familia_id', sessao.familiaId)
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    console.error('[importacoes] GET:', error)
    return NextResponse.json({ error: 'Não foi possível carregar o histórico.' }, { status: 500 })
  }

  return NextResponse.json({ importacoes: data || [] })
}

export async function POST(req: Request) {
  const sessao = await autenticar()
  if (!sessao) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  // -----------------------------------------------------------------
  // 1. Arquivo
  // -----------------------------------------------------------------
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: 'Envio inválido. Tente anexar o arquivo de novo.' }, { status: 400 })
  }

  const arquivo = form.get('arquivo')
  if (!(arquivo instanceof File)) {
    return NextResponse.json({ error: 'Nenhum arquivo foi enviado.' }, { status: 400 })
  }
  if (arquivo.size === 0) {
    return NextResponse.json({ error: 'O arquivo está vazio.' }, { status: 400 })
  }
  if (arquivo.size > TAMANHO_MAXIMO) {
    return NextResponse.json({ error: 'O arquivo passa de 20 MB. Exporte um período menor.' }, { status: 400 })
  }

  const contaId   = (form.get('conta_id')   as string) || null
  const empresaId = (form.get('empresa_id') as string) || null

  // -----------------------------------------------------------------
  // 2. Ler o extrato
  // -----------------------------------------------------------------
  let extrato
  try {
    const texto = decodificarArquivo(await arquivo.arrayBuffer())
    extrato = lerExtrato(texto, arquivo.name)
  } catch (e) {
    if (e instanceof ExtratoInvalidoError) {
      return NextResponse.json({ error: e.message }, { status: 422 })
    }
    console.error('[importacoes] parse:', e)
    return NextResponse.json({ error: 'Não consegui ler este arquivo.' }, { status: 422 })
  }

  const inicio = extrato.periodoInicio!
  const fim    = extrato.periodoFim!

  // -----------------------------------------------------------------
  // 3. Contexto: o que a família já tem
  // -----------------------------------------------------------------
  // Duas listas com finalidades diferentes:
  //   - noPeriodo: janela do extrato com folga de 5 dias, para achar duplicata
  //   - historico: os últimos lançamentos, de qualquer data, para aprender categoria
  const colunas = 'id, data, valor, tipo, categoria, descricao, fitid'

  const consultaBase = () => {
    let q = sessao.admin.from('lancamentos').select(colunas).eq('familia_id', sessao.familiaId)
    // O contexto Pessoal não pode enxergar lançamento de empresa e vice-versa,
    // senão a conciliação acusa duplicata entre contextos diferentes.
    q = empresaId ? q.eq('empresa_id', empresaId) : q.is('empresa_id', null)
    return q
  }

  const [resPeriodo, resHistorico, resRegras] = await Promise.all([
    consultaBase()
      .gte('data', deslocarData(inicio, -5))
      .lte('data', deslocarData(fim, 5)),
    consultaBase()
      .order('data', { ascending: false })
      .limit(HISTORICO_LIMITE),
    sessao.admin
      .from('regras_categorizacao')
      .select('id, padrao, comparacao, categoria, tipo_lancamento, membro, dizimar')
      .eq('familia_id', sessao.familiaId)
      .eq('ativa', true),
  ])

  if (resPeriodo.error || resHistorico.error || resRegras.error) {
    console.error('[importacoes] contexto:', resPeriodo.error || resHistorico.error || resRegras.error)
    return NextResponse.json({ error: 'Não foi possível consultar seus lançamentos.' }, { status: 500 })
  }

  const noPeriodo = (resPeriodo.data   || []) as LancamentoExistente[]
  const historico = (resHistorico.data || []) as LancamentoExistente[]
  const regras    = (resRegras.data    || []) as Regra[]

  // -----------------------------------------------------------------
  // 4. Conciliar
  // -----------------------------------------------------------------
  const itens = conciliar(extrato.transacoes, noPeriodo, historico, regras)

  const totais = {
    transacoes: itens.length,
    duplicadas: itens.filter(i => i.situacao === 'duplicada').length,
    prontas:    itens.filter(i => i.situacao === 'pronta').length,
    duvidas:    itens.filter(i => i.situacao === 'duvida').length,
  }

  // -----------------------------------------------------------------
  // 5. Gravar a importação e seus itens
  // -----------------------------------------------------------------
  const { data: importacao, error: erroImp } = await sessao.admin
    .from('importacoes')
    .insert({
      familia_id: sessao.familiaId,
      empresa_id: empresaId,
      conta_id: contaId,
      user_id: sessao.userId,
      arquivo_nome: arquivo.name,
      formato: extrato.formato,
      banco: extrato.banco,
      periodo_inicio: inicio,
      periodo_fim: fim,
      total_transacoes: totais.transacoes,
      total_duplicadas: totais.duplicadas,
      total_prontas: totais.prontas,
      total_duvidas: totais.duvidas,
      status: 'revisando',
    })
    .select()
    .single()

  if (erroImp || !importacao) {
    console.error('[importacoes] insert importacao:', erroImp)
    return NextResponse.json({ error: 'Não foi possível registrar a importação.' }, { status: 500 })
  }

  const linhas = itens.map(i => ({
    importacao_id: importacao.id,
    familia_id: sessao.familiaId,
    fitid: i.transacao.fitid,
    data: i.transacao.data,
    valor: i.transacao.valor,
    tipo: i.transacao.tipo,
    descricao_original: i.transacao.descricao,
    categoria_sugerida: i.sugestao.categoria,
    confianca: i.sugestao.confianca,
    origem_sugestao: i.sugestao.origem,
    situacao: i.situacao,
    lancamento_duplicado_id: i.duplicadoDe,
    membro: i.sugestao.membro || sessao.nome,
  }))

  const { data: itensGravados, error: erroItens } = await sessao.admin
    .from('importacao_itens')
    .insert(linhas)
    .select()

  if (erroItens) {
    console.error('[importacoes] insert itens:', erroItens)
    // Não deixa importação órfã na tela de histórico.
    await sessao.admin.from('importacoes').delete().eq('id', importacao.id)
    return NextResponse.json({ error: 'Não foi possível salvar as transações lidas.' }, { status: 500 })
  }

  // Os motivos em texto não vão para o banco — são explicação de tela.
  // Devolvemos junto para o usuário entender cada decisão nesta sessão.
  const motivos: Record<string, string> = {}
  itens.forEach((i, idx) => {
    const gravado = itensGravados?.[idx]
    if (gravado) motivos[gravado.id] = i.motivoDuplicata || i.sugestao.motivo
  })

  return NextResponse.json({
    importacao,
    itens: itensGravados || [],
    motivos,
    totais,
  })
}
