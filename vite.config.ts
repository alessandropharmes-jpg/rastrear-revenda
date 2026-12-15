import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { VitePWA } from 'vite-plugin-pwa'

// `npm run dev:celular` liga HTTPS (certificado autoassinado): a câmera do
// celular só abre em contexto seguro. No PC, localhost já basta.
export default defineConfig(({ mode }) => ({
  // Publicado em https://alessandropharmes-jpg.github.io/rastrear-revenda/
  base: mode === 'production' ? '/rastrear-revenda/' : '/',
  plugins: [
    react(),
    tailwindcss(),
    mode === 'celular' && basicSsl(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icone.svg'],
      manifest: {
        name: 'Rastreio Pharmes',
        short_name: 'Rastreio',
        description: 'Trilha física dos produtos de revenda por QR code',
        lang: 'pt-BR',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#0f766e',
        icons: [{ src: 'icone.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      workbox: {
        // Nunca cachear chamadas ao Supabase: a bipagem precisa do banco ao vivo.
        navigateFallbackDenylist: [/^\/rest\//, /^\/auth\//],
      },
    }),
  ],
  server: { host: true },
}))
