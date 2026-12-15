import { useState, type FormEvent } from 'react'
import { traduzirErroAuth } from '../lib/erros'
import { senhaDefinida, supabase } from '../lib/supabase'

/** Aparece depois de abrir o link de convite (ou de recuperação) do e-mail. */
export default function DefinirSenha({ aoConcluir }: { aoConcluir: () => void }) {
  const [senha, setSenha] = useState('')
  const [confirmacao, setConfirmacao] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setErro(null)
    if (senha.length < 8) return setErro('Use pelo menos 8 caracteres.')
    if (senha !== confirmacao) return setErro('As senhas não conferem.')
    setEnviando(true)
    const { error } = await supabase.auth.updateUser({ password: senha })
    setEnviando(false)
    if (error) return setErro(traduzirErroAuth(error.message))
    senhaDefinida()
    aoConcluir()
  }

  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-6 p-6">
      <div className="text-center">
        <img src={`${import.meta.env.BASE_URL}icone.svg`} alt="" className="mx-auto mb-3 h-16 w-16" />
        <h1 className="text-2xl font-bold text-slate-800">Defina sua senha</h1>
        <p className="text-sm text-slate-500">Você vai usá-la para entrar no app daqui em diante.</p>
      </div>
      <form onSubmit={salvar} className="flex flex-col gap-3">
        <input
          type="password"
          autoComplete="new-password"
          placeholder="Nova senha"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          required
          className="rounded-lg border border-slate-300 px-4 py-3 text-base"
        />
        <input
          type="password"
          autoComplete="new-password"
          placeholder="Repita a senha"
          value={confirmacao}
          onChange={(e) => setConfirmacao(e.target.value)}
          required
          className="rounded-lg border border-slate-300 px-4 py-3 text-base"
        />
        {erro && <p className="text-sm text-red-600">{erro}</p>}
        <button disabled={enviando} className="rounded-lg bg-teal-700 py-3 font-semibold text-white disabled:opacity-60">
          {enviando ? 'Salvando…' : 'Salvar senha'}
        </button>
      </form>
    </main>
  )
}
