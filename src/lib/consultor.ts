// Quem é o consultor administrador do Finify.
//
// O endereço estava escrito à mão em dois lugares (middleware.ts e a tela de
// Perfil) e passaria a um terceiro com o atalho na sidebar. Três cópias é como
// uma delas fica para trás: no dia em que o endereço mudar, o botão some e a
// rota continua liberada — ou o contrário, que é pior. Aqui existe uma
// definição só, no mesmo espírito de lib/telasAtivas.ts.
//
// A trava de verdade continua sendo o RLS do Supabase: `is_admin_consultor()`
// (sql/002) compara este mesmo endereço do lado do banco, e `eh_admin()`
// (sql/012) aceita também `profiles.role = 'admin'`. O que mora aqui é a
// camada de UX — decide o que renderizar e o que redirecionar, nunca o que o
// banco deixa ler. Se esta checagem falhar, o Postgres recusa do mesmo jeito.
//
// Para abrir o painel a mais de um consultor, o caminho é `profiles.role`, que
// `eh_admin()` já aceita — não é acrescentar endereço aqui.

export const EMAIL_CONSULTOR_ADMIN = 'hudson.fix@gmail.com'

/**
 * `true` quando o e-mail autenticado é o do consultor administrador.
 *
 * A comparação normaliza caixa e espaços: o Supabase grava o e-mail em
 * minúsculas, mas um endereço digitado como "Hudson.Fix@Gmail.com" em algum
 * fluxo de cadastro não pode virar um bloqueio silencioso de acesso.
 */
export function ehConsultorAdmin(email: string | null | undefined): boolean {
  if (!email) return false
  return email.trim().toLowerCase() === EMAIL_CONSULTOR_ADMIN
}
