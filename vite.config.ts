import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

const host = process.env.TAURI_DEV_HOST

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  resolve: {
    // tsconfig.app.json・tsconfig.core.json の paths と同じ別名。Vite と Vitest の両方がここを使う。
    alias: {
      '@core': fileURLToPath(new URL('./core', import.meta.url)),
    },
  },

  // 以下は Tauri 向けの設定（`tauri dev` と `tauri build` のときに使う）。
  // Rust のエラーを Vite の表示で消さないため。
  clearScreen: false,
  server: {
    // Tauri は決まったポートを待つため、使えなければ失敗させる。
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },

  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
