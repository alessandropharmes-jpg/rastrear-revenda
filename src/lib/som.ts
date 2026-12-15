// Bips gerados na hora (Web Audio), sem arquivos de som.
let ctx: AudioContext | null = null

/** Precisa ser chamado num toque do usuário para o iOS liberar o áudio. */
export function destravarAudio() {
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
}

function tom(freq: number, inicio: number, duracao: number) {
  if (!ctx) return
  const osc = ctx.createOscillator()
  const ganho = ctx.createGain()
  osc.type = 'square'
  osc.frequency.value = freq
  ganho.gain.value = 0.15
  osc.connect(ganho).connect(ctx.destination)
  const t = ctx.currentTime + inicio
  osc.start(t)
  osc.stop(t + duracao)
}

export function bip(nivel: 'ok' | 'aviso' | 'erro') {
  destravarAudio()
  if (nivel === 'ok') {
    tom(1400, 0, 0.09)
  } else if (nivel === 'aviso') {
    tom(900, 0, 0.1)
    tom(900, 0.15, 0.1)
  } else {
    tom(220, 0, 0.45)
    navigator.vibrate?.([200, 80, 200])
  }
}
