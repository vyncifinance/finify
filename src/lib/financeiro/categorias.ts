// Grupo de essencialidade das categorias de despesa.
//
// Existe porque dois indicadores do módulo de saúde financeira não fecham sem
// ele: "quantos meses de despesa essencial a reserva cobre" e "quais categorias
// têm potencial de redução". Sem essa classificação os dois viram chute, e o
// documento de especificação é explícito: não inventar dado.
//
// Não virou tabela no banco de propósito. É regra de negócio, não dado da
// família — se amanhã Lazer passar a contar como essencial, isso é uma decisão
// de produto que vale para todo mundo, não um campo que cada família preenche.
//
// A lista espelha CATEGORIAS_DESPESA de dashboard/movimentos/page.tsx. Categoria
// nova lá precisa de uma linha aqui, senão cai em 'nao_essencial' pelo fallback
// (escolha conservadora: aparece como potencial de redução e alguém percebe,
// em vez de sumir silenciosamente da conta da reserva).

export type GrupoCategoria =
  | 'essencial'      // moradia, comida, saúde, transporte, educação — não se corta
  | 'nao_essencial'  // onde mora o potencial de redução
  | 'divida'         // parcelas, empréstimos, financiamentos
  | 'poupanca'       // saiu da conta mas continua sendo patrimônio da família
  | 'dizimo'         // compromisso assumido, não gasto a cortar
  | 'neutro'         // consolidado de fatura e afins — nunca entra em soma

export const GRUPO_POR_CATEGORIA: Record<string, GrupoCategoria> = {
  // Essenciais
  'Alimentação': 'essencial',
  'Moradia':     'essencial',
  'Transporte':  'essencial',
  'Saúde':       'essencial',
  'Farmácia':    'essencial',
  'Educação':    'essencial',
  'Estudos':     'essencial',
  'Consertos':   'essencial',

  // Não essenciais — é aqui que o diagnóstico procura corte
  'Lazer':        'nao_essencial',
  'Estética':     'nao_essencial',
  'Presente':     'nao_essencial',
  'Eletrônicos':  'nao_essencial',
  'Vestuário':    'nao_essencial',
  'Pet':          'nao_essencial',
  'Serviços':     'nao_essencial',
  'Doações':      'nao_essencial',
  'Outros':       'nao_essencial',

  // Dívida
  'Empréstimos e financiamentos': 'divida',

  // Poupança — dinheiro que mudou de lugar, não que acabou
  'Investimentos': 'poupanca',

  // Compromisso
  'Dízimo': 'dizimo',

  // O lançamento de categoria 'Cartão de Crédito' debitado de conta que não é
  // cartão é o consolidado "Pagamento de fatura" e já foi descartado em
  // normalizar.ts. O que sobra com essa categoria é compra em cartão sem
  // categoria real — raro, e não dá pra classificar.
  'Cartão de Crédito': 'neutro',
}

export function grupoDe(categoria: string): GrupoCategoria {
  return GRUPO_POR_CATEGORIA[categoria] ?? 'nao_essencial'
}

export function ehEssencial(categoria: string): boolean {
  return grupoDe(categoria) === 'essencial'
}

/** Categorias onde faz sentido o diagnóstico sugerir corte. */
export function aceitaCorte(categoria: string): boolean {
  return grupoDe(categoria) === 'nao_essencial'
}

export const ROTULO_GRUPO: Record<GrupoCategoria, string> = {
  essencial:     'Essencial',
  nao_essencial: 'Não essencial',
  divida:        'Dívida',
  poupanca:      'Poupança',
  dizimo:        'Dízimo',
  neutro:        'Não classificado',
}
