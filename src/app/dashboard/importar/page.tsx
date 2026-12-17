'use client'

export const dynamic = 'force-dynamic'

// app/dashboard/importar/page.tsx
// Importação de extrato bancário: upload -> leitura -> conciliação -> lançamento.
//
// A tela não calcula nada sozinha. Quem lê o arquivo, acha duplicata e
// sugere categoria é o servidor (lib/extrato-parser + lib/categorizador,
// via /api/importacoes). Aqui é só revisão e decisão do usuário.

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { lerContexto } from '@/lib/contexto'
import {
  FileUp, Check, AlertCircle, Copy, Loader2, ArrowRight, ArrowLeft,
  UtensilsCrossed, Home, Car, Smile, Heart, BookOpen, ShoppingBag,
  CreditCard, Church, MoreHorizontal, Briefcase, DollarSign, Laptop,
  TrendingUp, Sparkles, Undo2, HandCoins,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

// ─── tokens da paleta oficial (CLAUDE.md) ────────────────────────────
const VERDE_ESCURO = '#0B3B2E'
const VERDE_MEDIO  = '#145A45'
const VERDE_VIVO   = '#2FB36A'
const TEXTO        = '#0F172A'
const SECUNDARIO   = '#6B7280'
const MUTED        = '#94A3B8'
const BORDA        = '#E5E7EB'
const BORDA_SUTIL  = '#ECEFF3'
const FUNDO        = '#F7F9FB'
const WARNING      = '#B7791F'
const WARNING_BG   = '#FFFBEB'

const CATEGORIAS_DESPESA = ['Alimentação','Moradia','Transporte','Lazer','Saúde','Educação','Compras','Cartão de Crédito','Dízimo','Outros']
const CATEGORIAS_RECEITA = ['Salário','Renda Extra','Freelance','Investimento','Outros']

const ICONES_CAT: Record<string, LucideIcon> = {
  'Alimentação': UtensilsCrossed, 'Moradia': Home, 'Transporte': Car, 'Lazer': Smile,
  'Saúde': Heart, 'Educação': BookOpen, 'Compras': ShoppingBag, 'Dízimo': Church,
  'Cartão de Crédito': CreditCard, 'Empréstimos e financiamentos': HandCoins, 'Outros': MoreHorizontal,
  'Salário': Briefcase, 'Renda Extra': DollarSign, 'Freelance': Laptop, 'Investimento': TrendingUp,
}

type Item = {
  id: string
  data: string
  valor: number | string
  tipo: 'receita' | 'despesa'
  descricao_original: string
  categoria_sugerida: string | null
  confianca: number
  origem_sugestao: string
  situacao: 'duplicada' | 'pronta' | 'duvida' | 'lancada' | 'ignorada'
  membro: string | null
}

type Conta = { id: string; nome: string; tipo: string }

type Importacao = {
  id: string
  arquivo_nome: string
  total_transacoes: number
  periodo_inicio: string | null
  periodo_fim: string | null
}

function fmt(v: number | string) {
  return `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function diaMes(iso: string) {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

function corDaConfianca(c: number) {
  if (c >= 95) return VERDE_VIVO
  if (c >= 85) return VERDE_MEDIO
  return '#F59E0B'
}

// Definidos fora do componente de página de propósito: declarados dentro,
// o React os trata como componentes novos a cada render e remonta a
// subárvore inteira — o que faz o select perder o foco no meio da edição.
function Cartao({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{
      backgroundColor: '#fff', border: `1px solid ${BORDA_SUTIL}`, borderRadius: '18px',
      boxShadow: '0 4px 6px rgba(0,0,0,0.02), 0 12px 40px rgba(0,0,0,0.04)', ...style,
    }}>{children}</div>
  )
}

function Rotulo({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: SECUNDARIO, margin: 0 }}>
      {children}
    </p>
  )
}

export default function ImportarPage() {
  const inputRef = useRef<HTMLInputElement>(null)

  const [etapa, setEtapa] = useState<'upload' | 'processando' | 'revisao' | 'concluido'>('upload')
  const [erro, setErro]   = useState('')

  const [contas, setContas]   = useState<Conta[]>([])
  const [contaId, setContaId] = useState('')
  const [membros, setMembros] = useState<string[]>([])
  const [meuNome, setMeuNome] = useState('')
  const [arrastando, setArrastando] = useState(false)

  const [importacao, setImportacao] = useState<Importacao | null>(null)
  const [itens, setItens]           = useState<Item[]>([])
  const [motivos, setMotivos]       = useState<Record<string, string>>({})

  const [aba, setAba] = useState<'prontas' | 'duvidas' | 'duplicadas'>('prontas')
  const [desmarcados, setDesmarcados] = useState<Set<string>>(new Set())
  const [edicoes, setEdicoes]   = useState<Record<string, { categoria?: string; membro?: string }>>({})
  const [criarRegra, setCriarRegra] = useState<Record<string, boolean>>({})
  const [indiceDuvida, setIndiceDuvida] = useState(0)

  const [salvando, setSalvando]   = useState(false)
  const [resultado, setResultado] = useState<{ lancados: number; ignorados: number; regrasCriadas: number } | null>(null)

  // ─── carga inicial ──────────────────────────────────────────────
  useEffect(() => {
    async function iniciar() {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.user) return

      const { data: profile } = await supabase
        .from('profiles').select('nome, familia_id').eq('id', session.user.id).single()
      if (!profile?.familia_id) return
      setMeuNome(profile.nome || '')

      const ctx = lerContexto()
      let q = supabase.from('contas').select('id, nome, tipo').eq('familia_id', profile.familia_id)
      q = ctx.tipo === 'empresa' && ctx.empresaId ? q.eq('empresa_id', ctx.empresaId) : q.is('empresa_id', null)
      const { data: contasData } = await q
      if (contasData) setContas(contasData as Conta[])

      const { data: membrosData } = await supabase
        .from('profiles').select('nome').eq('familia_id', profile.familia_id)
      if (membrosData) setMembros(membrosData.map((m: { nome: string | null }) => m.nome).filter((n): n is string => !!n))
    }
    iniciar()
  }, [])

  // ─── enviar arquivo ─────────────────────────────────────────────
  async function enviar(arquivo: File) {
    setErro('')
    setEtapa('processando')

    const ctx = lerContexto()
    const form = new FormData()
    form.append('arquivo', arquivo)
    if (contaId) form.append('conta_id', contaId)
    if (ctx.tipo === 'empresa' && ctx.empresaId) form.append('empresa_id', ctx.empresaId)

    try {
      const resp = await fetch('/api/importacoes', { method: 'POST', body: form })
      const json = await resp.json()

      if (!resp.ok) {
        setErro(json.error || 'Não foi possível ler o arquivo.')
        setEtapa('upload')
        return
      }

      setImportacao(json.importacao)
      setItens(json.itens || [])
      setMotivos(json.motivos || {})
      setAba((json.totais?.prontas || 0) > 0 ? 'prontas' : 'duvidas')
      setEtapa('revisao')
    } catch {
      setErro('Falha de conexão ao enviar o arquivo.')
      setEtapa('upload')
    }
  }

  function escolherArquivo(lista: FileList | null) {
    const arquivo = lista?.[0]
    if (arquivo) enviar(arquivo)
  }

  // ─── listas derivadas ───────────────────────────────────────────
  const prontas    = itens.filter(i => i.situacao === 'pronta')
  const duvidas    = itens.filter(i => i.situacao === 'duvida')
  const duplicadas = itens.filter(i => i.situacao === 'duplicada')

  const prontasSelecionadas = prontas.filter(i => !desmarcados.has(i.id))

  const categoriaDe = (i: Item) => edicoes[i.id]?.categoria ?? i.categoria_sugerida ?? ''
  const membroDe    = (i: Item) => edicoes[i.id]?.membro ?? i.membro ?? meuNome

  function editar(id: string, campo: 'categoria' | 'membro', valor: string) {
    setEdicoes(prev => ({ ...prev, [id]: { ...prev[id], [campo]: valor } }))
  }

  function alternar(id: string) {
    setDesmarcados(prev => {
      const novo = new Set(prev)
      if (novo.has(id)) novo.delete(id); else novo.add(id)
      return novo
    })
  }

  const duvidaAtual = duvidas[indiceDuvida]
  const duvidasResolvidas = duvidas.filter(i => categoriaDe(i)).length

  // ─── confirmar ──────────────────────────────────────────────────
  async function confirmar() {
    if (!importacao) return
    setSalvando(true)
    setErro('')

    const escolhas = [
      ...prontas.map(i => ({
        id: i.id,
        acao: desmarcados.has(i.id) ? ('ignorar' as const) : ('lancar' as const),
        categoria: categoriaDe(i),
        membro: membroDe(i),
      })),
      ...duvidas.map(i => ({
        id: i.id,
        acao: categoriaDe(i) ? ('lancar' as const) : ('ignorar' as const),
        categoria: categoriaDe(i),
        membro: membroDe(i),
      })),
    ]

    const regras = itens
      .filter(i => criarRegra[i.id] && categoriaDe(i))
      .map(i => ({
        padrao: i.descricao_original,
        categoria: categoriaDe(i),
        tipo_lancamento: i.tipo,
        membro: membroDe(i),
      }))

    try {
      const resp = await fetch(`/api/importacoes/${importacao.id}/confirmar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itens: escolhas, regras }),
      })
      const json = await resp.json()
      setSalvando(false)

      if (!resp.ok) { setErro(json.error || 'Não foi possível lançar.'); return }

      setResultado({ lancados: json.lancados, ignorados: json.ignorados, regrasCriadas: json.regrasCriadas })
      setEtapa('concluido')
    } catch {
      setSalvando(false)
      setErro('Falha de conexão ao lançar.')
    }
  }

  async function desfazer() {
    if (!importacao) return
    setSalvando(true)
    await fetch(`/api/importacoes/${importacao.id}`, { method: 'DELETE' })
    setSalvando(false)
    reiniciar()
  }

  function reiniciar() {
    setEtapa('upload'); setImportacao(null); setItens([]); setMotivos({})
    setDesmarcados(new Set()); setEdicoes({}); setCriarRegra({})
    setIndiceDuvida(0); setResultado(null); setErro('')
  }

  return (
    <div style={{ backgroundColor: FUNDO, minHeight: '100vh', paddingBottom: '100px' }}>
      <div className="px-5 py-6 lg:px-8 lg:py-8" style={{ maxWidth: '1280px', margin: '0 auto' }}>

        {/* ── cabeçalho ── */}
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl lg:text-2xl" style={{ fontWeight: 700, color: TEXTO, letterSpacing: '-0.6px', margin: 0 }}>
              Importar extrato
            </h1>
            <p className="text-xs lg:text-sm" style={{ color: SECUNDARIO, marginTop: '4px' }}>
              O Finify lê o arquivo do banco, compara com o que você já lançou e categoriza o resto.
            </p>
          </div>
          {etapa !== 'upload' && (
            <button onClick={reiniciar}
              style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', fontWeight: 600,
                color: SECUNDARIO, background: '#fff', border: `1.5px solid ${BORDA}`, borderRadius: '12px',
                padding: '10px 16px', cursor: 'pointer', transition: 'all 0.15s' }}>
              <ArrowLeft size={15} strokeWidth={2} /> Recomeçar
            </button>
          )}
        </div>

        {erro && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '14px 16px',
            borderRadius: '14px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', marginBottom: '18px' }}>
            <AlertCircle size={17} color="#DC2626" strokeWidth={2} style={{ flexShrink: 0, marginTop: '1px' }} />
            <p style={{ margin: 0, fontSize: '13.5px', color: '#991B1B', lineHeight: 1.5 }}>{erro}</p>
          </div>
        )}

        {/* ══════════════ UPLOAD ══════════════ */}
        {etapa === 'upload' && (
          <>
            {contas.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 mb-4">
                <label htmlFor="conta" style={{ fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: SECUNDARIO }}>
                  Conta
                </label>
                <select id="conta" value={contaId} onChange={e => setContaId(e.target.value)}
                  style={{ fontFamily: 'inherit', fontSize: '13.5px', color: TEXTO, padding: '11px 14px',
                    borderRadius: '13px', border: `1.5px solid ${BORDA}`, backgroundColor: '#FAFAFA', outline: 'none', cursor: 'pointer' }}>
                  <option value="">Não vincular a uma conta</option>
                  {contas.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.nome} {c.tipo === 'cartao_credito' ? '· cartão' : '· conta corrente'}
                    </option>
                  ))}
                </select>
                <p style={{ margin: 0, fontSize: '12px', color: MUTED }}>
                  Extrato de cartão entra como fatura pendente, não como despesa já paga.
                </p>
              </div>
            )}

            <input ref={inputRef} type="file" accept=".ofx,.csv,.txt" style={{ display: 'none' }}
              onChange={e => escolherArquivo(e.target.files)} />

            <button
              onClick={() => inputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); setArrastando(true) }}
              onDragLeave={() => setArrastando(false)}
              onDrop={e => { e.preventDefault(); setArrastando(false); escolherArquivo(e.dataTransfer.files) }}
              style={{
                width: '100%', display: 'block', textAlign: 'center', cursor: 'pointer',
                padding: '48px 24px', borderRadius: '20px', fontFamily: 'inherit',
                border: `2px dashed ${arrastando ? VERDE_VIVO : '#BBD9C8'}`,
                backgroundColor: arrastando ? '#ECFDF3' : '#F2F9F5',
                transition: 'all 0.2s', marginBottom: '26px',
              }}>
              <div style={{
                width: '76px', height: '76px', borderRadius: '50%', margin: '0 auto 14px',
                backgroundColor: arrastando ? '#C9EFD9' : '#DFF1E7',
                display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s',
              }}>
                <FileUp size={32} color={VERDE_MEDIO} strokeWidth={1.6} />
              </div>
              <p style={{ margin: '0 0 6px', fontSize: '19px', fontWeight: 700, color: TEXTO, letterSpacing: '-0.3px' }}>
                Adicionar documentos
              </p>
              <p style={{ margin: 0, fontSize: '14px', color: SECUNDARIO }}>
                Clique aqui ou arraste os arquivos
              </p>
              <p style={{ margin: '14px 0 0', fontSize: '12px', color: MUTED }}>
                OFX ou CSV, até 20 MB
              </p>
            </button>

            <Cartao style={{ padding: '22px 24px' }}>
              <Rotulo>O que acontece depois</Rotulo>
              <ol style={{ margin: '16px 0 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {[
                  ['Leitura', 'Data, valor e descrição de cada transação saem do arquivo. OFX traz o identificador do banco, que é a chave mais confiável.'],
                  ['Conciliação', 'Cada transação é comparada com seus lançamentos do período. Mesma data e mesmo valor, o Finify marca como já lançado e não duplica.'],
                  ['Categorização', 'Primeiro as regras que você ensinou, depois seu histórico, depois os estabelecimentos conhecidos. O que sobra, ele pergunta.'],
                ].map(([titulo, texto], i) => (
                  <li key={titulo} style={{ display: 'flex', gap: '13px' }}>
                    <span style={{ flexShrink: 0, width: '25px', height: '25px', borderRadius: '8px',
                      backgroundColor: '#ECFDF3', color: VERDE_MEDIO, fontSize: '12px', fontWeight: 700,
                      display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                    <div>
                      <p style={{ margin: '0 0 2px', fontSize: '13.5px', fontWeight: 600, color: TEXTO }}>{titulo}</p>
                      <p style={{ margin: 0, fontSize: '12.5px', color: SECUNDARIO, lineHeight: 1.55 }}>{texto}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Cartao>
          </>
        )}

        {/* ══════════════ PROCESSANDO ══════════════ */}
        {etapa === 'processando' && (
          <Cartao style={{ padding: '64px 24px', textAlign: 'center' }}>
            <Loader2 size={34} color={VERDE_MEDIO} strokeWidth={1.8}
              style={{ animation: 'girar 1s linear infinite', margin: '0 auto 18px', display: 'block' }} />
            <p style={{ margin: '0 0 6px', fontSize: '17px', fontWeight: 600, color: TEXTO }}>Lendo seu extrato</p>
            <p style={{ margin: 0, fontSize: '13.5px', color: SECUNDARIO }}>
              Separando as transações, cruzando com seus lançamentos e categorizando.
            </p>
            <style>{`@keyframes girar { to { transform: rotate(360deg) } }`}</style>
          </Cartao>
        )}

        {/* ══════════════ REVISÃO ══════════════ */}
        {etapa === 'revisao' && importacao && (
          <>
            {/* resumo */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
              {[
                { n: duplicadas.length, t: 'Já lançados',       c: SECUNDARIO, d: 'Não serão duplicados', Icon: Copy },
                { n: prontas.length,    t: 'Prontos',           c: VERDE_VIVO, d: 'Categorizados com confiança', Icon: Check },
                { n: duvidas.length,    t: 'Precisam de você',  c: WARNING,    d: 'Descrição nova ou ambígua', Icon: AlertCircle },
              ].map(b => (
                <Cartao key={b.t} style={{ padding: '18px 20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '9px', marginBottom: '10px' }}>
                    <b.Icon size={15} color={b.c} strokeWidth={2} />
                    <Rotulo>{b.t}</Rotulo>
                  </div>
                  <p style={{ margin: '0 0 3px', fontSize: '30px', fontWeight: 700, color: b.c, letterSpacing: '-1px', lineHeight: 1 }}>{b.n}</p>
                  <p style={{ margin: 0, fontSize: '12px', color: MUTED }}>{b.d}</p>
                </Cartao>
              ))}
            </div>

            <p style={{ fontSize: '12.5px', color: SECUNDARIO, marginBottom: '14px' }}>
              {importacao.arquivo_nome} · {importacao.total_transacoes} transações
              {importacao.periodo_inicio && importacao.periodo_fim && ` · ${diaMes(importacao.periodo_inicio)} a ${diaMes(importacao.periodo_fim)}`}
            </p>

            {/* abas */}
            <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px', padding: '4px',
              backgroundColor: '#EEF2F5', borderRadius: '13px', marginBottom: '16px' }}>
              {([
                ['prontas', `Prontos · ${prontas.length}`],
                ['duvidas', `Dúvidas · ${duvidas.length}`],
                ['duplicadas', `Já lançados · ${duplicadas.length}`],
              ] as const).map(([chave, texto]) => (
                <button key={chave} onClick={() => setAba(chave)}
                  style={{ fontFamily: 'inherit', fontSize: '13px', fontWeight: 600, padding: '9px 16px',
                    borderRadius: '10px', border: 'none', cursor: 'pointer', transition: 'all 0.15s',
                    backgroundColor: aba === chave ? '#fff' : 'transparent',
                    color: aba === chave ? TEXTO : SECUNDARIO,
                    boxShadow: aba === chave ? '0 1px 3px rgba(15,23,42,0.08)' : 'none' }}>
                  {texto}
                </button>
              ))}
            </div>

            {/* ── aba: prontas ── */}
            {aba === 'prontas' && (
              <Cartao style={{ overflow: 'hidden' }}>
                {prontas.length === 0 ? (
                  <p style={{ padding: '48px 24px', textAlign: 'center', fontSize: '13.5px', color: MUTED, margin: 0 }}>
                    Nenhuma transação passou direto. Tudo caiu nas dúvidas ou já estava lançado.
                  </p>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 20px', borderBottom: `1px solid ${BORDA_SUTIL}` }}>
                      <input type="checkbox" checked={desmarcados.size === 0}
                        onChange={() => setDesmarcados(desmarcados.size === 0 ? new Set(prontas.map(i => i.id)) : new Set())}
                        style={{ width: '16px', height: '16px', accentColor: VERDE_MEDIO, cursor: 'pointer' }} />
                      <span style={{ fontSize: '13px', fontWeight: 600, color: TEXTO }}>
                        {prontasSelecionadas.length} de {prontas.length} selecionadas
                      </span>
                    </div>

                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', minWidth: '820px', borderCollapse: 'collapse' }}>
                        <thead>
                          <tr>
                            {['', 'Data', 'Descrição no extrato', 'Valor', 'Categoria', 'Confiança', 'Membro'].map((h, i) => (
                              <th key={i} style={{ padding: '11px 10px', textAlign: i === 3 ? 'right' : 'left',
                                fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
                                color: SECUNDARIO, backgroundColor: '#FAFBFC' }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {prontas.map(i => {
                            const cats = i.tipo === 'receita' ? CATEGORIAS_RECEITA : CATEGORIAS_DESPESA
                            const Icon = ICONES_CAT[categoriaDe(i)] || MoreHorizontal
                            return (
                              <tr key={i.id} style={{ borderTop: `1px solid ${BORDA_SUTIL}`, opacity: desmarcados.has(i.id) ? 0.45 : 1 }}>
                                <td style={{ padding: '10px 10px 10px 20px' }}>
                                  <input type="checkbox" checked={!desmarcados.has(i.id)} onChange={() => alternar(i.id)}
                                    aria-label={`Lançar ${i.descricao_original}`}
                                    style={{ width: '16px', height: '16px', accentColor: VERDE_MEDIO, cursor: 'pointer' }} />
                                </td>
                                <td style={{ padding: '10px', fontSize: '12.5px', color: SECUNDARIO, whiteSpace: 'nowrap' }}>{diaMes(i.data)}</td>
                                <td style={{ padding: '10px', fontSize: '12.5px', color: TEXTO, maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {i.descricao_original}
                                </td>
                                <td style={{ padding: '10px', fontSize: '13px', fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap',
                                  color: i.tipo === 'receita' ? '#10B981' : TEXTO }}>
                                  {i.tipo === 'receita' ? '+' : '−'} {fmt(i.valor)}
                                </td>
                                <td style={{ padding: '10px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                                    <Icon size={14} color={VERDE_MEDIO} strokeWidth={1.75} />
                                    <select value={categoriaDe(i)} onChange={e => editar(i.id, 'categoria', e.target.value)}
                                      aria-label={`Categoria de ${i.descricao_original}`}
                                      style={{ fontFamily: 'inherit', fontSize: '12.5px', fontWeight: 600, color: TEXTO,
                                        border: `1px solid ${BORDA}`, borderRadius: '9px', padding: '5px 8px',
                                        backgroundColor: '#fff', cursor: 'pointer', outline: 'none' }}>
                                      {cats.map(c => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                  </div>
                                </td>
                                <td style={{ padding: '10px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                                    <span style={{ width: '42px', height: '5px', borderRadius: '999px', backgroundColor: '#EEF2F5', overflow: 'hidden' }}>
                                      <span style={{ display: 'block', height: '100%', borderRadius: '999px',
                                        width: `${i.confianca}%`, backgroundColor: corDaConfianca(i.confianca) }} />
                                    </span>
                                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: SECUNDARIO }}>{i.confianca}%</span>
                                  </div>
                                </td>
                                <td style={{ padding: '10px 20px 10px 10px' }}>
                                  <select value={membroDe(i)} onChange={e => editar(i.id, 'membro', e.target.value)}
                                    aria-label={`Membro de ${i.descricao_original}`}
                                    style={{ fontFamily: 'inherit', fontSize: '12.5px', color: SECUNDARIO,
                                      border: `1px solid ${BORDA}`, borderRadius: '9px', padding: '5px 8px',
                                      backgroundColor: '#fff', cursor: 'pointer', outline: 'none' }}>
                                    {(membros.length ? membros : [meuNome]).map(m => <option key={m} value={m}>{m}</option>)}
                                  </select>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </Cartao>
            )}

            {/* ── aba: dúvidas ── */}
            {aba === 'duvidas' && (
              duvidas.length === 0 ? (
                <Cartao style={{ padding: '48px 24px', textAlign: 'center' }}>
                  <Check size={26} color={VERDE_VIVO} strokeWidth={2} style={{ margin: '0 auto 10px', display: 'block' }} />
                  <p style={{ margin: 0, fontSize: '14px', color: SECUNDARIO }}>Nenhuma dúvida. O Finify reconheceu tudo.</p>
                </Cartao>
              ) : duvidaAtual && (
                <Cartao style={{ padding: '24px 26px' }}>
                  <div className="flex flex-wrap items-center justify-between gap-3" style={{ marginBottom: '16px' }}>
                    <Rotulo>Dúvida {indiceDuvida + 1} de {duvidas.length}</Rotulo>
                    <span style={{ fontSize: '12.5px', color: SECUNDARIO }}>{duvidasResolvidas} já resolvidas</span>
                  </div>
                  <div style={{ height: '5px', borderRadius: '999px', backgroundColor: '#EEF2F5', overflow: 'hidden', marginBottom: '20px' }}>
                    <div style={{ height: '100%', borderRadius: '999px', backgroundColor: VERDE_VIVO,
                      width: `${Math.round((duvidasResolvidas / duvidas.length) * 100)}%`, transition: 'width 0.2s' }} />
                  </div>

                  <div className="flex flex-wrap items-center gap-4" style={{ paddingBottom: '18px', borderBottom: `1px solid ${BORDA_SUTIL}`, marginBottom: '18px' }}>
                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                      <p style={{ margin: '0 0 5px', fontSize: '15.5px', fontWeight: 600, color: TEXTO, wordBreak: 'break-word' }}>
                        {duvidaAtual.descricao_original}
                      </p>
                      <p style={{ margin: 0, fontSize: '12.5px', color: SECUNDARIO }}>
                        {diaMes(duvidaAtual.data)} · {duvidaAtual.tipo === 'receita' ? 'entrada' : 'saída'}
                        {motivos[duvidaAtual.id] && ` · ${motivos[duvidaAtual.id]}`}
                      </p>
                    </div>
                    <p style={{ margin: 0, fontSize: '24px', fontWeight: 700, letterSpacing: '-0.7px',
                      color: duvidaAtual.tipo === 'receita' ? '#10B981' : TEXTO }}>
                      {duvidaAtual.tipo === 'receita' ? '+' : '−'} {fmt(duvidaAtual.valor)}
                    </p>
                  </div>

                  {duvidaAtual.categoria_sugerida && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px',
                      padding: '11px 14px', borderRadius: '12px', backgroundColor: WARNING_BG, border: '1px solid #FDE68A' }}>
                      <Sparkles size={15} color={WARNING} strokeWidth={1.9} style={{ flexShrink: 0 }} />
                      <p style={{ margin: 0, fontSize: '13px', color: '#78350F' }}>
                        Melhor palpite: <strong>{duvidaAtual.categoria_sugerida}</strong>, com {duvidaAtual.confianca}% de confiança — abaixo do corte para lançar sozinho.
                      </p>
                    </div>
                  )}

                  <Rotulo>Categoria</Rotulo>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2" style={{ margin: '11px 0 18px' }}>
                    {(duvidaAtual.tipo === 'receita' ? CATEGORIAS_RECEITA : CATEGORIAS_DESPESA).map(c => {
                      const Icon = ICONES_CAT[c] || MoreHorizontal
                      const ativa = categoriaDe(duvidaAtual) === c
                      return (
                        <button key={c} onClick={() => editar(duvidaAtual.id, 'categoria', c)}
                          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                            gap: '6px', minHeight: '72px', padding: '10px 6px', borderRadius: '13px', fontFamily: 'inherit',
                            fontSize: '11px', fontWeight: 600, lineHeight: 1.25, textAlign: 'center', cursor: 'pointer',
                            transition: 'all 0.15s',
                            border: ativa ? `1.5px solid ${VERDE_VIVO}` : `1.5px solid ${BORDA}`,
                            backgroundColor: ativa ? '#ECFDF3' : '#fff',
                            color: ativa ? VERDE_ESCURO : SECUNDARIO }}>
                          <Icon size={17} strokeWidth={1.8} color={ativa ? VERDE_MEDIO : MUTED} />
                          {c}
                        </button>
                      )
                    })}
                  </div>

                  <Rotulo>Quem gastou</Rotulo>
                  <div className="flex flex-wrap gap-2" style={{ margin: '11px 0 18px' }}>
                    {(membros.length ? membros : [meuNome]).map(m => {
                      const ativa = membroDe(duvidaAtual) === m
                      return (
                        <button key={m} onClick={() => editar(duvidaAtual.id, 'membro', m)}
                          style={{ fontFamily: 'inherit', fontSize: '13px', fontWeight: 600, padding: '9px 18px',
                            borderRadius: '11px', cursor: 'pointer', transition: 'all 0.15s',
                            border: ativa ? `1.5px solid ${VERDE_VIVO}` : `1.5px solid ${BORDA}`,
                            backgroundColor: ativa ? '#ECFDF3' : '#fff',
                            color: ativa ? VERDE_ESCURO : SECUNDARIO }}>
                          {m.split(' ')[0]}
                        </button>
                      )
                    })}
                  </div>

                  {categoriaDe(duvidaAtual) && (
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '11px', padding: '14px 16px',
                      borderRadius: '13px', backgroundColor: '#F2F9F5', border: `1px solid #BBD9C8`, cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!criarRegra[duvidaAtual.id]}
                        onChange={e => setCriarRegra(p => ({ ...p, [duvidaAtual.id]: e.target.checked }))}
                        style={{ width: '16px', height: '16px', accentColor: VERDE_MEDIO, marginTop: '2px', cursor: 'pointer' }} />
                      <span>
                        <span style={{ display: 'block', fontSize: '13.5px', fontWeight: 600, color: TEXTO }}>
                          Ensinar isso ao Finify
                        </span>
                        <span style={{ display: 'block', fontSize: '12.5px', color: '#2F6B52', marginTop: '2px' }}>
                          Da próxima vez, essa descrição entra direto em {categoriaDe(duvidaAtual)} sem perguntar.
                        </span>
                      </span>
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-2" style={{ marginTop: '18px' }}>
                    <button onClick={() => setIndiceDuvida(Math.max(0, indiceDuvida - 1))} disabled={indiceDuvida === 0}
                      style={{ fontFamily: 'inherit', fontSize: '13.5px', fontWeight: 600, padding: '12px 16px',
                        borderRadius: '12px', border: `1.5px solid ${BORDA}`, backgroundColor: '#fff',
                        color: indiceDuvida === 0 ? MUTED : TEXTO, cursor: indiceDuvida === 0 ? 'not-allowed' : 'pointer' }}>
                      Anterior
                    </button>
                    <button onClick={() => setIndiceDuvida(Math.min(duvidas.length - 1, indiceDuvida + 1))}
                      disabled={indiceDuvida >= duvidas.length - 1}
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', fontFamily: 'inherit', fontSize: '13.5px',
                        fontWeight: 600, padding: '12px 20px', borderRadius: '12px', border: 'none', color: '#fff',
                        cursor: indiceDuvida >= duvidas.length - 1 ? 'not-allowed' : 'pointer',
                        background: `linear-gradient(135deg, #07271F 0%, ${VERDE_MEDIO} 100%)`,
                        opacity: indiceDuvida >= duvidas.length - 1 ? 0.5 : 1,
                        boxShadow: '0 4px 16px rgba(11,59,46,0.25)' }}>
                      Próxima <ArrowRight size={15} strokeWidth={2.2} />
                    </button>
                    <button onClick={() => { editar(duvidaAtual.id, 'categoria', ''); setIndiceDuvida(Math.min(duvidas.length - 1, indiceDuvida + 1)) }}
                      style={{ fontFamily: 'inherit', fontSize: '13px', fontWeight: 600, padding: '12px 10px',
                        border: 'none', background: 'none', color: SECUNDARIO, cursor: 'pointer' }}>
                      Não lançar esta
                    </button>
                  </div>
                </Cartao>
              )
            )}

            {/* ── aba: duplicadas ── */}
            {aba === 'duplicadas' && (
              <Cartao style={{ overflow: 'hidden' }}>
                {duplicadas.length === 0 ? (
                  <p style={{ padding: '48px 24px', textAlign: 'center', fontSize: '13.5px', color: MUTED, margin: 0 }}>
                    Nenhuma transação deste extrato já estava lançada.
                  </p>
                ) : (
                  <>
                    <p style={{ margin: 0, padding: '16px 20px', fontSize: '13px', color: SECUNDARIO, borderBottom: `1px solid ${BORDA_SUTIL}` }}>
                      Estas transações já existem no seu Fluxo Patrimonial e não serão lançadas de novo.
                    </p>
                    <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                      {duplicadas.map(i => (
                        <li key={i.id} className="flex flex-wrap items-center gap-3"
                          style={{ padding: '13px 20px', borderTop: `1px solid ${BORDA_SUTIL}` }}>
                          <span style={{ fontSize: '12.5px', color: SECUNDARIO, whiteSpace: 'nowrap', minWidth: '44px' }}>{diaMes(i.data)}</span>
                          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                            <p style={{ margin: '0 0 2px', fontSize: '13px', color: TEXTO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {i.descricao_original}
                            </p>
                            <p style={{ margin: 0, fontSize: '11.5px', color: MUTED }}>{motivos[i.id] || 'Já lançado'}</p>
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: SECUNDARIO, whiteSpace: 'nowrap' }}>{fmt(i.valor)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Cartao>
            )}

            {/* barra de ação */}
            <Cartao style={{ padding: '16px 22px', marginTop: '18px' }}>
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <p style={{ margin: '0 0 2px', fontSize: '14.5px', fontWeight: 600, color: TEXTO }}>
                    {prontasSelecionadas.length + duvidas.filter(i => categoriaDe(i)).length} lançamentos serão criados
                  </p>
                  <p style={{ margin: 0, fontSize: '12.5px', color: SECUNDARIO }}>
                    {duplicadas.length} ignorados por já existirem
                    {duvidas.filter(i => !categoriaDe(i)).length > 0 && ` · ${duvidas.filter(i => !categoriaDe(i)).length} dúvidas sem categoria ficam de fora`}
                  </p>
                </div>
                <button onClick={confirmar} disabled={salvando}
                  style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '9px', fontFamily: 'inherit',
                    fontSize: '14.5px', fontWeight: 600, color: '#fff', padding: '14px 24px', borderRadius: '14px',
                    border: 'none', cursor: salvando ? 'wait' : 'pointer',
                    background: `linear-gradient(135deg, #07271F 0%, ${VERDE_MEDIO} 100%)`,
                    boxShadow: '0 4px 16px rgba(11,59,46,0.3)', opacity: salvando ? 0.7 : 1 }}>
                  {salvando ? <Loader2 size={16} strokeWidth={2} style={{ animation: 'girar 1s linear infinite' }} /> : <Check size={16} strokeWidth={2.4} />}
                  {salvando ? 'Lançando...' : 'Lançar no Fluxo Patrimonial'}
                </button>
              </div>
            </Cartao>
          </>
        )}

        {/* ══════════════ CONCLUÍDO ══════════════ */}
        {etapa === 'concluido' && resultado && (
          <>
            <Cartao style={{ padding: '32px 28px', marginBottom: '16px' }}>
              <div style={{ width: '46px', height: '46px', borderRadius: '14px', backgroundColor: '#ECFDF3',
                display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
                <Check size={23} color={VERDE_VIVO} strokeWidth={2.6} />
              </div>
              <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: 700, color: TEXTO, letterSpacing: '-0.7px' }}>
                {resultado.lancados} {resultado.lancados === 1 ? 'lançamento criado' : 'lançamentos criados'}
              </h2>
              <p style={{ margin: 0, fontSize: '14px', color: SECUNDARIO }}>
                {duplicadas.length} transações ignoradas por já existirem.
                {resultado.regrasCriadas > 0 && ` O Finify aprendeu ${resultado.regrasCriadas} ${resultado.regrasCriadas === 1 ? 'regra nova' : 'regras novas'} com suas respostas.`}
              </p>

              <div className="flex flex-wrap items-center gap-2" style={{ marginTop: '24px' }}>
                <a href="/dashboard/movimentos"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '9px', textDecoration: 'none',
                    fontSize: '14.5px', fontWeight: 600, color: '#fff', padding: '14px 24px', borderRadius: '14px',
                    background: `linear-gradient(135deg, #07271F 0%, ${VERDE_MEDIO} 100%)`,
                    boxShadow: '0 4px 16px rgba(11,59,46,0.3)' }}>
                  Ver no Fluxo Patrimonial <ArrowRight size={15} strokeWidth={2.2} />
                </a>
                <button onClick={reiniciar}
                  style={{ fontFamily: 'inherit', fontSize: '14px', fontWeight: 600, color: TEXTO, padding: '14px 20px',
                    borderRadius: '14px', border: `1.5px solid ${BORDA}`, backgroundColor: '#fff', cursor: 'pointer' }}>
                  Importar outro extrato
                </button>
                <button onClick={desfazer} disabled={salvando}
                  style={{ display: 'flex', alignItems: 'center', gap: '7px', fontFamily: 'inherit', fontSize: '13.5px',
                    fontWeight: 600, color: '#DC2626', padding: '14px 12px', border: 'none', background: 'none',
                    cursor: salvando ? 'wait' : 'pointer' }}>
                  <Undo2 size={15} strokeWidth={2} /> Desfazer esta importação
                </button>
              </div>
            </Cartao>

            <p style={{ fontSize: '12.5px', color: MUTED, textAlign: 'center' }}>
              Desfazer apaga só os lançamentos criados por este arquivo. Nada que você digitou à mão é tocado.
            </p>
          </>
        )}

      </div>
    </div>
  )
}
