import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { apiPlugin } from './server/api.js'

export default defineConfig({
  plugins: [react(), apiPlugin()],
})
