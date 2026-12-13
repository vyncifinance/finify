// /api/cadastro — criação de conta pelo servidor.
//
// Por que esta rota existe: o cadastro era feito inteiro pelo navegador
// (supabase.auth.signUp + insert em familias + select por codigo_convite).
// Isso só funcionava porque a tabela `familias` tinha uma policy de SELECT
// pública — que vazava TODOS os códigos de convite para qualquer pessoa com
// a anon key, que está no bundle. Fechada aquela policy, o cadastro precisa
// passar por aqui, com service role.
//
// A rota NÃO cria sessão. Ela cria o usuário e devolve ok; quem loga é o
// cliente, com signInWithPassword logo depois. Isso funciona mesmo com
// "Allow new users to sign up" desligado no Supabase, porque login e
// cadastro são permissões diferentes.

import { createAdminClient } from '@/lib/supabase-admin'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Trial de 34 dias, não 30.
//
// O número vem do ciclo do produto, não de estética: fatura de cartão só
// vira despesa quando é paga, dízimo é calculado sobre as receitas do mês,
// e o comparativo entre meses precisa de dois meses. Nada disso existe
// antes de um mês fechar. Com 30 dias, quem se cadastra dia 28 chega ao dia
// 27 seguinte e pode não ver nenhum fechamento. Com 34, quem entra em
// qualquer dia do mês atravessa pelo menos um. É o mesmo motivo pelo qual o
// YNAB usa 34 e não 30.
const TRIAL_DIAS = 34

type Corpo = {
  nome?: string
  email?: string
  senha?: string
  modo?: 'criar' | 'entrar'
  nomeFamilia?: string
  codigoConvite?: string
  saldoInicial?: string
}

function gerarCodigo(nomeFamilia: string): string {
  const prefixo = nomeFamilia.trim().substring(0, 3).toUpperCase().replace(/\s/g, 'X')
  const numero  = Math.floor(1000 + Math.random() * 9000)
  return `${prefixo}-${numero}`
}

function emDias(dias: number): string {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  return d.toISOString().slice(0, 10)
}

function erro(mensagem: string, status = 400) {
  return NextResponse.json({ error: mensagem }, { status })
}

export async function POST(req: Request) {
  let body: Corpo
  try {
    body = await req.json()
  } catch {
    return erro('Requisição inválida.')
  }

  const nome  = (body.nome  || '').trim()
  const email = (body.email || '').trim().toLowerCase()
  const senha = body.senha || ''
  const modo  = body.modo === 'entrar' ? 'entrar' : 'criar'
  const nomeFamilia   = (body.nomeFamilia   || '').trim()
  const codigoConvite = (body.codigoConvite || '').trim().toUpperCase()

  // Validação repetida de propósito: a do cliente é conveniência, esta é a
  // que vale. A rota é pública e recebe o que mandarem.
  if (!nome)            return erro('Digite seu nome.')
  if (!email.includes('@')) return erro('Digite um e-mail válido.')
  if (senha.length < 6) return erro('A senha deve ter pelo menos 6 caracteres.')
  if (modo === 'criar'  && !nomeFamilia)   return erro('Digite o nome da família.')
  if (modo === 'entrar' && !codigoConvite) return erro('Digite o código de convite.')

  const admin = createAdminClient()

  // ── 1. Resolver a família ANTES de criar o usuário ───────────────────
  // Código inválido é o erro mais comum do fluxo "entrar". Descobrir isso
  // depois de criar o usuário deixaria um usuário órfão no auth a cada
  // tentativa errada.
  let familiaId: string
  let familiaNova = false

  if (modo === 'entrar') {
    const { data: familia } = await admin
      .from('familias').select('id')
      .eq('codigo_convite', codigoConvite)
      .maybeSingle()

    if (!familia) {
      return erro('Código de convite inválido. Confira com o administrador da família.')
    }
    familiaId = familia.id
  } else {
    // Código precisa ser único. Em 9000 combinações por prefixo, colisão é
    // rara mas acontece — e o insert falharia com erro de constraint, que o
    // usuário leria como "erro ao criar família".
    let codigo = ''
    for (let tentativa = 0; tentativa < 8; tentativa++) {
      const candidato = gerarCodigo(nomeFamilia)
      const { data: existe } = await admin
        .from('familias').select('id').eq('codigo_convite', candidato).maybeSingle()
      if (!existe) { codigo = candidato; break }
    }
    if (!codigo) return erro('Não foi possível gerar um código para a família. Tente outro nome.', 500)

    const { data: familia, error: eFam } = await admin
      .from('familias')
      .insert({ nome: nomeFamilia, codigo_convite: codigo })
      .select('id').single()

    if (eFam || !familia) {
      console.error('[cadastro] erro ao criar familia:', eFam)
      return erro('Erro ao criar a família. Tente novamente.', 500)
    }
    familiaId = familia.id
    familiaNova = true
  }

  // ── 2. Criar o usuário ────────────────────────────────────────────────
  // email_confirm: true porque o fluxo atual leva direto ao dashboard —
  // não existe tela de "confirme seu e-mail". Mudar isso é decisão de
  // produto, não detalhe técnico.
  const { data: criado, error: eUser } = await admin.auth.admin.createUser({
    email,
    password: senha,
    email_confirm: true,
    user_metadata: { nome },
  })

  if (eUser || !criado?.user) {
    // Família recém-criada vira lixo se o usuário não nasceu. Desfaz.
    if (familiaNova) await admin.from('familias').delete().eq('id', familiaId)

    const msg = (eUser?.message || '').toLowerCase()
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
      return erro('Este e-mail já tem conta no Finify. Faça login.', 409)
    }
    console.error('[cadastro] erro ao criar usuario:', eUser)
    return erro('Erro ao criar a conta. Tente novamente.', 500)
  }

  const userId = criado.user.id

  // ── 3. Perfil ─────────────────────────────────────────────────────────
  // `role` fica de fora: o default do banco é 'membro' e o cliente não tem
  // grant nessa coluna. Quem promove admin é você, pelo SQL.
  const { error: eProfile } = await admin
    .from('profiles')
    .upsert({ id: userId, nome, email, familia_id: familiaId })

  if (eProfile) {
    console.error('[cadastro] erro ao criar profile:', eProfile)
    await admin.auth.admin.deleteUser(userId)
    if (familiaNova) await admin.from('familias').delete().eq('id', familiaId)
    return erro('Erro ao salvar o perfil. Tente novamente.', 500)
  }

  // ── 4. Acesso: trial de 34 dias só para família nova ───────────────────
  // Quem entra por convite herda o acesso da família — não ganha trial
  // próprio, senão cada membro novo esticaria o prazo da casa inteira.
  if (familiaNova) {
    const { error: eAcesso } = await admin.from('acessos').insert({
      familia_id: familiaId,
      origem: 'trial',
      inicio: new Date().toISOString().slice(0, 10),
      fim: emDias(TRIAL_DIAS),
      observacao: `Trial de ${TRIAL_DIAS} dias (cadastro por autoatendimento)`,
    })
    // Falhar aqui é grave: a família nasce sem acesso e cai direto em
    // /renovar. Desfaz tudo, é melhor o usuário tentar de novo.
    if (eAcesso) {
      console.error('[cadastro] erro ao criar acesso:', eAcesso)
      await admin.auth.admin.deleteUser(userId)
      await admin.from('familias').delete().eq('id', familiaId)
      return erro('Erro ao liberar o acesso. Tente novamente.', 500)
    }
  }

  // ── 5. Conta corrente ─────────────────────────────────────────────────
  // Toda família nasce com uma conta corrente, nem que seja com saldo zero.
  // Sem ela o usuário trava em coisas que não parecem ter relação com conta
  // nenhuma: "Pagar fatura" recusa, o comparativo de saldo não aparece e
  // nada vem pré-selecionado em "Pago com".
  //
  // Quem entra por convite cai numa família que provavelmente já tem a dela,
  // por isso só cria se ainda não existir.
  const saldoTexto = (body.saldoInicial || '').trim()
  const saldo = saldoTexto
    ? parseFloat(saldoTexto.replace(/\./g, '').replace(',', '.'))
    : 0

  const { data: contaExistente } = await admin
    .from('contas').select('id')
    .eq('familia_id', familiaId).eq('tipo', 'corrente').is('empresa_id', null)
    .maybeSingle()

  if (!contaExistente) {
    const { error: eConta } = await admin.from('contas').insert({
      familia_id: familiaId,
      nome: 'Conta Corrente',
      tipo: 'corrente',
      saldo_inicial: !isNaN(saldo) && saldo > 0 ? saldo : 0,
      // Marco: a partir desta data o saldo anda sozinho. Sem a data,
      // lançamentos antigos seriam descontados de novo de um saldo que já
      // os considerava.
      data_referencia: new Date().toISOString().split('T')[0],
    })
    // Falhar aqui NÃO desfaz o cadastro: a conta pode ser criada depois em
    // Movimentos. Mas registra, porque é sintoma de RLS faltando.
    if (eConta) console.error('[cadastro] erro ao criar conta corrente:', eConta)
  }

  return NextResponse.json({ ok: true, familiaNova, trialDias: familiaNova ? TRIAL_DIAS : null })
}
