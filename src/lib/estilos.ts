// Tokens de superfície, extraídos das telas mais recentes do produto.
//
// A fonte não é o CLAUDE.md nem o tailwind.config: é o que Movimentos e
// Investimentos de fato renderizam hoje, que é o padrão visual vigente. Enquanto
// a proposta de `tailwind.config.ts` (claude/tailwind-tokens-proposta.md) não
// for aplicada, não existe classe utilitária para isso e todo estilo é inline —
// então pelo menos o valor fica num lugar só, e não copiado em cada tela nova.
//
// Quando os tokens do Tailwind entrarem, este arquivo vira o mapa de migração:
// cada constante daqui tem um destino lá (`rounded-panel`, `shadow-card`...).

/** Fundo de página. Movimentos e Investimentos usam este cinza, não #F8FAFC. */
export const FUNDO_PAGINA = '#F7F9FB'

/** Cartão/painel padrão: 20px de raio e sombra leve. */
export const CARTAO = {
  backgroundColor: '#fff',
  borderRadius: '20px',
  border: '1px solid #ECEFF3',
  boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
} as const

/** Cartão menor, para itens dentro de um painel. */
export const CARTAO_INTERNO = {
  backgroundColor: '#fff',
  borderRadius: '16px',
  border: '1px solid #ECEFF3',
} as const

export const PAD_CARTAO        = '24px'   // desktop
export const PAD_CARTAO_MOBILE = '16px'

/** Barra de comando branca no topo da tela (padrão novo de Movimentos). */
export const BARRA_COMANDO = {
  backgroundColor: '#fff',
  borderBottom: '1px solid #ECEFF3',
} as const

export const LARGURA_CONTEUDO = '1360px'

/** Botão de ação principal. */
export const CTA = {
  display: 'flex',
  alignItems: 'center',
  gap: '7px',
  height: '44px',
  padding: '0 18px',
  border: 'none',
  borderRadius: '14px',
  background: 'linear-gradient(135deg, #07271F 0%, #145A45 100%)',
  boxShadow: '0 4px 16px rgba(11,59,46,0.3)',
  cursor: 'pointer',
  fontSize: '13.5px',
  fontWeight: 600,
  color: '#fff',
  flexShrink: 0,
} as const

/** Botão secundário, mesma altura do CTA. */
export const BOTAO_SECUNDARIO = {
  display: 'flex',
  alignItems: 'center',
  gap: '7px',
  height: '44px',
  padding: '0 16px',
  borderRadius: '14px',
  border: '1px solid #E5E7EB',
  backgroundColor: '#fff',
  color: '#145A45',
  fontSize: '13.5px',
  fontWeight: 600,
  cursor: 'pointer',
  flexShrink: 0,
} as const

/** Grupo segmentado (seletor de mês do Movimentos, abas, janelas). */
export const SEGMENTADO = {
  display: 'flex',
  alignItems: 'center',
  gap: '2px',
  padding: '3px',
  backgroundColor: '#F1F4F7',
  borderRadius: '11px',
} as const

export function itemSegmentado(ativo: boolean) {
  return {
    height: '30px',
    padding: '0 12px',
    border: 'none',
    borderRadius: '8px',
    backgroundColor: ativo ? '#fff' : 'transparent',
    color: ativo ? '#0F172A' : '#6B7280',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
    boxShadow: ativo ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
    whiteSpace: 'nowrap' as const,
  }
}

// Verde como tinta sobre branco.
//
// claude/tailwind-tokens-proposta.md mediu: #2FB36A dá 2,7:1 sobre branco e
// reprova nos dois patamares da WCAG. Então o acento continua sendo #2FB36A
// como área e sobre fundo escuro, e como TEXTO entram os dois passos legíveis.
export const VERDE_TEXTO  = '#145A45'   // 8,15:1 — texto pequeno
export const VERDE_NUMERO = '#1E9E5F'   // 3,44:1 — número grande (24px+) e marca de gráfico
