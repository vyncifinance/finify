// lib/api-auth.ts
// Autenticação compartilhada pelas rotas de API.
//
// Mesmo padrão já usado em /api/membros: valida a sessão com a anon key
// (respeitando o cookie do usuário) e só depois usa a service role para
// ler/escrever sem esbarrar em RLS. A diferença é que aqui `cookies()`
// recebe `await` — no Next 15 ela devolve Promise, e acessar sem await
// depende de um atalho de compatibilidade que já está deprecado.

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from './supabase-admin'

export type Sessao = {
  userId: string
  familiaId: string
  nome: string
  admin: SupabaseClient
}

/**
 * Devolve a sessão do usuário ou null se não houver sessão válida /
 * família associada. Quem chama decide o status HTTP.
 */
export async function autenticar(): Promise<Sessao | null> {
  const cookieStore = await cookies()

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } }
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const admin = createAdminClient()

  const { data: profile } = await admin
    .from('profiles')
    .select('familia_id, nome')
    .eq('id', user.id)
    .single()

  if (!profile?.familia_id) return null

  return {
    userId: user.id,
    familiaId: profile.familia_id,
    nome: profile.nome || '',
    admin,
  }
}

/** Soma ou subtrai dias de uma data YYYY-MM-DD, sem fuso atrapalhar. */
export function deslocarData(data: string, dias: number): string {
  const d = new Date(data + 'T12:00:00')
  d.setDate(d.getDate() + dias)
  return d.toISOString().slice(0, 10)
}
