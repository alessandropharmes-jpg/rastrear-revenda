import { useState, type FormEvent } from 'react'
import { emailValido, traduzirErroAuth } from '../lib/erros'
import { supabase, supabaseConfigurado } from '../lib/supabase'

export default function Login() {
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  async function entrar(e: FormEvent) {
    e.preventDefault()
    setErro(null)
    setAviso(null)
    if (!emailValido(email)) return setErro('Digite o e-mail completo (ex.: nome@empresa.com), não o nome.')
    setEnviando(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })
    setEnviando(false)
    if (error) setErro(traduzirErroAuth(error.message))
  }


  // Primeiro acesso (conta criada por convite, ainda sem senha) ou senha esquecida:
  // o Supabase manda um link que abre a tela "Defina sua senha".
  async function enviarLink() {
    setErro(null)
    setAviso(null)
    if (!emailValido(email)) return setErro('Digite seu e-mail completo no campo acima (ex.: nome@empresa.com) e clique de novo.')
    setEnviando(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin + import.meta.env.BASE_URL,
    })
    setEnviando(false)
    if (error) return setErro(traduzirErroAuth(error.message))
    setAviso('Se este e-mail estiver cadastrado, chegará um link para você definir a senha. Veja também o spam.')
  }

  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-6 p-6">
      <div className="text-center">
        <img src={`${import.meta.env.BASE_URL}icone.svg`} alt="" className="mx-auto mb-3 h-16 w-16" />
        <h1 className="text-2xl font-bold text-slate-800">Rastreio Pharmes</h1>
        <p className="text-sm text-slate-500">Trilha física dos produtos de revenda</p>
      </div>

      {!supabaseConfigurado && (
        <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
          Supabase não configurado: crie o arquivo <code>.env.local</code> a partir do <code>.env.example</code>.
        </p>
      )}

      <form onSubmit={entrar} noValidate className="flex flex-col gap-3">
        <input
          type="email"
          name="email"
          inputMode="email"
          autoComplete="email"
          placeholder="E-mail"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          className="rounded-lg border border-slate-300 px-4 py-3 text-base"
        />
        <input
          type="password"
          autoComplete="current-password"
          placeholder="Senha"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          required
          className="rounded-lg border border-slate-300 px-4 py-3 text-base"
        />
        {erro && <p className="text-sm text-red-600">{erro}</p>}
        <button
          disabled={enviando}
          className="rounded-lg bg-teal-700 py-3 font-semibold text-white disabled:opacity-60"
        >
          {enviando ? 'Aguarde…' : 'Entrar'}
        </button>
        <button type="button" onClick={enviarLink} disabled={enviando} className="text-sm text-teal-800 underline">
          Primeiro acesso / esqueci minha senha
        </button>
        {aviso && <p className="rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{aviso}</p>}
      </form>
    </main>
  )
}
