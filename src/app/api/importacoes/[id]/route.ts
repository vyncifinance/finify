// app/api/importacoes/[id]/route.ts
//
// GET    — retoma uma importação que ficou pela metade.
// DELETE — desfaz: apaga os lançamentos que vieram deste arquivo e
//          marca a importação como cancelada.

import { NextResponse } from 'next/server'
import { autenticar } from '@/lib/api-auth'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const sessao = await autenticar()
  if (!sessao) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const { id } = await params

  const { data: importacao } = await sessao.admin
    .from('importacoes')
    .select('*')
    .eq('id', id)
    .eq('familia_id', sessao.familiaId)
    .single()

  if (!importacao) {
    return NextResponse.json({ error: 'Importação não encontrada.' }, { status: 404 })
  }

  const { data: itens } = await sessao.admin
    .from('importacao_itens')
    .select('*')
    .eq('importacao_id', id)
    .order('data', { ascending: false })

  return NextResponse.json({ importacao, itens: itens || [] })
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const sessao = await autenticar()
  if (!sessao) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const { id } = await params

  const { data: importacao } = await sessao.admin
    .from('importacoes')
    .select('id')
    .eq('id', id)
    .eq('familia_id', sessao.familiaId)
    .single()

  if (!importacao) {
    return NextResponse.json({ error: 'Importação não encontrada.' }, { status: 404 })
  }

  // Só saem os lançamentos criados por esta importação. Qualquer coisa
  // que o usuário tenha digitado à mão fica onde está — por isso o
  // filtro por importacao_id e não por período.
  const { data: apagados, error } = await sessao.admin
    .from('lancamentos')
    .delete()
    .eq('familia_id', sessao.familiaId)
    .eq('importacao_id', id)
    .select('id')

  if (error) {
    console.error('[importacoes] DELETE:', error)
    return NextResponse.json({ error: 'Não foi possível desfazer a importação.' }, { status: 500 })
  }

  await sessao.admin
    .from('importacao_itens')
    .update({ situacao: 'ignorada', lancamento_id: null })
    .eq('importacao_id', id)

  await sessao.admin
    .from('importacoes')
    .update({ status: 'cancelada', total_lancadas: 0, concluida_em: null })
    .eq('id', id)

  return NextResponse.json({ apagados: apagados?.length || 0 })
}
