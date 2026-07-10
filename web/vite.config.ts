import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Point the dev proxy at the live SWA so `npm run dev` can call the real
// /api/db and /.auth endpoints without CORS. Read-only during the port.
// Override per-machine with VITE_API_TARGET (do not hardcode secrets).
const API_TARGET = process.env.VITE_API_TARGET ?? 'https://<your-swa-hostname>'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true, secure: true },
      '/.auth': { target: API_TARGET, changeOrigin: true, secure: true },
    },
  },
})
