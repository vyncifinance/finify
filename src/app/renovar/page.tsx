'use client'

export const dynamic = 'force-dynamic'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import { Lock, Check, LogOut, Download, ArrowRight } from 'lucide-react'

// AJUSTE AQUI: para onde a família fala com você.
// Deixei como constante para não espalhar contato pelo código.
const CONTATO_WHATSAPP = '' // ex: '5547999999999' — vazio esconde o botão
const CONTATO_EMAIL    = 'contato@finify.com.br'

type Acesso = { estado: 'ativo' | 'leitura' | 'bloqueado'; acesso_ate: string | null; origem: string | null }

function formatarData(iso: string | null): string {
  if (!iso) return ''
  const [a, m, d] = iso.split('-')
  return `${d}/${m}/${a}`
}

export default function RenovarPage() {
  const [acesso, setAcesso]   = useState<Acesso | null>(null)
  const [nome, setNome]       = useState('')
  const [carregando, setCarregando] = useState(true)
  const router   = useRouter()
  const supabase = createClient()

  useEffect(() => {
    async function carregar() {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.user) { router.replace('/'); return }

      const { data: profile } = await supabase
        .from('profiles').select('nome').eq('id', session.user.id).single()
      if (profile) setNome(profile.nome || '')

      const { data } = await supabase.rpc('meu_acesso').maybeSingle()
      if (data) {
        const a = data as Acesso
        setAcesso(a)
        // Quem recuperou o acesso (você renovou enquanto a tela estava aberta)
        // não precisa ficar preso aqui.
        if (a.estado === 'ativo') { router.replace('/dashboard'); return }
      }
      setCarregando(false)
    }
    carregar()
  }, [])

  async function sair() {
    await supabase.auth.signOut()
    router.push('/')
  }

  const origem = acesso?.origem
  const titulo = origem === 'consultoria'
    ? 'Sua consultoria terminou'
    : origem === 'trial'
      ? 'Seu período de teste terminou'
      : 'Seu acesso venceu'

  const subtitulo = origem === 'consultoria'
    ? 'O acompanhamento acabou, mas tudo que vocês registraram continua aqui.'
    : 'Seus lançamentos, metas e histórico continuam salvos. Nada foi apagado.'

  const whatsUrl = CONTATO_WHATSAPP
    ? `https://wa.me/${CONTATO_WHATSAPP}?text=${encodeURIComponent(
        `Olá! Sou ${nome || 'usuário'} do Finify e quero reativar meu acesso.`)}`
    : ''

  if (carregando) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F7F9FB' }}>
        <p style={{ fontSize: '13px', color: '#94A3B8' }}>Carregando…</p>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#F7F9FB', display: 'flex', flexDirection: 'column' }}>

      {/* Hero */}
      <div style={{ background: 'linear-gradient(180deg, #06261F 0%, #0A342A 50%, #0D3F31 100%)', padding: '40px 24px 72px' }}>
        <div style={{ maxWidth: '620px', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '28px' }}>
            <div style={{
              width: '30px', height: '30px', borderRadius: '9px',
              background: 'linear-gradient(135deg, #145A45 0%, #2FB36A 100%)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(47,179,106,0.35)',
            }}>
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none">
                <path d="M4 4h12v3H7.5v2.5H13v3H7.5V16H4V4z" fill="white" fillOpacity="0.95"/>
              </svg>
            </div>
            <span style={{ fontSize: '15px', fontWeight: 700, color: '#fff', letterSpacing: '-0.3px' }}>Finify</span>
          </div>

          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: '7px',
            padding: '5px 14px', borderRadius: '999px', marginBottom: '18px',
            backgroundColor: 'rgba(47,179,106,0.12)', border: '1px solid rgba(47,179,106,0.25)',
          }}>
            <Lock size={12} strokeWidth={2} color="#58D68D" />
            <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#58D68D', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              Acesso pausado
            </span>
          </div>

          <h1 style={{ fontSize: '32px', fontWeight: 800, color: '#fff', letterSpacing: '-1.2px', lineHeight: 1.15, marginBottom: '10px' }}>
            {titulo}
          </h1>
          <p style={{ fontSize: '14.5px', color: 'rgba(255,255,255,0.72)', lineHeight: 1.55, maxWidth: '460px' }}>
            {subtitulo}{acesso?.acesso_ate ? ` Venceu em ${formatarData(acesso.acesso_ate)}.` : ''}
          </p>
        </div>
      </div>

      {/* Card */}
      <div style={{ flex: 1, padding: '0 24px 40px' }}>
        <div style={{ maxWidth: '620px', margin: '-48px auto 0' }}>
          <div style={{
            backgroundColor: '#fff', borderRadius: '24px', padding: '28px',
            border: '1px solid #ECEFF3',
            boxShadow: '0 4px 6px rgba(0,0,0,0.04), 0 12px 40px rgba(0,0,0,0.07)',
          }}>
            <h2 style={{ fontSize: '17px', fontWeight: 700, color: '#0F172A', letterSpacing: '-0.4px', marginBottom: '16px' }}>
              O que continua valendo
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '11px', marginBottom: '26px' }}>
              {[
                'Todos os seus lançamentos, metas e investimentos seguem salvos',
                'Você continua consultando e exportando seus relatórios',
                'Ao reativar, tudo volta exatamente de onde parou',
              ].map(item => (
                <div key={item} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                  <div style={{
                    width: '18px', height: '18px', borderRadius: '50%', flexShrink: 0, marginTop: '1px',
                    backgroundColor: 'rgba(47,179,106,0.12)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Check size={11} strokeWidth={2.5} color="#2FB36A" />
                  </div>
                  <span style={{ fontSize: '13.5px', color: '#475569', lineHeight: 1.5 }}>{item}</span>
                </div>
              ))}
            </div>

            <div style={{ height: '1px', backgroundColor: '#ECEFF3', margin: '0 0 24px' }} />

            <h2 style={{ fontSize: '17px', fontWeight: 700, color: '#0F172A', letterSpacing: '-0.4px', marginBottom: '6px' }}>
              Para voltar a lançar
            </h2>
            <p style={{ fontSize: '13px', color: '#6B7280', lineHeight: 1.55, marginBottom: '18px' }}>
              {origem === 'consultoria'
                ? 'Fale com seu consultor para renovar o acompanhamento ou seguir só com a ferramenta.'
                : 'Fale com a gente e a gente libera seu acesso na hora.'}
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {whatsUrl && (
                <a href={whatsUrl} target="_blank" rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '8px',
                    height: '52px', padding: '0 22px', borderRadius: '14px',
                    background: 'linear-gradient(135deg, #07271F 0%, #145A45 100%)',
                    color: '#fff', fontSize: '14px', fontWeight: 600, textDecoration: 'none',
                    boxShadow: '0 4px 16px rgba(11,59,46,0.3)',
                  }}>
                  Falar agora
                  <ArrowRight size={16} strokeWidth={2} />
                </a>
              )}
              <a href={`mailto:${CONTATO_EMAIL}?subject=${encodeURIComponent('Reativar acesso ao Finify')}`}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '8px',
                  height: '52px', padding: '0 22px', borderRadius: '14px',
                  border: '1.5px solid #E5E7EB', backgroundColor: '#fff',
                  color: '#0F172A', fontSize: '14px', fontWeight: 600, textDecoration: 'none',
                }}>
                Enviar e-mail
              </a>
              {acesso?.estado === 'leitura' && (
                <a href="/dashboard"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '8px',
                    height: '52px', padding: '0 22px', borderRadius: '14px',
                    border: '1.5px solid #E5E7EB', backgroundColor: '#fff',
                    color: '#0F172A', fontSize: '14px', fontWeight: 600, textDecoration: 'none',
                  }}>
                  <Download size={16} strokeWidth={2} />
                  Ver e exportar meus dados
                </a>
              )}
            </div>
          </div>

          <button onClick={sair}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '8px',
              marginTop: '18px', padding: '10px 14px', borderRadius: '12px',
              background: 'none', border: 'none', cursor: 'pointer',
              color: '#94A3B8', fontSize: '13px', fontWeight: 500,
            }}>
            <LogOut size={15} strokeWidth={1.75} />
            Sair da conta
          </button>
        </div>
      </div>
    </div>
  )
}
