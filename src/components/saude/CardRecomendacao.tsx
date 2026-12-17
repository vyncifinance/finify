'use client'

// Uma recomendação, com os sete campos que a especificação exige.
//
// A ordem na tela é a ordem da conversa com a família: o que está acontecendo,
// como eu sei, quanto custa, o que fazer, onde quero chegar e o que vamos
// acompanhar. Esconder a evidência atrás de um "ver detalhes" tiraria
// justamente a parte que dá autoridade ao diagnóstico.

import { Check, Plus, Target, Activity, TrendingDown } from 'lucide-react'
import { PRIORIDADE_CONFIG, type Recomendacao } from '@/lib/financeiro/recomendacoes'

function reais(v: number) {
  return `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

interface Props {
  recomendacao: Recomendacao
  jaNoPlano?: boolean
  salvando?: boolean
  onAdicionar?: () => void
}

export default function CardRecomendacao({ recomendacao: r, jaNoPlano, salvando, onAdicionar }: Props) {
  const prio = PRIORIDADE_CONFIG[r.prioridade]

  return (
    <div className="rounded-[16px] p-4 lg:p-5" style={{ backgroundColor: '#fff', border: '1px solid #ECEFF3' }}>
      <div className="flex items-start justify-between gap-3 mb-2.5">
        <div className="flex-1 min-w-0">
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full inline-block mb-2"
            style={{ color: prio.cor, backgroundColor: prio.fundo }}>
            {prio.label}
          </span>
          <p className="text-sm font-semibold" style={{ color: '#0F172A', lineHeight: 1.45 }}>
            {r.problema}
          </p>
        </div>

        {r.impactoMensal !== null && r.impactoMensal > 0 && (
          <div className="text-right flex-shrink-0">
            <div className="flex items-center gap-1 justify-end">
              <TrendingDown size={12} color="#9F1239" strokeWidth={2.25} />
              <span style={{ fontSize: '15px', fontWeight: 700, color: '#9F1239', letterSpacing: '-0.3px' }}>
                {reais(r.impactoMensal)}
              </span>
            </div>
            <p style={{ fontSize: '10.5px', color: '#94A3B8' }}>por mês</p>
          </div>
        )}
      </div>

      <p className="text-xs mb-3" style={{ color: '#64748B', lineHeight: 1.6 }}>
        {r.evidenciaTexto}
      </p>

      <p className="text-sm mb-3" style={{ color: '#334155', lineHeight: 1.6 }}>
        {r.acao}
      </p>

      <div className="flex flex-col gap-1.5 pt-3" style={{ borderTop: '1px solid #F1F5F9' }}>
        <div className="flex items-start gap-2">
          <Target size={13} color="#145A45" strokeWidth={1.75} className="flex-shrink-0 mt-0.5" />
          <span className="text-xs" style={{ color: '#334155' }}>{r.meta}</span>
        </div>
        <div className="flex items-start gap-2">
          <Activity size={13} color="#94A3B8" strokeWidth={1.75} className="flex-shrink-0 mt-0.5" />
          <span className="text-xs" style={{ color: '#94A3B8' }}>Acompanhar: {r.indicador}</span>
        </div>
      </div>

      {onAdicionar && (
        <button onClick={onAdicionar} disabled={jaNoPlano || salvando}
          className="flex items-center gap-1.5 mt-3 px-3 py-2 rounded-xl text-xs font-semibold transition-all"
          style={{
            backgroundColor: jaNoPlano ? '#F0FDF4' : '#fff',
            color: jaNoPlano ? '#145A45' : '#145A45',
            border: `1px solid ${jaNoPlano ? '#D1FAE5' : '#E5E7EB'}`,
            cursor: jaNoPlano || salvando ? 'default' : 'pointer',
            opacity: salvando ? 0.6 : 1,
          }}>
          {jaNoPlano
            ? <><Check size={13} strokeWidth={2.5} /> No plano de ação</>
            : <><Plus size={13} strokeWidth={2.5} /> {salvando ? 'Adicionando...' : 'Adicionar ao plano'}</>
          }
        </button>
      )}
    </div>
  )
}
