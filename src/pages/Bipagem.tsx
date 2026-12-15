import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import LeitorQr from '../components/LeitorQr'
import { useSessao } from '../lib/sessao'
import { bip, destravarAudio } from '../lib/som'
import { supabase } from '../lib/supabase'
import { OPERACOES, type RespostaBipagem, type TipoMovimento } from '../lib/tipos'

interface Leitura {
  id: number
  codigo: string
  hora: Date
  operacao: string
  resp: RespostaBipagem
}

interface Pendente {
  produto_nome: string
  numero_lote: string
  validade: string
  quantidade: number
  atrasado: boolean
}

// A câmera lê o mesmo QR várias vezes por segundo; ignora repetição nesse intervalo.
const JANELA_REPETICAO_MS = 3000

export default function Bipagem() {
  const { perfil, locais } = useSessao()
  const ehAdmin = perfil?.perfil === 'admin'

  const [localId, setLocalId] = useState(perfil?.local_id ?? '')
  const local = locais.find((l) => l.id === localId)

  const operacoes = useMemo(
    () => OPERACOES.filter((o) => perfil?.perfil && o.perfis.includes(perfil.perfil) && local && o.localTipo.includes(local.tipo)),
    [perfil, local],
  )
  const [tipoOp, setTipoOp] = useState<TipoMovimento | ''>('')
  const operacao = operacoes.find((o) => o.tipo === tipoOp) ?? operacoes[0]

  const [destinoId, setDestinoId] = useState('')
  const [motivo, setMotivo] = useState('')
  const [camera, setCamera] = useState(false)
  const [manual, setManual] = useState('')
  const [leituras, setLeituras] = useState<Leitura[]>([])
  const [processando, setProcessando] = useState(0)
  const [pendentes, setPendentes] = useState<Pendente[] | null>(null)

  const destinos = locais.filter((l) => operacao?.destino && l.tipo === operacao.destino && l.id !== localId)
  const falta =
    !local ? 'Escolha o local em que você está.'
    : !operacao ? 'Nenhuma operação disponível para este local.'
    : operacao.destino && !destinoId ? 'Escolha o destino.'
    : operacao.motivo === 'obrigatorio' && !motivo.trim() ? 'Informe o motivo.'
    : null

  // Troca de operação/destino = nova sessão de contagem.
  const chaveSessao = `${localId}|${operacao?.tipo}|${destinoId}`
  useEffect(() => {
    setLeituras([])
    vistos.current.clear()
  }, [chaveSessao])

  useEffect(() => {
    if (destinos.length === 1 && destinoId !== destinos[0].id) setDestinoId(destinos[0].id)
  }, [destinos, destinoId])

  // ---- fila de leituras: uma chamada ao banco por vez, na ordem ----
  const vistos = useRef(new Map<string, number>())
  const fila = useRef<string[]>([])
  const rodando = useRef(false)
  const contexto = useRef({ operacao, destinoId, motivo, localId })
  contexto.current = { operacao, destinoId, motivo, localId }
  const seq = useRef(0)

  const carregarPendentes = useCallback(async () => {
    if (operacao?.tipo !== 'recebimento_loja' || !localId) {
      setPendentes(null)
      return
    }
    const { data } = await supabase
      .from('v_em_transito')
      .select('produto_nome, numero_lote, validade, atrasado')
      .eq('destino_id', localId)
    const grupos = new Map<string, Pendente>()
    for (const r of (data ?? []) as Omit<Pendente, 'quantidade'>[]) {
      const k = r.produto_nome + '|' + r.numero_lote
      const g = grupos.get(k) ?? { ...r, quantidade: 0, atrasado: false }
      g.quantidade++
      g.atrasado ||= r.atrasado
      grupos.set(k, g)
    }
    setPendentes([...grupos.values()].sort((a, b) => a.produto_nome.localeCompare(b.produto_nome)))
  }, [operacao?.tipo, localId])

  useEffect(() => {
    void carregarPendentes()
  }, [carregarPendentes])

  const processarFila = useCallback(async () => {
    if (rodando.current) return
    rodando.current = true
    while (fila.current.length) {
      const codigo = fila.current.shift()!
      const c = contexto.current
      setProcessando(fila.current.length + 1)
      let resp: RespostaBipagem
      const { data, error } = await supabase.rpc('bipar', {
        p_codigo: codigo,
        p_operacao: c.operacao!.tipo,
        p_destino_id: c.operacao!.destino ? c.destinoId : null,
        p_motivo: c.motivo.trim() || null,
        p_local_id: ehAdmin ? c.localId : null,
      })
      if (error) resp = { nivel: 'erro', mensagem: 'Falha de conexão: ' + error.message }
      else resp = data as RespostaBipagem
      bip(resp.nivel)
      setLeituras((l) => [
        { id: ++seq.current, codigo, hora: new Date(), operacao: c.operacao!.rotulo, resp },
        ...l.slice(0, 199),
      ])
    }
    setProcessando(0)
    rodando.current = false
    void carregarPendentes()
  }, [ehAdmin, carregarPendentes])

  const registrar = useCallback(
    (bruto: string) => {
      const codigo = bruto.trim().toUpperCase()
      if (!codigo || falta) return
      const agora = Date.now()
      const ultimo = vistos.current.get(codigo)
      vistos.current.set(codigo, agora)
      if (ultimo && agora - ultimo < JANELA_REPETICAO_MS) return
      fila.current.push(codigo)
      void processarFila()
    },
    [falta, processarFila],
  )

  function enviarManual(e: FormEvent) {
    e.preventDefault()
    destravarAudio()
    vistos.current.delete(manual.trim().toUpperCase()) // digitado: sempre envia
    registrar(manual)
    setManual('')
  }

  const totais = useMemo(() => {
    const t = { potes: 0, ok: 0, aviso: 0, erro: 0 }
    for (const l of leituras) {
      t.potes += l.resp.aplicados ?? 0
      t[l.resp.nivel]++
    }
    return t
  }, [leituras])

  return (
    <main className="flex flex-col gap-4 p-4">
      {ehAdmin && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-slate-600">Operando em</span>
          <select value={localId} onChange={(e) => setLocalId(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="">Escolha…</option>
            {locais.filter((l) => l.tipo !== 'producao').map((l) => (
              <option key={l.id} value={l.id}>{l.nome}</option>
            ))}
          </select>
        </label>
      )}

      <section className="grid grid-cols-2 gap-2">
        {operacoes.map((o) => (
          <button
            key={o.tipo}
            onClick={() => { destravarAudio(); setTipoOp(o.tipo); setMotivo('') }}
            className={`rounded-lg border px-3 py-3 text-sm font-medium ${
              o.tipo === operacao?.tipo ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            {o.rotulo}
          </button>
        ))}
      </section>

      {operacao?.destino && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-slate-600">Destino</span>
          <select value={destinoId} onChange={(e) => setDestinoId(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="">Escolha…</option>
            {destinos.map((l) => (
              <option key={l.id} value={l.id}>{l.nome}</option>
            ))}
          </select>
        </label>
      )}

      {operacao?.motivo && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-slate-600">
            Motivo {operacao.motivo === 'obrigatorio' ? '(obrigatório)' : '(opcional)'} — vale para todas as bipadas abaixo
          </span>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" />
        </label>
      )}

      {/* Contador */}
      <section className="grid grid-cols-4 gap-2 text-center">
        <Contador valor={totais.potes} rotulo="potes" cor="text-teal-800" destaque />
        <Contador valor={totais.ok} rotulo="ok" cor="text-green-700" />
        <Contador valor={totais.aviso} rotulo="avisos" cor="text-amber-600" />
        <Contador valor={totais.erro} rotulo="erros" cor="text-red-700" />
      </section>

      {falta ? (
        <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900">{falta}</p>
      ) : (
        <>
          <button
            onClick={() => { destravarAudio(); setCamera((c) => !c) }}
            className={`rounded-xl py-4 text-lg font-bold ${camera ? 'bg-slate-700 text-white' : 'bg-teal-700 text-white'}`}
          >
            {camera ? 'Parar câmera' : `Bipar: ${operacao!.rotulo}`}
          </button>
          {leituras[0] && (
            <div
              key={leituras[0].id}
              className={`rounded-xl p-3 text-center font-semibold text-white ${
                leituras[0].resp.nivel === 'ok' ? 'bg-green-600' : leituras[0].resp.nivel === 'aviso' ? 'bg-amber-500' : 'bg-red-600'
              }`}
            >
              <div className="font-mono text-sm opacity-90">{leituras[0].codigo}</div>
              <div>{leituras[0].resp.mensagem}</div>
            </div>
          )}
          <LeitorQr ativo={camera} onLeitura={registrar} />
          <form onSubmit={enviarManual} className="flex gap-2">
            <input
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="Digitar código (ou leitor USB)"
              autoCapitalize="characters"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono"
            />
            <button className="rounded-lg border border-teal-700 px-4 font-medium text-teal-800">OK</button>
          </form>
        </>
      )}

      {processando > 0 && <p className="text-center text-sm text-slate-500">Registrando… ({processando} na fila)</p>}

      {pendentes && (
        <section className="rounded-lg border border-slate-200 bg-white p-3">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">
            Em trânsito para cá, ainda não recebido ({pendentes.reduce((s, p) => s + p.quantidade, 0)})
          </h2>
          {pendentes.length === 0 ? (
            <p className="text-sm text-slate-500">Nada pendente.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {pendentes.map((p) => (
                <li key={p.produto_nome + p.numero_lote} className="flex justify-between py-1">
                  <span>
                    {p.produto_nome} <span className="text-slate-500">· lote {p.numero_lote}</span>
                    {p.atrasado && <span className="ml-1 rounded bg-red-100 px-1 text-xs text-red-700">+2 dias</span>}
                  </span>
                  <span className="font-semibold">{p.quantidade}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Histórico da sessão */}
      <section className="flex flex-col gap-2">
        {leituras.length > 0 && (
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-700">Leituras desta sessão</h2>
            <button onClick={() => { setLeituras([]); vistos.current.clear() }} className="text-sm text-slate-500 underline">
              Zerar
            </button>
          </div>
        )}
        {leituras.map((l) => (
          <article
            key={l.id}
            className={`rounded-lg border-l-4 bg-white p-3 text-sm shadow-sm ${
              l.resp.nivel === 'ok' ? 'border-green-600' : l.resp.nivel === 'aviso' ? 'border-amber-500' : 'border-red-600'
            }`}
          >
            <div className="flex justify-between gap-2">
              <span className="font-mono font-semibold">{l.codigo}</span>
              <span className="text-xs text-slate-400">{l.hora.toLocaleTimeString('pt-BR')}</span>
            </div>
            {l.resp.produto && (
              <div className="text-slate-600">
                {l.resp.produto} · lote {l.resp.lote}
                {l.resp.validade && ` · val. ${new Date(l.resp.validade + 'T12:00').toLocaleDateString('pt-BR')}`}
              </div>
            )}
            <div className={l.resp.nivel === 'erro' ? 'text-red-700' : l.resp.nivel === 'aviso' ? 'text-amber-700' : 'text-green-700'}>
              {l.resp.mensagem}
            </div>
          </article>
        ))}
      </section>
    </main>
  )
}

function Contador({ valor, rotulo, cor, destaque }: { valor: number; rotulo: string; cor: string; destaque?: boolean }) {
  return (
    <div className={`rounded-lg bg-white p-2 shadow-sm ${destaque ? 'ring-2 ring-teal-700' : ''}`}>
      <div className={`text-2xl font-bold ${cor}`}>{valor}</div>
      <div className="text-xs text-slate-500">{rotulo}</div>
    </div>
  )
}
