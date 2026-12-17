/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

function pdfPreviewAssets(): Plugin {
  const require = createRequire(import.meta.url)
  const packageRoot = path.dirname(require.resolve('pdfjs-dist/package.json'))
  return {
    name: 'pdf-preview-assets',
    apply: 'build',
    generateBundle() {
      for (const folder of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
        for (const entry of readdirSync(path.join(packageRoot, folder), { withFileTypes: true })) {
          if (!entry.isFile()) continue
          this.emitFile({
            type: 'asset',
            fileName: `pdf-preview-assets/${folder}/${entry.name}`,
            source: readFileSync(path.join(packageRoot, folder, entry.name)),
          })
        }
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = process.env.VITE_DEV_API_PROXY_TARGET || env.VITE_DEV_API_PROXY_TARGET || 'http://localhost:18080'
  const localApi = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(apiTarget).hostname)
  return {
  plugins: [
    react(),
    tailwindcss(),
    pdfPreviewAssets(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './app'),
    },
  },
  test: {
    include: ['app/**/*.test.{ts,tsx}', 'app/__tests__/**/*.test.{ts,tsx}'],
    exclude: ['tests/**', 'node_modules/**'],
    environment: 'jsdom',
  },

  // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
  assetsInclude: ['**/*.svg', '**/*.csv'],
  server: {
    host: '0.0.0.0',
    port: 17173,
    strictPort: true,
    hmr: {
      host: '127.0.0.1',
      port: 17173,
      protocol: 'ws',
    },
    proxy: {
      '/api': {
        target: apiTarget,
        // Keep the browser-facing Host for same-origin requests to the local backend.
        changeOrigin: !localApi,
        headers: {
          'x-api-key': process.env.APP_API_KEY || env.APP_API_KEY || process.env.VITE_API_KEY || env.VITE_API_KEY || '',
        },
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replaceAll('\\', '/');

          if (!normalizedId.includes('/node_modules/')) return undefined;

          if (
            normalizedId.includes('/node_modules/@radix-ui/') ||
            normalizedId.includes('/node_modules/cmdk/') ||
            normalizedId.includes('/node_modules/vaul/')
          ) {
            return 'vendor-ui';
          }

          if (
            normalizedId.includes('/node_modules/recharts/') ||
            normalizedId.includes('/node_modules/d3-') ||
            normalizedId.includes('/node_modules/victory-vendor/')
          ) {
            return 'vendor-charts';
          }

          if (
            normalizedId.includes('/node_modules/react/') ||
            normalizedId.includes('/node_modules/react-dom/') ||
            normalizedId.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }

          if (
            normalizedId.includes('/node_modules/lucide-react/') ||
            normalizedId.includes('/node_modules/sonner/') ||
            normalizedId.includes('/node_modules/date-fns/')
          ) {
            return 'vendor-utils';
          }

          return undefined;
        },
      },
    },
  },
  }
})
