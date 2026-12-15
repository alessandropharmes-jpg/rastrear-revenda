import { useEffect, useRef, useState } from 'react'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'

// Liga/desliga da câmera em fila: o React (StrictMode) monta e desmonta
// rápido, e a câmera não aceita abrir de novo antes de terminar de fechar.
let fila: Promise<unknown> = Promise.resolve()

interface Props {
  ativo: boolean
  onLeitura: (texto: string) => void
}

export default function LeitorQr({ ativo, onLeitura }: Props) {
  const callback = useRef(onLeitura)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    callback.current = onLeitura
  }, [onLeitura])

  useEffect(() => {
    if (!ativo) return
    let cancelado = false
    setErro(null)
    const leitor = new Html5Qrcode('leitor-qr', {
      formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
      useBarCodeDetectorIfSupported: true, // usa o BarcodeDetector nativo quando o celular tem
      verbose: false,
    })

    fila = fila
      .then(async () => {
        if (cancelado) return
        await leitor.start(
          { facingMode: 'environment' },
          {
            fps: 12,
            qrbox: (w, h) => {
              const lado = Math.floor(Math.min(w, h) * 0.7)
              return { width: lado, height: lado }
            },
          },
          (texto) => callback.current(texto),
          () => {}, // "nenhum QR neste quadro": ignorado
        )
      })
      .catch((e: unknown) => {
        if (cancelado) return
        const msg = String((e as Error)?.message ?? e)
        setErro(
          /permission|NotAllowed/i.test(msg)
            ? 'Permissão da câmera negada. Libere a câmera para este site nas configurações do navegador.'
            : 'Não foi possível abrir a câmera: ' + msg,
        )
      })

    return () => {
      cancelado = true
      fila = fila
        .then(async () => {
          if (leitor.isScanning) await leitor.stop()
          leitor.clear()
        })
        .catch(() => {})
    }
  }, [ativo])

  return (
    <div>
      <div id="leitor-qr" className={ativo ? 'overflow-hidden rounded-xl bg-black' : 'hidden'} />
      {erro && <p className="mt-2 rounded-lg bg-red-100 p-3 text-sm text-red-800">{erro}</p>}
    </div>
  )
}
