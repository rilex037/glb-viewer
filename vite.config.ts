import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

/* Public base of the built app. Every emitted URL (JS, CSS, textures) starts with it.
-  - VITE_BASE            explicit override, e.g. https://my-app.vercel.app/
-  - Vercel production    https://<production domain>/  (so the app still loads when another site proxies or embeds it)
-  - otherwise            /                              (dev, previews, plain hosting) */
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
const base = process.env.VITE_BASE || (process.env.VERCEL_ENV === 'production' && vercelHost ? `https://${vercelHost}/` : '/')

export default defineConfig({
  base,
  assetsInclude: ['**/*.exr', '**/*.hdr'],
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
