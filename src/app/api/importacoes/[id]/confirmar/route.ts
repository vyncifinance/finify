// app/api/importacoes/[id]/confirmar/route.ts
//
// Cria de fato os lançamentos escolhidos na revisão e, se o usuário
// pediu, grava as regras que ele ensinou durante a conciliação.
//
// Ponto sensível deste arquivo: `fatura_paga`. O CLAUDE.md registra que
// o pior bug do projeto nasceu de uma tela somar lançamento de cartão
// que ainda não foi pago. A regra que as outras telas usam para somar é
// `tipo === 'receita' || fatura_paga !== false`. Então:
//
//   conta corrente  -> o dinheiro já saiu   -> fatura_paga = true
//   cartão crédito  -> entra na fatura      -> fatura_paga = false
//   sem conta       -> trata como à vista   -> fatura_paga = true
//
// Errar isso aqui infla ou esvazia o card de Despesas do Dashboard.

import { NextResponse } from 'next/server'
import { autenticar } from '@/lib/api-auth'
import { normalizarDescricao } from '@/lib/extrato-parser'

export const dynamic = 'force-dynamic'

type ItemEscolhido = {
  id: string
  acao: 'lancar' | 'ignorar'
  categoria?: string
  membro?: string
  dizimar?: boolean
}

type RegraNova = {
  padrao: string
  categoria: string
  tipo_lancamento: 'receita' | 'despesa'
  membro?: string | null
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const sessao = await autenticar()
  if (!sessao) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const { id: importacaoId } = await params

  let corpo: { itens?: ItemEscolhido[]; regras?: RegraNova[] }
  try {
    corpo = await req.json()
  } catch {
    return NextResponse.json({ error: 'Corpo da requisição inválido.' }, { status: 400 })
  }

  const escolhas = corpo.itens || []
  if (escolhas.length === 0) {
    return NextResponse.json({ error: 'Nenhuma transação foi selecionada.' }, { status: 400 })
  }

  // -----------------------------------------------------------------
  // 1. A importação é mesmo desta família?
  // -----------------------------------------------------------------
  const { data: importacao } = await sessao.admin
    .from('importacoes')
    .select('*')
    .eq('id', importacaoId)
    .eq('familia_id', sessao.familiaId)
    .single()

  if (!importacao) {
    return NextResponse.json({ error: 'Importação não encontrada.' }, { status: 404 })
  }

  // -----------------------------------------------------------------
  // 2. Tipo da conta decide fatura_paga
  // -----------------------------------------------------------------
  let ehCartao = false
  if (importacao.conta_id) {
    const { data: conta } = await sessao.admin
      .from('contas')
      .select('tipo')
      .eq('id', importacao.conta_id)
      .single()
    ehCartao = conta?.tipo === 'cartao_credito'
  }

  // -----------------------------------------------------------------
  // 3. Itens que o usuário mandou lançar
  // -----------------------------------------------------------------
  const paraLancar = escolhas.filter(e => e.acao === 'lancar')
  const paraIgnorar = escolhas.filter(e => e.acao === 'ignorar')

  const { data: itens, error: erroItens } = await sessao.admin
    .from('importacao_itens')
    .select('*')
    .eq('importacao_id', importacaoId)
    .eq('familia_id', sessao.familiaId)
    .in('id', escolhas.map(e => e.id))

  if (erroItens || !itens) {
    console.error('[confirmar] itens:', erroItens)
    return NextResponse.json({ error: 'Não foi possível carregar as transações.' }, { status: 500 })
  }

  const porId = new Map(itens.map(i => [i.id, i]))
  const inserts: Record<string, unknown>[] = []
  const ordem: string[] = []

  for (const escolha of paraLancar) {
    const item = porId.get(escolha.id)
    if (!item) continue
    // Já lançado numa tentativa anterior: não duplica.
    if (item.situacao === 'lancada' || item.lancamento_id) continue

    const categoria = escolha.categoria || item.categoria_sugerida
    if (!categoria) continue // sem categoria não vira lançamento

    const ehReceita = item.tipo === 'receita'

    inserts.push({
      familia_id: sessao.familiaId,
      user_id: sessao.userId,
      empresa_id: importacao.empresa_id,
      conta_id: importacao.conta_id,
      tipo: item.tipo,
      valor: item.valor,
      categoria,
      membro: escolha.membro || item.membro || sessao.nome,
      data: item.data,
      hora: '12:00',
      // Receita dizima por padrão (regra do projeto); despesa nunca.
      dizimar: ehReceita ? (escolha.dizimar ?? true) : false,
      // Despesa de cartão só conta quando a fatura for paga.
      fatura_paga: ehReceita ? true : !ehCartao,
      // A descrição crua do banco vira a observação do lançamento.
      descricao: item.descricao_original,
      origem: 'importacao',
      fitid: item.fitid,
      importacao_id: importacaoId,
    })
    ordem.push(item.id)
  }

  // -----------------------------------------------------------------
  // 4. Criar os lançamentos
  // -----------------------------------------------------------------
  let criados: { id: string }[] = []

  if (inserts.length > 0) {
    const { data, error } = await sessao.admin
      .from('lancamentos')
      .insert(inserts)
      .select('id')

    if (error) {
      console.error('[confirmar] insert lancamentos:', error)
      // 23505 = unique_violation: o índice parcial (familia_id, fitid)
      // barrou uma transação que já tinha sido importada antes.
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Algumas transações já tinham sido importadas antes. Recarregue a página para ver a conciliação atualizada.' },
          { status: 409 }
        )
      }
      return NextResponse.json({ error: 'Não foi possível criar os lançamentos.' }, { status: 500 })
    }
    criados = data || []
  }

  // -----------------------------------------------------------------
  // 5. Marcar os itens
  // -----------------------------------------------------------------
  await Promise.all(
    ordem.map((itemId, idx) =>
      sessao.admin
        .from('importacao_itens')
        .update({
          situacao: 'lancada',
          lancamento_id: criados[idx]?.id || null,
          categoria_final: inserts[idx].categoria as string,
          membro: inserts[idx].membro as string,
        })
        .eq('id', itemId)
    )
  )

  if (paraIgnorar.length > 0) {
    await sessao.admin
      .from('importacao_itens')
      .update({ situacao: 'ignorada' })
      .in('id', paraIgnorar.map(e => e.id))
      .eq('importacao_id', importacaoId)
  }

  // -----------------------------------------------------------------
  // 6. Regras que o usuário ensinou
  // -----------------------------------------------------------------
  const regrasNovas = (corpo.regras || [])
    .filter(r => r.padrao && r.padrao.trim().length >= 3 && r.categoria)
    .map(r => ({
      familia_id: sessao.familiaId,
      empresa_id: importacao.empresa_id,
      user_id: sessao.userId,
      padrao: normalizarDescricao(r.padrao),
      comparacao: 'contem',
      categoria: r.categoria,
      tipo_lancamento: r.tipo_lancamento || 'despesa',
      membro: r.membro || null,
      criada_de_importacao_id: importacaoId,
      ativa: true,
    }))

  let regrasCriadas = 0
  if (regrasNovas.length > 0) {
    // onConflict no índice único: reensinar a mesma regra não quebra nada.
    const { data, error } = await sessao.admin
      .from('regras_categorizacao')
      .upsert(regrasNovas, { onConflict: 'familia_id,padrao,tipo_lancamento', ignoreDuplicates: true })
      .select('id')
    if (error) console.error('[confirmar] regras:', error)
    else regrasCriadas = data?.length || 0
  }

  // -----------------------------------------------------------------
  // 7. Fechar a importação se não sobrou nada
  // -----------------------------------------------------------------
  const { count: pendentes } = await sessao.admin
    .from('importacao_itens')
    .select('id', { count: 'exact', head: true })
    .eq('importacao_id', importacaoId)
    .in('situacao', ['pronta', 'duvida'])

  const concluida = (pendentes || 0) === 0

  await sessao.admin
    .from('importacoes')
    .update({
      total_lancadas: (importacao.total_lancadas || 0) + criados.length,
      status: concluida ? 'concluida' : 'revisando',
      concluida_em: concluida ? new Date().toISOString() : null,
    })
    .eq('id', importacaoId)

  return NextResponse.json({
    lancados: criados.length,
    ignorados: paraIgnorar.length,
    regrasCriadas,
    concluida,
    pendentes: pendentes || 0,
  })
}
