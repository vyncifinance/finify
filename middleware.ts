import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { telaAtiva } from '@/lib/telasAtivas'
import { ehConsultorAdmin } from '@/lib/consultor'

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  console.log('[middleware] pathname:', pathname)

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user }, error } = await supabase.auth.getUser()
  console.log('[middleware] user:', user?.email ?? 'null', '| error:', error?.message ?? 'none')

  const isDashboard = pathname.startsWith('/dashboard')
  const isConsultor = pathname.startsWith('/consultor')
  const isLogin     = pathname === '/'
  const isCadastro  = pathname === '/cadastro'
  // /renovar é para quem ESTÁ logado e perdeu o acesso. Visitante não tem o
  // que fazer lá, e quem está logado não pode ser mandado para o dashboard
  // (era de lá que ele acabou de ser expulso).
  const isRenovar   = pathname === '/renovar'

  if (!user && (isDashboard || isConsultor || isRenovar)) {
    console.log('[middleware] → redirecionando para login')
    return NextResponse.redirect(new URL('/', request.url))
  }

  // Área do consultor: travada exclusivamente ao e-mail do consultor admin.
  // A checagem aqui é só UX (evita renderizar a tela) — a proteção
  // real de dados está nas policies de RLS (is_admin_consultor()).
  if (isConsultor && !ehConsultorAdmin(user?.email)) {
    console.log('[middleware] → acesso negado a /consultor, redirecionando para dashboard')
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  // Tela desligada (lib/telasAtivas.ts): volta pro Dashboard antes de renderizar.
  // Bloquear aqui, e não dentro da página, evita o flash da tela desligada aparecendo
  // por um instante — e cobre quem tem link salvo ou o PWA apontando pra ela.
  if (user && isDashboard && !telaAtiva(pathname)) {
    console.log('[middleware] → tela desligada, voltando pro dashboard')
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  if (user && (isLogin || isCadastro)) {
    console.log('[middleware] → redirecionando para dashboard')
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
