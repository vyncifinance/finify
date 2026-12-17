'use client'

// Como a nota foi formada. É o que separa "a ferramenta disse 62" de "a
// ferramenta mostrou por quê" — e é o que o consultor usa na conversa com a
// família.
//
// Pilar sem dado aparece cinza, com o motivo escrito. Não aparece com zero:
// zero seria uma afirmação sobre a família.

import ProgressBar from '@/components/ProgressBar'
import { CORES_ESTADO } from '@/lib/relatorioCores'
import type { Pilar } from '@/lib/financeiro/score'

function corDoPilar(p: Pilar): string {
  if (!p.temDados) return '#CBD5E1'
  const razao = p.peso > 0 ? p.pontos / p.peso : 0
  if (razao >= 0.75) return CORES_ESTADO.positivo
  if (razao >= 0.45) return CORES_ESTADO.atencao
  return CORES_ESTADO.negativo
}

export default function ListaPilares({ pilares, detalhado = false }: { pilares: Pilar[]; detalhado?: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      {pilares.map(p => {
        const cor = corDoPilar(p)
        const pct = p.temDados && p.peso > 0 ? (p.pontos / p.peso) * 100 : 0
        return (
          <div key={p.chave}>
            <div className="flex items-baseline justify-between mb-1.5 gap-3">
              <span className="text-sm font-medium" style={{ color: p.temDados ? '#0F172A' : '#94A3B8' }}>
                {p.rotulo}
              </span>
              <span className="text-xs font-semibold flex-shrink-0" style={{ color: p.temDados ? cor : '#94A3B8' }}>
                {p.temDados ? `${p.pontos.toFixed(1)} / ${p.peso}` : 'sem dados'}
              </span>
            </div>
            <ProgressBar pct={pct} cor={cor} />

            {!p.temDados && p.motivo && (
              <p className="text-xs mt-1.5" style={{ color: '#94A3B8' }}>{p.motivo}</p>
            )}

            {detalhado && p.temDados && (
              <div className="flex flex-col gap-1 mt-2">
                {p.itens.filter(i => i.temDados).map(i => (
                  <div key={i.chave} className="flex items-baseline justify-between gap-3">
                    <span className="text-xs" style={{ color: '#64748B' }}>{i.detalhe || i.rotulo}</span>
                    <span className="text-xs flex-shrink-0" style={{ color: '#94A3B8' }}>
                      {i.pontos.toFixed(1)}/{i.maximo}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
