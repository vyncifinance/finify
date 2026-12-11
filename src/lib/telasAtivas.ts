// Quais telas do app estão ligadas.
//
// A ideia é manter o produto no essencial — Dashboard, Movimentos, Metas,
// Investimentos e Perfil — sem jogar fora o que já foi construído. As telas
// desligadas continuam no repositório, inteiras: elas só não aparecem no menu e,
// se alguém digitar a URL (ou tiver um link salvo, ou o app instalado apontando
// pra ela), o middleware manda pro Dashboard antes de renderizar qualquer coisa.
//
// Religar uma tela é mover uma linha daqui de baixo para cima. Nada além disso.

/** Telas que o usuário pode abrir. */
export const TELAS_ATIVAS = [
  '/dashboard',
  '/dashboard/movimentos',
  '/dashboard/metas',
  '/dashboard/investimentos',
  '/dashboard/perfil',
] as const

/**
 * Telas desligadas. Ficam listadas de propósito, em vez de apenas ausentes:
 * assim dá pra ver num lugar só o que existe e está fora do ar.
 *
 * - linha-do-tempo, importar e previsao: fora do essencial por enquanto.
 * - patrimonio e ajuda: já estavam fora do menu, sem link nenhum apontando
 *   pra elas; aqui ficam bloqueadas por URL também.
 */
export const TELAS_DESLIGADAS = [
  '/dashboard/linha-do-tempo',
  '/dashboard/importar',
  '/dashboard/previsao',
  '/dashboard/patrimonio',
  '/dashboard/ajuda',
] as const

/**
 * `true` quando a rota pode ser aberta.
 *
 * Compara o caminho exato ou um subcaminho (`/dashboard/importar/123` também é
 * Importar), e nunca por prefixo solto de texto: `/dashboard/metas-antigas` não
 * pode ser confundido com `/dashboard/metas`.
 */
export function telaAtiva(pathname: string): boolean {
  const limpo = pathname.replace(/\/+$/, '') || '/dashboard'
  return !TELAS_DESLIGADAS.some(t => limpo === t || limpo.startsWith(t + '/'))
}
