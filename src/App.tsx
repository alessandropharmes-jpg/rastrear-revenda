import { useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { precisaDefinirSenha } from './lib/supabase'
import DefinirSenha from './pages/DefinirSenha'
import { useSessao } from './lib/sessao'
import Login from './pages/Login'
import Bipagem from './pages/Bipagem'

const NOMES_PERFIL = { producao: 'Produção', estoque: 'Estoque', loja: 'Loja', admin: 'Admin' } as const

export default function App() {
  const { carregando, sessao, perfil, locais, sair } = useSessao()
  const [definirSenha, setDefinirSenha] = useState(precisaDefinirSenha)

  if (!sessao) return carregando ? <Carregando /> : <Login />
  if (definirSenha) return <DefinirSenha aoConcluir={() => setDefinirSenha(false)} />
  if (carregando) return <Carregando />

  if (!perfil?.perfil) {
    return (
      <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-4 p-6 text-center">
        <p className="text-slate-700">
          Seu acesso ainda não foi liberado. Peça a um administrador para definir seu perfil e local.
        </p>
        <button onClick={sair} className="text-teal-700 underline">
          Sair
        </button>
      </main>
    )
  }

  const local = locais.find((l) => l.id === perfil.local_id)

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between bg-teal-700 px-4 py-3 text-white">
        <div className="leading-tight">
          <div className="font-semibold">{perfil.nome ?? sessao.user.email}</div>
          <div className="text-xs opacity-80">
            {NOMES_PERFIL[perfil.perfil]}
            {local ? ` · ${local.nome}` : ''}
          </div>
        </div>
        <button onClick={sair} className="text-sm underline">
          Sair
        </button>
      </header>

      <nav className="flex gap-1 border-b border-slate-200 bg-white px-2 text-sm">
        <Aba para="/bipagem">Bipagem</Aba>
        <span className="px-3 py-2 text-slate-400" title="Próxima etapa">Lotes</span>
        <span className="px-3 py-2 text-slate-400" title="Próxima etapa">Consulta</span>
        <span className="px-3 py-2 text-slate-400" title="Próxima etapa">Painel</span>
      </nav>

      <div className="flex-1">
        <Routes>
          <Route path="/bipagem" element={<Bipagem />} />
          <Route path="*" element={<Navigate to="/bipagem" replace />} />
        </Routes>
      </div>
    </div>
  )
}

function Aba({ para, children }: { para: string; children: string }) {
  return (
    <NavLink
      to={para}
      className={({ isActive }) =>
        `px-3 py-2 ${isActive ? 'border-b-2 border-teal-700 font-semibold text-teal-800' : 'text-slate-600'}`
      }
    >
      {children}
    </NavLink>
  )
}

function Carregando() {
  return <p className="p-8 text-center text-slate-500">Carregando…</p>
}
