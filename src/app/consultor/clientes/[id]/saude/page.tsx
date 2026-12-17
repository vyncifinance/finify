'use client'

export const dynamic = 'force-dynamic'

// Saúde financeira da família — os relatórios 1 a 5 da especificação.
//
// Uma tela com abas, não cinco rotas: a seção 7 pede para evitar excesso de
// informação, e abas dão cada ideia por vez sem o consultor perder o contexto
// da família ao trocar de visão. O motor roda uma vez por visita, e o seletor
// de janela (3/6/12) é a única coisa que força recálculo.
//
// Esta tela não calcula nada. Todo número vem de lib/financeiro — é o que
// garante que a ficha do cliente, o relatório imprimível e aqui contem a mesma
// história.

import { useEffect, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import {
  AreaChart, Area, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import {
  ArrowLeft, Stethoscope, PieChart, TrendingUp, TrendingDown, ListChecks, FileText, ClipboardList,
  CheckCircle2, AlertTriangle, Info, ArrowUpRight, ArrowDownRight, Minus, PiggyBank, Wallet, Gauge,
} from 'lucide-react'
import { carregarDiagnostico, type DiagnosticoCompleto } from '@/lib/financeiro/carregar'
import { mesReferenciaTexto, type Recomendacao } from '@/lib/financeiro/recomendacoes'
import { rotuloCurto, rotuloLongo } from '@/lib/financeiro/periodo'
import { ROTULO_GRUPO } from '@/lib/financeiro/categorias'
import * as narrativa from '@/lib/financeiro/narrativa'
import { CORES_ESTADO } from '@/lib/relatorioCores'
import {
  FUNDO_PAGINA, CARTAO, BARRA_COMANDO, LARGURA_CONTEUDO,
  CTA, BOTAO_SECUNDARIO, SEGMENTADO, itemSegmentado,
} from '@/lib/estilos'
import NotaSaude from '@/components/saude/NotaSaude'
import ListaPilares from '@/components/saude/ListaPilares'
import CardRecomendacao from '@/components/saude/CardRecomendacao'
import ProgressBar from '@/components/ProgressBar'
import SectionLabel from '@/components/SectionLabel'

// Mesmo cartão de Movimentos e Investimentos: 20px de raio, sombra leve.
const CARD = CARTAO

const ABAS = [
  { chave: 'diagnostico', label: 'Diagnóstico',    Icon: Stethoscope },
  { chave: 'despesas',    label: 'Despesas',       Icon: PieChart    },
  { chave: 'evolucao',    label: 'Evolução',       Icon: TrendingUp  },
  { chave: 'plano',       label: 'Plano de ação',  Icon: ListChecks  },
] as const

type Aba = typeof ABAS[number]['chave']

interface ConsultoriaResumo {
  plano?: string | null
  familias?: { nome?: string | null } | null
}

const JANELAS = [3, 6, 12]

const COR_CATEGORIA = ['#145A45', '#2FB36A', '#B45309', '#9F1239', '#0F6E56', '#6B7280', '#0F172A', '#58D68D']

function fmt(v: number) {
  return `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function fmtCurto(v: number) {
  const abs = Math.abs(v)
  if (abs >= 1000) return `R$ ${(v / 1000).toFixed(1)}k`
  return fmt(v)
}
function pct(v: number) {
  return `${Math.round(v * 100)}%`
}

export default function SaudeFinanceiraPage() {
  const params = useParams()
  const router = useRouter()
  const consultoriaId = params.id as string

  const [loading, setLoading]   = useState(true)
  const [erro, setErro]         = useState('')
  // O join `familias(nome)` volta um objeto, mas o tipo gerado pelo Supabase diz
  // array — daí o cast. Mesmo comportamento das outras telas do consultor.
  const [consultoria, setConsultoria] = useState<ConsultoriaResumo | null>(null)
  const [diag, setDiag]         = useState<DiagnosticoCompleto | null>(null)
  const [meses, setMeses]       = useState(12)
  const [aba, setAba]           = useState<Aba>('diagnostico')
  const [chavesNoPlano, setChavesNoPlano] = useState<string[]>([])
  const [salvandoChave, setSalvandoChave] = useState<string | null>(null)

  const supabase = createClient()

  const carregar = useCallback(async (janelaMeses: number) => {
    setLoading(true)
    setErro('')

    const { data: c } = await supabase
      .from('consultorias')
      .select('id, plano, status, data_inicio, familia_id, familias(nome)')
      .eq('id', consultoriaId)
      .single()

    if (!c) { setErro('Consultoria não encontrada.'); setLoading(false); return }
    setConsultoria(c as unknown as ConsultoriaResumo)

    try {
      const resultado = await carregarDiagnostico(supabase, c.familia_id, { meses: janelaMeses })
      setDiag(resultado)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível calcular o diagnóstico.')
      setLoading(false)
      return
    }

    // Recomendações já enviadas para o plano. A chave da regra viaja dentro de
    // `evidencia` em vez de virar coluna: é dado da própria evidência, e evita
    // uma migração só para controlar botão.
    const { data: acoes } = await supabase
      .from('planos_acao')
      .select('evidencia')
      .eq('consultoria_id', consultoriaId)
      .eq('origem', 'motor')
    setChavesNoPlano(
      ((acoes || []) as { evidencia?: { chave?: string } }[])
        .map(a => a?.evidencia?.chave)
        .filter((c): c is string => !!c),
    )

    setLoading(false)
  }, [consultoriaId])

  useEffect(() => { carregar(meses) }, [carregar, meses])

  async function adicionarAoPlano(r: Recomendacao) {
    setSalvandoChave(r.chave)
    const { error } = await supabase.from('planos_acao').insert({
      consultoria_id: consultoriaId,
      descricao: r.acao,
      problema: r.problema,
      evidencia: { ...r.evidencia, chave: r.chave, texto: r.evidenciaTexto },
      impacto_mensal: r.impactoMensal,
      prioridade: r.prioridade,
      meta_sugerida: r.meta,
      indicador: r.indicador,
      origem: 'motor',
      status: 'pendente',
    })
    if (!error) setChavesNoPlano(prev => [...prev, r.chave])
    else setErro(error.message || 'Não foi possível adicionar a ação ao plano.')
    setSalvandoChave(null)
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#F7F9FB' }}>
        <p className="text-sm" style={{ color: '#94A3B8' }}>Calculando diagnóstico...</p>
      </div>
    )
  }

  if (erro && !diag) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3" style={{ backgroundColor: '#F7F9FB' }}>
        <p className="text-sm" style={{ color: '#94A3B8' }}>{erro}</p>
        <button onClick={() => router.push('/consultor/clientes')} className="text-sm font-semibold"
          style={{ color: '#145A45', background: 'none', border: 'none', cursor: 'pointer' }}>
          Voltar para Clientes
        </button>
      </div>
    )
  }

  if (!diag) return null

  const { indicadores: ind, score, plano } = diag
  const nomeFamilia = consultoria?.familias?.nome || 'Família'
  const mesRef = mesReferenciaTexto(ind)
  const destaques = narrativa.destaques(ind, plano)
  const eq = ind.equilibrio

  return (
    <div style={{ backgroundColor: FUNDO_PAGINA, minHeight: '100vh' }}>

      {/* Barra de comando branca — mesmo topo de Movimentos: identidade da tela à
          esquerda, controles à direita, uma linha só. O cabeçalho grande dentro
          do conteúdo empurrava a nota para baixo da dobra. */}
      <div className="no-print" style={BARRA_COMANDO}>
        <div className="px-4 lg:px-10"
          style={{
            maxWidth: LARGURA_CONTEUDO, margin: '0 auto', minHeight: '68px',
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px',
            paddingTop: '12px', paddingBottom: '12px', boxSizing: 'border-box',
          }}>

          <button onClick={() => router.push(`/consultor/clientes/${consultoriaId}`)}
            style={{
              display: 'flex', alignItems: 'center', gap: '6px', height: '34px', padding: '0 10px',
              borderRadius: '10px', border: 'none', background: 'transparent',
              color: '#6B7280', fontSize: '13px', fontWeight: 500, cursor: 'pointer', flexShrink: 0,
            }}>
            <ArrowLeft size={15} strokeWidth={2} /> {nomeFamilia}
          </button>

          <div className="hidden lg:block" style={{ width: '1px', height: '24px', backgroundColor: '#ECEFF3', flexShrink: 0 }} />

          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: '21px', fontWeight: 700, color: '#0F172A', letterSpacing: '-0.5px' }}>
              Saúde financeira
            </h1>
            {mesRef && (
              <p style={{ fontSize: '12.5px', color: '#9CA3AF', marginTop: '1px' }}>
                Mês de referência: {mesRef.toLowerCase()}
              </p>
            )}
          </div>

          <div style={{ flex: '1 1 20px' }} />

          <div style={SEGMENTADO}>
            {JANELAS.map(j => (
              <button key={j} onClick={() => setMeses(j)} style={itemSegmentado(meses === j)}>
                {j}m
              </button>
            ))}
          </div>

          <button onClick={() => router.push(`/consultor/clientes/${consultoriaId}/diagnostico`)}
            style={BOTAO_SECUNDARIO}>
            <ClipboardList size={15} strokeWidth={2} /> Registrar
          </button>

          <button onClick={() => router.push(`/consultor/clientes/${consultoriaId}/relatorio`)}
            className="hidden sm:flex" style={CTA}>
            <FileText size={15} strokeWidth={2} /> Relatório
          </button>
        </div>
      </div>

      <div className="px-4 lg:px-10 pt-4 lg:pt-7 pb-24 lg:pb-16"
        style={{ maxWidth: LARGURA_CONTEUDO, margin: '0 auto', boxSizing: 'border-box' }}>

        {erro && (
          <div className="rounded-[16px] p-4 mb-4 flex items-start gap-2.5" style={{ backgroundColor: '#FFF1F2', border: '1px solid #FECDD3' }}>
            <AlertTriangle size={15} color="#9F1239" strokeWidth={2} className="flex-shrink-0 mt-0.5" />
            <p className="text-sm" style={{ color: '#9F1239' }}>{erro}</p>
          </div>
        )}

        {/* ─── RELATÓRIO 1 — Resumo executivo ───
            Os quatro indicadores em cartões próprios, como em Investimentos, e a
            nota num painel ao lado dos destaques. */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 mb-4">
          <KPI label="Receita" valor={eq.temDados ? fmtCurto(eq.receita) : '—'}
            sub="mediana mensal" cor="#145A45" fundo="#F0FDF4" Icon={TrendingUp} />
          <KPI label="Despesa" valor={eq.temDados ? fmtCurto(eq.despesa) : '—'}
            sub="saída total" cor="#B45309" fundo="#FFFBEB" Icon={TrendingDown} />
          <KPI label="Saldo" valor={eq.temDados ? fmtCurto(eq.saldo) : '—'}
            sub={eq.saldo >= 0 ? 'no azul' : 'no vermelho'}
            cor={eq.saldo >= 0 ? '#145A45' : '#9F1239'}
            fundo={eq.saldo >= 0 ? '#F0FDF4' : '#FFF1F2'} Icon={Wallet} />
          <KPI label="Renda comprometida" valor={eq.comprometimento !== null ? pct(eq.comprometimento) : '—'}
            sub="sem contar aportes" cor="#145A45" fundo="#F0FDF4" Icon={Gauge} />
        </div>

        <div className="rounded-[20px] p-4 lg:p-6 mb-4" style={CARD}>
          <div className="flex flex-col lg:flex-row gap-6">
            <div className="flex-shrink-0 lg:pr-6 lg:border-r flex flex-col items-center justify-center"
              style={{ borderColor: '#F1F5F9', minWidth: '196px' }}>
              <NotaSaude score={score} />
            </div>

            <div className="flex-1 min-w-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-[16px] p-3.5" style={{ backgroundColor: '#F0FDF4', border: '1px solid #D1FAE5' }}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <CheckCircle2 size={13} color="#145A45" strokeWidth={2} />
                    <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#145A45', letterSpacing: '0.07em', textTransform: 'uppercase' }}>
                      Ponto positivo
                    </span>
                  </div>
                  <p className="text-sm" style={{ color: '#0F172A', lineHeight: 1.45 }}>
                    {destaques.positivo || 'Nenhum destaque positivo identificado no período.'}
                  </p>
                </div>

                <div className="rounded-[16px] p-3.5" style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A' }}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <AlertTriangle size={13} color="#B45309" strokeWidth={2} />
                    <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#B45309', letterSpacing: '0.07em', textTransform: 'uppercase' }}>
                      Ponto de atenção
                    </span>
                  </div>
                  <p className="text-sm" style={{ color: '#0F172A', lineHeight: 1.45 }}>
                    {destaques.atencao || 'Nenhum ponto de atenção identificado no período.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-5 gap-y-1.5 mt-4 pt-4" style={{ borderTop: '1px solid #F1F5F9' }}>
                <Pequeno label="Capacidade de poupança"
                  valor={ind.poupanca.temDados ? `${fmtCurto(ind.poupanca.capacidade)}/mês` : 'sem dados'} />
                <Pequeno label="Guardado de fato"
                  valor={ind.poupanca.temDados ? `${fmtCurto(ind.poupanca.guardado)}/mês` : 'sem dados'} />
                <Pequeno label="Reserva"
                  valor={ind.reserva.temDados && ind.reserva.mesesCobertos !== null
                    ? `${ind.reserva.mesesCobertos.toFixed(1)} meses`
                    : 'sem dados'} />
                <Pequeno label="Dívidas"
                  valor={ind.endividamento.temDados && ind.endividamento.comprometimento !== null
                    ? `${pct(ind.endividamento.comprometimento)} da renda`
                    : 'sem registro'} />
              </div>
            </div>
          </div>
        </div>

        {/* Abas — grupo segmentado, o mesmo controle do seletor de mês */}
        <div className="mb-4 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
          <div style={{ ...SEGMENTADO, display: 'inline-flex' }}>
            {ABAS.map(({ chave, label, Icon }) => {
              const ativa = aba === chave
              return (
                <button key={chave} onClick={() => setAba(chave)}
                  style={{ ...itemSegmentado(ativa), display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <Icon size={14} strokeWidth={ativa ? 2 : 1.75} />
                  {label}
                  {chave === 'plano' && plano.recomendacoes.length > 0 && (
                    <span style={{
                      fontSize: '11px', fontWeight: 700, padding: '0 5px', borderRadius: '999px',
                      backgroundColor: ativa ? '#F0FDF4' : '#E8ECF1',
                      color: ativa ? '#145A45' : '#6B7280',
                    }}>
                      {plano.recomendacoes.length}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {aba === 'diagnostico' && <AbaDiagnostico diag={diag} />}
        {aba === 'despesas'    && <AbaDespesas diag={diag} />}
        {aba === 'evolucao'    && <AbaEvolucao diag={diag} />}
        {aba === 'plano'       && (
          <AbaPlano diag={diag} chavesNoPlano={chavesNoPlano} salvandoChave={salvandoChave}
            onAdicionar={adicionarAoPlano} />
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Peças pequenas
// ---------------------------------------------------------------------------

// Cartão de indicador no formato de Investimentos: ícone em círculo, rótulo
// discreto, número grande em tinta neutra e a leitura colorida embaixo. O valor
// não vai em verde porque #2FB36A como texto dá 2,7:1 sobre branco — a cor
// carrega o complemento, não o número.
function KPI({ label, valor, sub, cor, fundo, Icon }: {
  label: string; valor: string; sub: string; cor: string; fundo: string
  Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>
}) {
  return (
    <div className="p-4 lg:p-6" style={CARD}>
      <div className="w-9 h-9 lg:w-11 lg:h-11 rounded-full flex items-center justify-center mb-3 lg:mb-4"
        style={{ backgroundColor: fundo }}>
        <Icon size={17} color={cor} strokeWidth={1.75} />
      </div>
      <p style={{ fontSize: '12.5px', fontWeight: 500, color: '#64748B', marginBottom: '4px' }}>{label}</p>
      <p style={{ fontSize: '22px', fontWeight: 700, color: '#0F172A', letterSpacing: '-0.5px', marginBottom: '4px' }}>
        {valor}
      </p>
      <p style={{ fontSize: '12px', color: cor, fontWeight: 600 }}>{sub}</p>
    </div>
  )
}

function Pequeno({ label, valor }: { label: string; valor: string }) {
  return (
    <div>
      <span style={{ fontSize: '11px', color: '#94A3B8' }}>{label}: </span>
      <span style={{ fontSize: '11px', fontWeight: 600, color: '#334155' }}>{valor}</span>
    </div>
  )
}

function Pendencias({ itens }: { itens: string[] }) {
  if (itens.length === 0) return null
  return (
    <div className="rounded-[16px] p-4 lg:p-5" style={{ backgroundColor: '#F7F8FA', border: '1px dashed #CBD5E1' }}>
      <div className="flex items-center gap-2 mb-2.5">
        <Info size={14} color="#64748B" strokeWidth={1.75} />
        <p className="text-sm font-semibold" style={{ color: '#334155' }}>O que falta para o diagnóstico fechar</p>
      </div>
      <div className="flex flex-col gap-1.5">
        {itens.map((p, i) => (
          <p key={i} className="text-xs" style={{ color: '#64748B', lineHeight: 1.55 }}>{p}</p>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// RELATÓRIO 2 — Diagnóstico
// ---------------------------------------------------------------------------

function AbaDiagnostico({ diag }: { diag: DiagnosticoCompleto }) {
  const { indicadores: ind, score, plano } = diag
  const blocos = narrativa.diagnostico(ind, score, plano)

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-[20px] p-5 lg:p-7" style={CARD}>
        <SectionLabel>Leitura do período</SectionLabel>
        <p className="mt-4" style={{ fontSize: '15px', color: '#334155', lineHeight: 1.7 }}>
          {narrativa.abertura(ind, score)}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-[20px] p-5 lg:p-6 lg:col-span-1" style={CARD}>
          <p className="text-sm font-semibold mb-1" style={{ color: '#0F172A' }}>Como a nota foi formada</p>
          <p className="text-xs mb-5" style={{ color: '#94A3B8' }}>
            Pilar sem dado sai do cálculo — a nota é reescalada sobre o que foi medido
          </p>
          <ListaPilares pilares={score.pilares} detalhado />
        </div>

        <div className="lg:col-span-2 flex flex-col gap-6">
          {blocos.map(b => (
            <div key={b.titulo} className="rounded-[20px] p-5 lg:p-6" style={CARD}>
              <p className="text-sm font-semibold mb-3.5" style={{ color: '#0F172A' }}>{b.titulo}</p>
              <div className="flex flex-col gap-2.5">
                {b.frases.map((f, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span style={{
                      width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#1E9E5F',
                      flexShrink: 0, marginTop: '8px',
                    }} />
                    <p className="text-sm" style={{ color: '#334155', lineHeight: 1.65 }}>{f}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <Pendencias itens={plano.pendenciasDeDado} />
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// RELATÓRIO 3 — Análise de despesas
// ---------------------------------------------------------------------------

function AbaDespesas({ diag }: { diag: DiagnosticoCompleto }) {
  const { indicadores: ind } = diag
  const de = ind.despesas

  if (!de.temDados) {
    return (
      <div className="rounded-[20px] p-10 text-center" style={CARD}>
        <PieChart size={26} color="#E2E8F0" strokeWidth={1.5} className="mx-auto mb-3" />
        <p className="text-sm" style={{ color: '#94A3B8' }}>Nenhum mês fechado com despesa registrada.</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
          <p style={{ fontSize: '10.5px', fontWeight: 700, color: '#94A3B8', letterSpacing: '0.07em', textTransform: 'uppercase' }}>
            Despesa do mês
          </p>
          <p className="mt-2" style={{ fontSize: '26px', fontWeight: 700, color: '#0F172A', letterSpacing: '-0.6px' }}>
            {fmt(de.total)}
          </p>
          <p className="text-xs mt-1" style={{ color: '#94A3B8' }}>
            {de.mesReferencia ? rotuloLongo(de.mesReferencia) : ''}
          </p>
        </div>

        <div className="rounded-[20px] p-5 lg:p-6 lg:col-span-2" style={CARD}>
          <p className="text-sm font-semibold mb-4" style={{ color: '#0F172A' }}>Essencial × não essencial</p>
          {de.pctEssencial !== null && (
            <>
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs" style={{ color: '#64748B' }}>Essencial</span>
                <span className="text-xs font-semibold" style={{ color: '#145A45' }}>{pct(de.pctEssencial)}</span>
              </div>
              <ProgressBar pct={de.pctEssencial * 100} cor="#145A45" />
            </>
          )}
          {de.pctNaoEssencial !== null && (
            <div className="mt-3">
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs" style={{ color: '#64748B' }}>Não essencial</span>
                <span className="text-xs font-semibold" style={{ color: '#B45309' }}>{pct(de.pctNaoEssencial)}</span>
              </div>
              <ProgressBar pct={de.pctNaoEssencial * 100} cor="#B45309" />
            </div>
          )}
          <p className="text-xs mt-3.5" style={{ color: '#94A3B8', lineHeight: 1.55 }}>
            A fatia não essencial é onde o corte dói menos. Essencial alto não é erro — é o retrato do custo de vida da família.
          </p>
        </div>
      </div>

      <div className="rounded-[20px] overflow-hidden" style={CARD}>
        <div className="flex items-center justify-between px-5 lg:px-6 py-4 border-b" style={{ borderColor: '#F1F5F9' }}>
          <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>Ranking de categorias</p>
          <span className="text-xs" style={{ color: '#94A3B8' }}>contra a mediana dos 3 meses anteriores</span>
        </div>

        <div className="px-5 lg:px-6 py-5 flex flex-col gap-4">
          {de.categorias.map((c, i) => (
            <div key={c.categoria}>
              <div className="flex items-baseline justify-between gap-3 mb-1.5">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-sm font-medium truncate" style={{ color: '#0F172A' }}>{c.categoria}</span>
                  <span className="text-xs flex-shrink-0" style={{ color: '#CBD5E1' }}>{ROTULO_GRUPO[c.grupo]}</span>
                </div>
                <div className="flex items-baseline gap-2.5 flex-shrink-0">
                  {c.variacao !== null && Math.abs(c.variacao) >= 0.05 && (
                    <span className="flex items-center gap-0.5 text-xs font-semibold"
                      style={{ color: c.variacao > 0 ? '#9F1239' : '#145A45' }}>
                      {c.variacao > 0
                        ? <ArrowUpRight size={12} strokeWidth={2.5} />
                        : <ArrowDownRight size={12} strokeWidth={2.5} />}
                      {pct(Math.abs(c.variacao))}
                    </span>
                  )}
                  {c.variacao !== null && Math.abs(c.variacao) < 0.05 && (
                    <Minus size={12} color="#CBD5E1" strokeWidth={2.5} />
                  )}
                  <span className="text-sm" style={{ color: '#64748B' }}>{fmtCurto(c.valor)}</span>
                  <span className="text-xs" style={{ color: '#94A3B8', minWidth: '34px', textAlign: 'right' }}>
                    {pct(c.pctDespesa)}
                  </span>
                </div>
              </div>
              <ProgressBar pct={c.pctDespesa * 100} cor={COR_CATEGORIA[i % COR_CATEGORIA.length]} />
              {c.medianaAnterior > 0 && (
                <p className="text-xs mt-1" style={{ color: '#CBD5E1' }}>
                  mediana anterior: {fmtCurto(c.medianaAnterior)}
                  {c.pctRenda > 0 && <> · {pct(c.pctRenda)} da renda</>}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      {ind.comportamento.categoriasEmAlta.length > 0 && (
        <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
          <div className="flex items-center gap-2 mb-4">
            <AlertTriangle size={15} color="#B45309" strokeWidth={1.75} />
            <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>Aumentos relevantes</p>
          </div>
          <div className="flex flex-col gap-3">
            {ind.comportamento.categoriasEmAlta.map(a => (
              <div key={a.categoria} className="flex items-baseline justify-between gap-3">
                <span className="text-sm" style={{ color: '#334155' }}>
                  {a.categoria} subiu {pct(a.variacao)}
                </span>
                <span className="text-sm font-semibold flex-shrink-0" style={{ color: '#9F1239' }}>
                  +{fmtCurto(a.impacto)}/mês
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// RELATÓRIO 4 — Evolução
// ---------------------------------------------------------------------------

function AbaEvolucao({ diag }: { diag: DiagnosticoCompleto }) {
  const { indicadores: ind } = diag

  const dados = ind.serie.map(r => ({
    mes: rotuloCurto(r.mes),
    receita: r.receita,
    despesa: r.despesa,
    saldo: r.saldo,
    aportes: r.aportes,
  }))

  const frases = narrativa.evolucao(ind)

  const tooltip = {
    contentStyle: {
      borderRadius: '12px', border: '1px solid rgba(15,23,42,0.06)', backgroundColor: '#fff',
      padding: '8px 12px', boxShadow: '0 8px 24px rgba(15,23,42,0.12)',
    },
    itemStyle: { fontSize: '13px', fontWeight: 600 },
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
        <p className="text-sm font-semibold mb-1" style={{ color: '#0F172A' }}>Receita e despesa</p>
        <p className="text-xs mb-5" style={{ color: '#94A3B8' }}>
          {ind.janela.meses.length} meses · o último é o mês em andamento
        </p>
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={dados}>
            <defs>
              <linearGradient id="gradReceita" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1E9E5F" stopOpacity={0.20} />
                <stop offset="100%" stopColor="#1E9E5F" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
            <XAxis dataKey="mes" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#94A3B8' }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#94A3B8' }}
              tickFormatter={(v) => fmtCurto(Number(v))} width={62} />
            <Tooltip formatter={(v: unknown, nome: unknown) => [fmt(Number(v)), nome === 'receita' ? 'Receita' : 'Despesa']} {...tooltip} />
            <Area type="monotone" dataKey="receita" stroke="#1E9E5F" strokeWidth={2} fill="url(#gradReceita)" />
            <Area type="monotone" dataKey="despesa" stroke="#94A3B8" strokeWidth={1.75} strokeDasharray="4 3" fill="none" />
          </AreaChart>
        </ResponsiveContainer>
        <div className="flex items-center gap-5 mt-3">
          <span className="flex items-center gap-1.5 text-xs" style={{ color: '#64748B' }}>
            <span style={{ width: '14px', height: '2px', backgroundColor: '#1E9E5F', display: 'inline-block' }} /> Receita
          </span>
          <span className="flex items-center gap-1.5 text-xs" style={{ color: '#64748B' }}>
            <span style={{ width: '14px', height: '2px', backgroundColor: '#94A3B8', display: 'inline-block' }} /> Despesa
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
          <p className="text-sm font-semibold mb-1" style={{ color: '#0F172A' }}>Saldo por mês</p>
          <p className="text-xs mb-5" style={{ color: '#94A3B8' }}>Receita menos despesa, inclusive aportes</p>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={dados}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
              <XAxis dataKey="mes" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: '#94A3B8' }} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: '#94A3B8' }}
                tickFormatter={(v) => fmtCurto(Number(v))} width={62} />
              <Tooltip formatter={(v: unknown) => [fmt(Number(v)), 'Saldo']} {...tooltip} />
              <Bar dataKey="saldo" radius={[4, 4, 4, 4]} maxBarSize={30}>
                {dados.map((d, i) => (
                  <Cell key={i} fill={d.saldo >= 0 ? CORES_ESTADO.positivo : CORES_ESTADO.negativo} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
          <div className="flex items-center gap-2 mb-1">
            <PiggyBank size={15} color="#145A45" strokeWidth={1.75} />
            <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>O que virou patrimônio</p>
          </div>
          <p className="text-xs mb-5" style={{ color: '#94A3B8' }}>Aportes efetivos, não o que sobrou na conta</p>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={dados}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
              <XAxis dataKey="mes" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: '#94A3B8' }} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: '#94A3B8' }}
                tickFormatter={(v) => fmtCurto(Number(v))} width={62} />
              <Tooltip formatter={(v: unknown) => [fmt(Number(v)), 'Aporte']} {...tooltip} />
              <Bar dataKey="aportes" radius={[4, 4, 0, 0]} maxBarSize={30} fill="#145A45" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {frases.length > 0 && (
        <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
          <p className="text-sm font-semibold mb-3.5" style={{ color: '#0F172A' }}>Tendências do período</p>
          <div className="flex flex-col gap-2.5">
            {frases.map((f, i) => (
              <div key={i} className="flex items-start gap-2.5">
                <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#1E9E5F', flexShrink: 0, marginTop: '8px' }} />
                <p className="text-sm" style={{ color: '#334155', lineHeight: 1.65 }}>{f}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// RELATÓRIO 5 — Plano de ação
// ---------------------------------------------------------------------------

function AbaPlano({ diag, chavesNoPlano, salvandoChave, onAdicionar }: {
  diag: DiagnosticoCompleto
  chavesNoPlano: string[]
  salvandoChave: string | null
  onAdicionar: (r: Recomendacao) => void
}) {
  const { plano } = diag

  if (plano.recomendacoes.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <div className="rounded-[20px] p-10 text-center" style={CARD}>
          <CheckCircle2 size={26} color="#D1FAE5" strokeWidth={1.5} className="mx-auto mb-3" />
          <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>Nenhuma recomendação automática</p>
          <p className="text-sm mt-1" style={{ color: '#94A3B8' }}>
            Nenhuma regra encontrou evidência nos dados do período. Isso é um bom sinal — ou sinal de que falta dado.
          </p>
        </div>
        <Pendencias itens={plano.pendenciasDeDado} />
      </div>
    )
  }

  const total = plano.recomendacoes.reduce((s, r) => s + (r.impactoMensal ?? 0), 0)

  return (
    <div className="flex flex-col gap-6">
      {total > 0 && (
        <div className="rounded-[20px] p-5 lg:p-6 flex items-center justify-between gap-4" style={CARD}>
          <div>
            <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>Impacto somado das recomendações</p>
            <p className="text-xs mt-1" style={{ color: '#94A3B8' }}>
              Estimativa mensal, calculada sobre a diferença entre o gasto atual e a meta sugerida
            </p>
          </div>
          <p className="flex-shrink-0" style={{ fontSize: '24px', fontWeight: 700, color: '#145A45', letterSpacing: '-0.5px' }}>
            {fmtCurto(total)}
          </p>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {plano.recomendacoes.map(r => (
          <CardRecomendacao key={r.chave} recomendacao={r}
            jaNoPlano={chavesNoPlano.includes(r.chave)}
            salvando={salvandoChave === r.chave}
            onAdicionar={() => onAdicionar(r)} />
        ))}
      </div>

      {plano.conquistas.length > 0 && (
        <div className="rounded-[20px] p-5 lg:p-6" style={CARD}>
          <p className="text-sm font-semibold mb-3.5" style={{ color: '#0F172A' }}>Conquistas a reconhecer na sessão</p>
          <div className="flex flex-col gap-2.5">
            {plano.conquistas.map(c => (
              <div key={c.chave} className="flex items-start gap-2.5">
                <CheckCircle2 size={14} color="#145A45" strokeWidth={2} className="flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium" style={{ color: '#0F172A' }}>{c.texto}</p>
                  <p className="text-xs mt-0.5" style={{ color: '#94A3B8' }}>{c.detalhe}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Pendencias itens={plano.pendenciasDeDado} />
    </div>
  )
}
