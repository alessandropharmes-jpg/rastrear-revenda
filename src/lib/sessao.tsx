import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Local, Perfil } from './tipos'

interface Sessao {
  carregando: boolean
  sessao: Session | null
  perfil: Perfil | null
  locais: Local[]
  sair: () => Promise<void>
}

const Contexto = createContext<Sessao | null>(null)

export function SessaoProvider({ children }: { children: ReactNode }) {
  const [carregando, setCarregando] = useState(true)
  const [sessao, setSessao] = useState<Session | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [locais, setLocais] = useState<Local[]>([])

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSessao(data.session)
      if (!data.session) setCarregando(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_evento, s) => setSessao(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = sessao?.user.id
  useEffect(() => {
    if (!uid) {
      setPerfil(null)
      setLocais([])
      return
    }
    let vivo = true
    setCarregando(true)
    void Promise.all([
      supabase.from('perfis').select('id, nome, perfil, local_id').eq('id', uid).maybeSingle(),
      supabase.from('locais').select('id, nome, tipo, ativo').eq('ativo', true).order('nome'),
    ]).then(([p, l]) => {
      if (!vivo) return
      setPerfil((p.data as Perfil | null) ?? null)
      setLocais((l.data as Local[] | null) ?? [])
      setCarregando(false)
    })
    return () => {
      vivo = false
    }
  }, [uid])

  const sair = async () => {
    await supabase.auth.signOut()
  }

  return <Contexto.Provider value={{ carregando, sessao, perfil, locais, sair }}>{children}</Contexto.Provider>
}

export function useSessao() {
  const c = useContext(Contexto)
  if (!c) throw new Error('useSessao fora do SessaoProvider')
  return c
}
