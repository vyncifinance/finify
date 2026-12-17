'use client'

// O indicador que carrega a tela. Um arco só, um número grande, um rótulo.
//
// Deliberadamente sem semáforo de três bolinhas e sem ícone: a cor do arco já
// diz o estado, e o número ao lado já diz o quanto. Qualquer enfeite a mais
// aqui compete com a informação.

import { CLASSIFICACAO_CONFIG, type Score } from '@/lib/financeiro/score'

const RAIO = 54
const ESPESSURA = 9

export default function NotaSaude({ score, tamanho = 'grande' }: { score: Score; tamanho?: 'grande' | 'compacto' }) {
  const cfg = CLASSIFICACAO_CONFIG[score.classificacao]
  const nota = score.nota

  // Semicírculo: 180 graus de arco, aberto para cima.
  const comprimento = Math.PI * RAIO
  const preenchido = nota !== null ? (Math.min(Math.max(nota, 0), 100) / 100) * comprimento : 0

  const largura = RAIO * 2 + ESPESSURA * 2
  const altura = RAIO + ESPESSURA * 2 + 4

  if (tamanho === 'compacto') {
    return (
      <div className="flex items-center gap-3">
        <span style={{ fontSize: '28px', fontWeight: 700, color: nota === null ? '#94A3B8' : cfg.cor, letterSpacing: '-1px', lineHeight: 1 }}>
          {nota === null ? '—' : Math.round(nota)}
        </span>
        <div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full"
            style={{ color: cfg.cor, backgroundColor: cfg.fundo }}>
            {cfg.label}
          </span>
          <p style={{ fontSize: '10.5px', color: '#94A3B8', marginTop: '4px' }}>
            {score.mesesAvaliados} {score.mesesAvaliados === 1 ? 'mês avaliado' : 'meses avaliados'}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center">
      <div style={{ position: 'relative', width: largura, height: altura }}>
        <svg width={largura} height={altura} viewBox={`0 0 ${largura} ${altura}`}>
          <path
            d={`M ${ESPESSURA} ${RAIO + ESPESSURA} A ${RAIO} ${RAIO} 0 0 1 ${largura - ESPESSURA} ${RAIO + ESPESSURA}`}
            fill="none" stroke="#F1F5F9" strokeWidth={ESPESSURA} strokeLinecap="round"
          />
          {nota !== null && (
            <path
              d={`M ${ESPESSURA} ${RAIO + ESPESSURA} A ${RAIO} ${RAIO} 0 0 1 ${largura - ESPESSURA} ${RAIO + ESPESSURA}`}
              fill="none" stroke={cfg.cor} strokeWidth={ESPESSURA} strokeLinecap="round"
              strokeDasharray={`${preenchido} ${comprimento}`}
              style={{ transition: 'stroke-dasharray 0.4s ease-out' }}
            />
          )}
        </svg>
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: 0,
          display: 'flex', flexDirection: 'column', alignItems: 'center',
        }}>
          <span style={{ fontSize: '38px', fontWeight: 800, color: nota === null ? '#94A3B8' : '#0F172A', letterSpacing: '-1.6px', lineHeight: 1 }}>
            {nota === null ? '—' : Math.round(nota)}
          </span>
          <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#94A3B8', letterSpacing: '0.08em', textTransform: 'uppercase', marginTop: '2px' }}>
            de 100
          </span>
        </div>
      </div>

      <span className="text-sm font-semibold px-3.5 py-1.5 rounded-full mt-3"
        style={{ color: cfg.cor, backgroundColor: cfg.fundo }}>
        {cfg.label}
      </span>

      <p className="text-xs text-center mt-2.5" style={{ color: '#94A3B8', maxWidth: '220px' }}>
        {score.nota === null
          ? 'Sem meses fechados com lançamento'
          : score.limitadoPorHistorico
            ? `Leitura provisória: ${score.mesesAvaliados} ${score.mesesAvaliados === 1 ? 'mês fechado' : 'meses fechados'}, de três necessários`
            : score.cobertura < 1
              ? `${Math.round(score.cobertura * 100)}% dos indicadores com dado · ${score.mesesAvaliados} meses`
              : `${score.mesesAvaliados} meses avaliados`}
      </p>
    </div>
  )
}
