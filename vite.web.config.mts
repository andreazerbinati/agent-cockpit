import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Serves the renderer alone in a browser. There is no preload script there, so the renderer
// installs its in-memory mock of `window.cockpit` (src/renderer/src/mock).
export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  plugins: [react(), tailwindcss()],
  server: { port: 5199, strictPort: true, host: '127.0.0.1' }
})
