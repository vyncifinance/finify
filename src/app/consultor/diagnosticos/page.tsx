'use client'

export const dynamic = 'force-dynamic'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import { Stethoscope, ChevronDown, ChevronRight, AlertTriangle } from 'lucide-react'
import { CLASSIFICACAO_CONFIG, type Classificacao } from '@/lib/financeiro/score'

const DIZIMO_STATUS = [
  { value: 'todos',       label: 'Todos os status' },
  { value: 'em_dia',      label: 'Em dia'          },
  { value: 'pendente',    label: 'Pendente'        },
  { value: 'nao_pratica', label: 'Não pratica'     },
]

// Urgência: pior classificação primeiro. É a ordem em que o consultor quer ver
// a carteira — quem está em situação crítica não pode depender de ter registrado
// diagnóstico ontem para aparecer no topo.
const ORDEM_URGENCIA: Record<string, number> = {
  critica: 0, atencao: 1, parcial: 2, boa: 3, excelente: 4,
}

const DIZIMO_LABEL: Record<string, { label: string; cor: string; bg: string }> = {
  em_dia:      { label: 'Em dia',      cor: '#059669', bg: '#D1FAE5' },
  pendente:    { label: 'Pendente',    cor: '#D97706', bg: '#FEF3C7' },
  nao_pratica: { label: 'Não pratica', cor: '#6B7280', bg: '#F1F5F9' },
}

function fmt(val: number) {
  return `R$ ${Number(val).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function fmtData(dataStr: string) {
  const d = new Date(dataStr)
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function ConsultorDiagnosticosPage() {
  const [loading, setLoading]         = useState(true)
  const [diagnosticos, setDiagnosticos] = useState<any[]>([])
  const [filtroDizimo, setFiltroDizimo] = useState('todos')
  const [ordem, setOrdem] = useState<'urgencia' | 'recentes'>('urgencia')

  const router   = useRouter()
  const supabase = createClient()

  useEffect(() => { carregar() }, [])

  const COLUNAS_BASE = 'id, receita_media, despesa_media, maior_categoria_gasto, dizimo_status, pontos_atencao, created_at, consultoria_id, consultorias(familia_id, familias(nome))'

  async function carregar() {
    setLoading(true)

    // Tenta com as colunas de sql/015 e cai para as antigas se a migração ainda
    // não rodou. Sem esse fallback a lista inteira sumiria da tela por causa de
    // uma coluna que falta — erro de select no PostgREST não devolve linha
    // nenhuma.
    const comNota = await supabase
      .from('diagnosticos')
      .select(`${COLUNAS_BASE}, nota, classificacao, cobertura`)
      .order('created_at', { ascending: false })

    if (comNota.error) {
      const semNota = await supabase
        .from('diagnosticos')
        .select(COLUNAS_BASE)
        .order('created_at', { ascending: false })
      setDiagnosticos(semNota.data || [])
    } else {
      setDiagnosticos(comNota.data || [])
    }

    setLoading(false)
  }

  const filtrados = diagnosticos
    .filter(d => {
      if (filtroDizimo !== 'todos' && d.dizimo_status !== filtroDizimo) return false
      return true
    })
    .sort((a, b) => {
      if (ordem === 'recentes') return 0   // a consulta já vem ordenada por data
      const ua = ORDEM_URGENCIA[a.classificacao] ?? 9
      const ub = ORDEM_URGENCIA[b.classificacao] ?? 9
      if (ua !== ub) return ua - ub
      return (a.nota ?? 101) - (b.nota ?? 101)
    })

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F7F9FB' }}>
      <div className="px-4 lg:px-10 pt-5 lg:pt-7 pb-24 lg:pb-16 max-w-[1360px] mx-auto">
        <div className="mb-6">
          <h1 className="text-xl lg:text-2xl font-bold" style={{ color: '#0F172A', letterSpacing: '-0.5px' }}>
            Diagnósticos
          </h1>
          <p className="text-sm mt-1" style={{ color: '#64748B' }}>
            {filtrados.length} {filtrados.length === 1 ? 'diagnóstico registrado' : 'diagnósticos registrados'}
          </p>
        </div>

        {/* Filtro */}
        <div className="flex mb-6">
          <div className="relative w-full sm:w-56">
            <select value={filtroDizimo} onChange={e => setFiltroDizimo(e.target.value)}
              className="premium-input w-full appearance-none text-sm font-medium"
              style={{
                height: '46px', borderRadius: '13px', padding: '0 36px 0 16px',
                border: '1.5px solid #E5E7EB', backgroundColor: '#FAFAFA', color: '#0F172A',
                cursor: 'pointer',
              }}>
              {DIZIMO_STATUS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <ChevronDown size={15} color="#94A3B8" style={{ position: 'absolute', right: '14px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          </div>

          <div className="flex rounded-xl overflow-hidden ml-3" style={{ border: '1px solid #E5E7EB', backgroundColor: '#fff' }}>
            {([['urgencia', 'Urgência'], ['recentes', 'Recentes']] as const).map(([valor, label]) => (
              <button key={valor} onClick={() => setOrdem(valor)}
                className="px-3.5 text-xs font-semibold transition-all"
                style={{
                  height: '46px',
                  backgroundColor: ordem === valor ? '#F0FDF4' : 'transparent',
                  color: ordem === valor ? '#145A45' : '#94A3B8',
                  border: 'none', cursor: 'pointer',
                }}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Lista */}
        <div className="rounded-[20px] overflow-hidden"
          style={{ backgroundColor: '#fff', border: '1px solid #ECEFF3', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
          {loading ? (
            <div className="p-8 text-center">
              <p className="text-sm" style={{ color: '#94A3B8' }}>Carregando...</p>
            </div>
          ) : filtrados.length === 0 ? (
            <div className="p-10 text-center">
              <div className="w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-3" style={{ backgroundColor: '#F7F8FA' }}>
                <Stethoscope size={20} color="#94A3B8" strokeWidth={1.75} />
              </div>
              <p className="text-sm" style={{ color: '#94A3B8' }}>Nenhum diagnóstico encontrado.</p>
            </div>
          ) : filtrados.map((d: any) => {
            const nomeFamilia = d.consultorias?.familias?.nome || 'Família'
            const dizimoCfg = DIZIMO_LABEL[d.dizimo_status] || null
            return (
              <button key={d.id} onClick={() => router.push(`/consultor/clientes/${d.consultoria_id}`)}
                className="flex items-center gap-4 px-5 lg:px-6 py-4 border-t transition-all w-full text-left"
                style={{ borderColor: '#F1F5F9', cursor: 'pointer', background: 'none' }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = '#FAFBFC' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold"
                  style={{ background: 'linear-gradient(135deg, #145A45 0%, #2F8F68 100%)', color: '#fff' }}>
                  {nomeFamilia[0]?.toUpperCase() || 'F'}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate" style={{ color: '#0F172A' }}>{nomeFamilia}</p>
                  <p className="text-xs mt-0.5" style={{ color: '#94A3B8' }}>
                    {fmtData(d.created_at)} · Receita {fmt(d.receita_media)} · Despesa {fmt(d.despesa_media)}
                  </p>
                </div>

                {d.nota != null && (
                  <div className="flex items-center gap-2.5 flex-shrink-0">
                    <span style={{ fontSize: '17px', fontWeight: 700, color: '#0F172A', letterSpacing: '-0.4px' }}>
                      {Math.round(Number(d.nota))}
                    </span>
                    {d.classificacao && CLASSIFICACAO_CONFIG[d.classificacao as Classificacao] && (
                      <span className="hidden sm:inline text-xs font-semibold px-2.5 py-1 rounded-full"
                        style={{
                          color: CLASSIFICACAO_CONFIG[d.classificacao as Classificacao].cor,
                          backgroundColor: CLASSIFICACAO_CONFIG[d.classificacao as Classificacao].fundo,
                        }}>
                        {CLASSIFICACAO_CONFIG[d.classificacao as Classificacao].label}
                      </span>
                    )}
                  </div>
                )}

                {d.pontos_atencao?.length > 0 && (
                  <span className="hidden sm:flex items-center gap-1 text-xs flex-shrink-0" style={{ color: '#B7791F' }}>
                    <AlertTriangle size={12} strokeWidth={2} /> {d.pontos_atencao.length}
                  </span>
                )}

                {dizimoCfg && (
                  <span className="text-xs font-semibold px-3 py-1.5 rounded-full flex-shrink-0"
                    style={{ color: dizimoCfg.cor, backgroundColor: dizimoCfg.bg }}>
                    {dizimoCfg.label}
                  </span>
                )}

                <ChevronRight size={16} color="#CBD5E1" strokeWidth={2} className="flex-shrink-0" />
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
