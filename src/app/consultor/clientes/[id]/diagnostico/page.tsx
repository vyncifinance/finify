'use client'

export const dynamic = 'force-dynamic'

// Registrar diagnóstico.
//
// Antes: o consultor digitava receita média, despesa média, pontos de atenção e
// plano de ação, com os dois primeiros calculados de uma janela fixa de 60 dias.
// Agora o motor chega com tudo preenchido — nota, pontos e ações com evidência,
// impacto, meta e indicador — e o papel do consultor passa a ser editar e
// aprovar. É a diferença entre uma ferramenta que pergunta e uma que responde.
//
// O que não mudou: a mesma tabela, o mesmo fluxo, o mesmo botão. Quem quiser
// escrever tudo à mão continua podendo — é só apagar o que veio sugerido.

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import { ArrowLeft, Plus, X, Save, Sparkle, Activity, AlertTriangle } from 'lucide-react'
import { carregarDiagnostico, type DiagnosticoCompleto } from '@/lib/financeiro/carregar'
import { retrato } from '@/lib/financeiro/score'
import { PRIORIDADE_CONFIG, mesReferenciaTexto } from '@/lib/financeiro/recomendacoes'
import * as narrativa from '@/lib/financeiro/narrativa'
import NotaSaude from '@/components/saude/NotaSaude'

interface AcaoForm {
  descricao: string
  prazo: string
  origem: 'motor' | 'consultor'
  problema?: string | null
  evidencia?: Record<string, unknown> | null
  impactoMensal?: number | null
  prioridade?: number | null
  meta?: string | null
  indicador?: string | null
}

const CARD = {
  backgroundColor: '#fff',
  border: '1px solid #ECEFF3',
  boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
}

export default function DiagnosticoPage() {
  const params = useParams()
  const router = useRouter()
  const consultoriaId = params.id as string

  const [loading, setLoading]   = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro]         = useState('')
  const [nomeFamilia, setNomeFamilia] = useState('')
  const [diag, setDiag]         = useState<DiagnosticoCompleto | null>(null)

  const [receitaMedia, setReceitaMedia]     = useState('')
  const [despesaMedia, setDespesaMedia]     = useState('')
  const [maiorCategoria, setMaiorCategoria] = useState('')
  const [dizimoStatus, setDizimoStatus]     = useState('')
  const [resumo, setResumo]                 = useState('')
  const [pontosAtencao, setPontosAtencao]   = useState<string[]>([''])
  const [acoes, setAcoes]                   = useState<AcaoForm[]>([])

  const supabase = createClient()

  useEffect(() => { carregar() }, [consultoriaId])

  async function carregar() {
    setLoading(true)

    const { data: consultoria } = await supabase
      .from('consultorias').select('familia_id, familias(nome)').eq('id', consultoriaId).single()

    if (!consultoria) { setErro('Consultoria não encontrada.'); setLoading(false); return }
    setNomeFamilia((consultoria.familias as unknown as { nome?: string } | null)?.nome || 'Família')

    try {
      const resultado = await carregarDiagnostico(supabase, consultoria.familia_id, { meses: 12 })
      setDiag(resultado)
      preencher(resultado)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível calcular o diagnóstico. Preencha à mão.')
    }

    setLoading(false)
  }

  function preencher(d: DiagnosticoCompleto) {
    const { indicadores: ind, score, plano } = d

    if (ind.equilibrio.temDados) {
      setReceitaMedia(ind.equilibrio.receita.toFixed(2))
      setDespesaMedia(ind.equilibrio.despesa.toFixed(2))
    }
    if (ind.despesas.categorias.length > 0) {
      setMaiorCategoria(ind.despesas.categorias[0].categoria)
    }
    if (ind.dizimo.aplicavel) {
      setDizimoStatus(ind.dizimo.emDia ? 'em_dia' : 'pendente')
    } else {
      setDizimoStatus('nao_pratica')
    }

    setResumo(narrativa.abertura(ind, score))

    const pontos = plano.recomendacoes.map(r => r.problema)
    setPontosAtencao(pontos.length > 0 ? pontos : [''])

    setAcoes(plano.recomendacoes.map(r => ({
      descricao: r.acao,
      prazo: '',
      origem: 'motor' as const,
      problema: r.problema,
      evidencia: { ...r.evidencia, chave: r.chave, texto: r.evidenciaTexto },
      impactoMensal: r.impactoMensal,
      prioridade: r.prioridade,
      meta: r.meta,
      indicador: r.indicador,
    })))
  }

  function addPonto() { setPontosAtencao(prev => [...prev, '']) }
  function removerPonto(i: number) { setPontosAtencao(prev => prev.filter((_, idx) => idx !== i)) }
  function editarPonto(i: number, valor: string) {
    setPontosAtencao(prev => prev.map((p, idx) => idx === i ? valor : p))
  }

  function addAcao() {
    setAcoes(prev => [...prev, { descricao: '', prazo: '', origem: 'consultor' }])
  }
  function removerAcao(i: number) { setAcoes(prev => prev.filter((_, idx) => idx !== i)) }
  function editarAcao(i: number, campo: 'descricao' | 'prazo', valor: string) {
    setAcoes(prev => prev.map((a, idx) => idx === i ? { ...a, [campo]: valor } : a))
  }

  async function handleSalvar() {
    setSalvando(true)
    setErro('')

    const pontosLimpos = pontosAtencao.map(p => p.trim()).filter(Boolean)
    const acoesLimpas  = acoes.filter(a => a.descricao.trim())

    const base: Record<string, unknown> = {
      consultoria_id: consultoriaId,
      receita_media: parseFloat(receitaMedia) || 0,
      despesa_media: parseFloat(despesaMedia) || 0,
      maior_categoria_gasto: maiorCategoria.trim() || null,
      dizimo_status: dizimoStatus || null,
      pontos_atencao: pontosLimpos,
    }

    // A nota e o retrato só entram se o motor rodou. Se as colunas de sql/015
    // ainda não existirem no banco, o insert falha e o fallback abaixo grava o
    // diagnóstico sem elas — o consultor não perde o trabalho por causa de uma
    // migração pendente.
    const comNota = diag ? {
      ...base,
      nota: diag.score.nota,
      classificacao: diag.score.classificacao,
      cobertura: diag.score.cobertura,
      indicadores: retrato(diag.indicadores, diag.score),
      periodo_inicio: diag.janela.inicio,
      periodo_fim: diag.janela.fim,
      resumo: resumo.trim() || null,
    } : base

    let diagnosticoId: string | null = null

    const primeira = await supabase.from('diagnosticos').insert(comNota).select('id').single()
    if (primeira.error) {
      const segunda = await supabase.from('diagnosticos').insert(base).select('id').single()
      if (segunda.error) {
        setErro(segunda.error.message || 'Não foi possível salvar o diagnóstico.')
        setSalvando(false)
        return
      }
      diagnosticoId = segunda.data?.id ?? null
      setErro('Diagnóstico salvo, mas sem a nota: rode sql/015_saude_financeira.sql no Supabase para gravar a pontuação junto.')
    } else {
      diagnosticoId = primeira.data?.id ?? null
    }

    if (acoesLimpas.length > 0) {
      const linhasCompletas = acoesLimpas.map(a => ({
        consultoria_id: consultoriaId,
        diagnostico_id: diagnosticoId,
        descricao: a.descricao.trim(),
        prazo: a.prazo || null,
        status: 'pendente',
        problema: a.problema ?? null,
        evidencia: a.evidencia ?? null,
        impacto_mensal: a.impactoMensal ?? null,
        prioridade: a.prioridade ?? null,
        meta_sugerida: a.meta ?? null,
        indicador: a.indicador ?? null,
        origem: a.origem,
      }))

      const insercao = await supabase.from('planos_acao').insert(linhasCompletas)
      if (insercao.error) {
        // Mesmo fallback: grava o essencial se as colunas novas não existirem.
        await supabase.from('planos_acao').insert(acoesLimpas.map(a => ({
          consultoria_id: consultoriaId,
          descricao: a.descricao.trim(),
          prazo: a.prazo || null,
          status: 'pendente',
        })))
      }
    }

    setSalvando(false)
    router.push(`/consultor/clientes/${consultoriaId}`)
  }

  const inputStyle = {
    height: '52px', borderRadius: '13px', border: '1.5px solid #E5E7EB',
    backgroundColor: '#FAFAFA', color: '#0F172A', padding: '0 16px', width: '100%',
  }
  const labelStyle = {
    fontSize: '11px', fontWeight: 700, color: '#64748B',
    textTransform: 'uppercase' as const, letterSpacing: '0.06em',
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#F7F9FB' }}>
        <p className="text-sm" style={{ color: '#94A3B8' }}>Calculando diagnóstico...</p>
      </div>
    )
  }

  const mesRef = diag ? mesReferenciaTexto(diag.indicadores) : null

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F7F9FB' }}>
      <div className="px-4 lg:px-10 pt-5 lg:pt-7 pb-24 lg:pb-16 max-w-3xl mx-auto">
        <button onClick={() => router.push(`/consultor/clientes/${consultoriaId}`)}
          className="flex items-center gap-1.5 text-sm font-medium mb-5"
          style={{ color: '#64748B', background: 'none', border: 'none', cursor: 'pointer' }}>
          <ArrowLeft size={15} strokeWidth={2} /> {nomeFamilia}
        </button>

        <h1 className="text-xl lg:text-2xl font-bold mb-1" style={{ color: '#0F172A', letterSpacing: '-0.5px' }}>
          Registrar diagnóstico
        </h1>
        <p className="text-sm mb-6" style={{ color: '#64748B' }}>
          {nomeFamilia}
          {mesRef && <> · mês de referência: {mesRef.toLowerCase()}</>}
        </p>

        {erro && (
          <div className="rounded-[16px] p-4 mb-5 flex items-start gap-2.5"
            style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A' }}>
            <AlertTriangle size={15} color="#B45309" strokeWidth={2} className="flex-shrink-0 mt-0.5" />
            <p className="text-sm" style={{ color: '#92400E' }}>{erro}</p>
          </div>
        )}

        {/* Nota calculada */}
        {diag && (
          <div className="rounded-[20px] p-5 lg:p-6 mb-6 flex flex-col sm:flex-row items-center gap-6" style={CARD}>
            <div className="flex-shrink-0">
              <NotaSaude score={diag.score} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 mb-2">
                <Sparkle size={13} color="#145A45" strokeWidth={2} />
                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#145A45', letterSpacing: '0.07em', textTransform: 'uppercase' }}>
                  Pré-preenchido pelo motor
                </span>
              </div>
              <p className="text-sm" style={{ color: '#334155', lineHeight: 1.6 }}>
                Os campos abaixo vieram do cálculo sobre os lançamentos reais da família.
                Edite o que não fizer sentido e apague o que não for entrar no diagnóstico —
                nada é gravado antes de você salvar.
              </p>
              <button onClick={() => router.push(`/consultor/clientes/${consultoriaId}/saude`)}
                className="flex items-center gap-1.5 text-xs font-semibold mt-3"
                style={{ color: '#145A45', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                <Activity size={13} strokeWidth={2} /> Ver o diagnóstico completo
              </button>
            </div>
          </div>
        )}

        {/* Números */}
        <div className="rounded-[20px] p-5 lg:p-6 mb-6" style={CARD}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
            <div>
              <label style={labelStyle}>Receita média (mensal)</label>
              <input type="number" step="0.01" value={receitaMedia} onChange={e => setReceitaMedia(e.target.value)}
                className="premium-input" style={{ ...inputStyle, marginTop: '6px' }} />
              <p className="text-xs mt-1.5" style={{ color: '#94A3B8' }}>
                Mediana dos meses fechados, não média de 60 dias
              </p>
            </div>
            <div>
              <label style={labelStyle}>Despesa média (mensal)</label>
              <input type="number" step="0.01" value={despesaMedia} onChange={e => setDespesaMedia(e.target.value)}
                className="premium-input" style={{ ...inputStyle, marginTop: '6px' }} />
              <p className="text-xs mt-1.5" style={{ color: '#94A3B8' }}>
                Saída total, incluindo aportes e dízimo
              </p>
            </div>
          </div>

          <div className="mb-5">
            <label style={labelStyle}>Maior categoria de gasto</label>
            <input type="text" value={maiorCategoria} onChange={e => setMaiorCategoria(e.target.value)}
              placeholder="Ex: Alimentação" className="premium-input" style={{ ...inputStyle, marginTop: '6px' }} />
          </div>

          <div>
            <label style={labelStyle}>Status do dízimo</label>
            <select value={dizimoStatus} onChange={e => setDizimoStatus(e.target.value)}
              className="premium-input" style={{ ...inputStyle, marginTop: '6px', cursor: 'pointer' }}>
              <option value="">Selecione</option>
              <option value="em_dia">Em dia</option>
              <option value="pendente">Pendente</option>
              <option value="nao_pratica">Não pratica</option>
            </select>
          </div>
        </div>

        {/* Resumo */}
        <div className="rounded-[20px] p-5 lg:p-6 mb-6" style={CARD}>
          <p className="text-sm font-semibold mb-1" style={{ color: '#0F172A' }}>Leitura do período</p>
          <p className="text-xs mb-3" style={{ color: '#94A3B8' }}>
            Vai junto com a nota no histórico da consultoria
          </p>
          <textarea value={resumo} onChange={e => setResumo(e.target.value)} rows={4}
            placeholder="Resumo em uma ou duas frases do que o período mostra..."
            className="premium-input"
            style={{
              width: '100%', borderRadius: '13px', border: '1.5px solid #E5E7EB',
              backgroundColor: '#FAFAFA', color: '#0F172A', padding: '14px 16px',
              resize: 'vertical', fontSize: '14px', lineHeight: 1.6,
            }} />
        </div>

        {/* Pontos de atenção */}
        <div className="rounded-[20px] p-5 lg:p-6 mb-6" style={CARD}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>Pontos de atenção</p>
              <p className="text-xs mt-0.5" style={{ color: '#94A3B8' }}>
                {diag && diag.plano.recomendacoes.length > 0
                  ? 'Cada linha veio de uma evidência nos lançamentos'
                  : 'Nenhuma evidência automática — escreva o que observou'}
              </p>
            </div>
            <button onClick={addPonto}
              className="flex items-center gap-1 text-xs font-semibold flex-shrink-0"
              style={{ color: '#145A45', background: 'none', border: 'none', cursor: 'pointer' }}>
              <Plus size={13} strokeWidth={2.5} /> Adicionar
            </button>
          </div>
          <div className="flex flex-col gap-2.5">
            {pontosAtencao.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <input type="text" value={p} onChange={e => editarPonto(i, e.target.value)}
                  placeholder="Ex: Sem reserva de emergência"
                  className="premium-input" style={{ ...inputStyle, height: '48px' }} />
                <button onClick={() => removerPonto(i)}
                  className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
                  style={{ backgroundColor: '#FEF2F2', border: 'none', cursor: 'pointer' }}>
                  <X size={14} color="#DC2626" strokeWidth={2} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Plano de ação */}
        <div className="rounded-[20px] p-5 lg:p-6 mb-8" style={CARD}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-sm font-semibold" style={{ color: '#0F172A' }}>Plano de ação</p>
              <p className="text-xs mt-0.5" style={{ color: '#94A3B8' }}>
                Ação do motor já leva evidência, impacto, meta e indicador
              </p>
            </div>
            <button onClick={addAcao}
              className="flex items-center gap-1 text-xs font-semibold flex-shrink-0"
              style={{ color: '#145A45', background: 'none', border: 'none', cursor: 'pointer' }}>
              <Plus size={13} strokeWidth={2.5} /> Adicionar
            </button>
          </div>

          {acoes.length === 0 && (
            <p className="text-sm" style={{ color: '#94A3B8' }}>
              Nenhuma ação. Use &ldquo;Adicionar&rdquo; para escrever uma.
            </p>
          )}

          <div className="flex flex-col gap-3">
            {acoes.map((a, i) => {
              const prio = a.prioridade ? PRIORIDADE_CONFIG[a.prioridade as 1 | 2 | 3] : null
              return (
                <div key={i} className="rounded-[16px] p-3.5" style={{ backgroundColor: a.origem === 'motor' ? '#FAFBFC' : 'transparent', border: `1px solid ${a.origem === 'motor' ? '#ECEFF3' : '#F1F5F9'}` }}>
                  {a.origem === 'motor' && (
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        {prio && (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0"
                            style={{ color: prio.cor, backgroundColor: prio.fundo }}>
                            {prio.label}
                          </span>
                        )}
                        <span className="text-xs truncate" style={{ color: '#64748B' }}>{a.problema}</span>
                      </div>
                      {a.impactoMensal != null && a.impactoMensal > 0 && (
                        <span className="text-xs font-semibold flex-shrink-0" style={{ color: '#9F1239' }}>
                          R$ {a.impactoMensal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mês
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <input type="text" value={a.descricao} onChange={e => editarAcao(i, 'descricao', e.target.value)}
                      placeholder="Ex: Criar reserva de emergência de 3 meses"
                      className="premium-input" style={{ ...inputStyle, height: '48px', flex: 1, backgroundColor: '#fff' }} />
                    <input type="date" value={a.prazo} onChange={e => editarAcao(i, 'prazo', e.target.value)}
                      className="premium-input hidden sm:block"
                      style={{ ...inputStyle, height: '48px', width: '160px', flexShrink: 0, backgroundColor: '#fff' }} />
                    <button onClick={() => removerAcao(i)}
                      className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
                      style={{ backgroundColor: '#FEF2F2', border: 'none', cursor: 'pointer' }}>
                      <X size={14} color="#DC2626" strokeWidth={2} />
                    </button>
                  </div>

                  <input type="date" value={a.prazo} onChange={e => editarAcao(i, 'prazo', e.target.value)}
                    className="premium-input sm:hidden"
                    style={{ ...inputStyle, height: '44px', marginTop: '8px', backgroundColor: '#fff' }} />

                  {a.origem === 'motor' && a.meta && (
                    <p className="text-xs mt-2" style={{ color: '#94A3B8' }}>
                      Meta: {a.meta} · Acompanhar: {a.indicador}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <button onClick={handleSalvar} disabled={salvando}
          className="btn-cta flex items-center justify-center gap-2 px-6 rounded-2xl text-sm font-semibold text-white w-full sm:w-auto"
          style={{
            background: 'linear-gradient(135deg, #07271F 0%, #145A45 100%)',
            boxShadow: '0 4px 16px rgba(11,59,46,0.3)', height: '52px',
            border: 'none', cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.7 : 1,
          }}>
          <Save size={16} strokeWidth={2} />
          {salvando ? 'Salvando...' : 'Salvar diagnóstico'}
        </button>
      </div>
    </div>
  )
}
