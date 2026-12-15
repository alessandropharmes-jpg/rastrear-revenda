import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const chave = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigurado = Boolean(url && chave)

// Link de convite ou de "esqueci a senha": o Supabase volta com
// #...&type=invite|recovery. Guardamos antes que o cliente limpe a URL,
// para o app pedir que a pessoa defina a própria senha.
const CHAVE_DEFINIR_SENHA = 'rastreio:definir-senha'
if (/type=(invite|recovery)/.test(window.location.hash)) {
  sessionStorage.setItem(CHAVE_DEFINIR_SENHA, '1')
}
export const precisaDefinirSenha = () => sessionStorage.getItem(CHAVE_DEFINIR_SENHA) === '1'
export const senhaDefinida = () => sessionStorage.removeItem(CHAVE_DEFINIR_SENHA)

export const supabase = createClient(url ?? 'http://localhost', chave ?? 'sem-chave', {
  auth: { persistSession: true, autoRefreshToken: true },
})
