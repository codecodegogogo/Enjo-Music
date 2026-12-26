import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const vendorDir = path.resolve(__dirname, 'vendor').split(path.sep).join('/')
const shimsDir = path.resolve(__dirname, 'src/shims')

function lxMusicSdkCompatPlugin(): Plugin {
  const shimMap: Record<string, string> = {
    [`${vendorDir}/request`]: path.resolve(shimsDir, 'request.ts'),
    [`${vendorDir}/request.js`]: path.resolve(shimsDir, 'request.ts'),
    [`${vendorDir}/index`]: path.resolve(shimsDir, 'utils-index.ts'),
    [`${vendorDir}/index.js`]: path.resolve(shimsDir, 'utils-index.ts'),
    [`${vendorDir}/index.ts`]: path.resolve(shimsDir, 'utils-index.ts'),
    [`${vendorDir}`]: path.resolve(shimsDir, 'utils-index.ts'),
    [`${vendorDir}/message`]: path.resolve(shimsDir, 'message.ts'),
    [`${vendorDir}/message.js`]: path.resolve(shimsDir, 'message.ts'),
    [`${vendorDir}/message.ts`]: path.resolve(shimsDir, 'message.ts'),
  }

  return {
    name: 'lx-music-sdk-compat',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (source === 'crypto' || source === 'node:crypto') {
        return path.resolve(shimsDir, 'node-crypto.ts')
      }
      if (source === 'zlib' || source === 'node:zlib') {
        return path.resolve(shimsDir, 'node-zlib.ts')
      }
      if (source === 'dns' || source === 'node:dns') {
        return path.resolve(shimsDir, 'node-dns.ts')
      }
      if (importer && source.startsWith('.') && importer.startsWith(vendorDir + '/')) {
        const resolved = path.resolve(path.dirname(importer.split('?')[0]), source).split(path.sep).join('/')
        return shimMap[resolved] ?? null
      }
      return null
    },
    async load(id) {
      if (id.replace(/\\/g, '/').endsWith('/kg/vendors/infSign.min.js')) {
        const raw = fs.readFileSync(id, 'utf-8')
        return {
          code: `const module = { exports: {} }; const exports = module.exports;\n(function(module, exports){\n${raw}\n}).call(globalThis, module, exports);\nexport default module.exports;\n`,
          map: null,
        }
      }
      return null
    },
  }
}

export default defineConfig({
  plugins: [lxMusicSdkCompatPlugin(), vue(), tailwindcss()],
  css: {
    postcss: {
      plugins: [],
    },
  },
  esbuild: {
    tsconfigRaw: {
      compilerOptions: {
        target: 'es2022',
        useDefineForClassFields: true,
        experimentalDecorators: true,
      },
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },

  },
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, 'src') },
      { find: '@lx-sdk', replacement: path.resolve(vendorDir, 'musicSdk') },
      { find: '@lx-common', replacement: path.resolve(vendorDir, 'common') },
      { find: '@common', replacement: path.resolve(vendorDir, 'common') },
      { find: '@renderer/store', replacement: path.resolve(shimsDir, 'store-bridge.ts') },
      {
        find: '@renderer/utils/musicSdk',
        replacement: path.resolve(vendorDir, 'musicSdk'),
      },
      { find: '@renderer/utils', replacement: path.resolve(shimsDir, 'utils-index.ts') },
    ],
  },
  define: {
    global: 'globalThis',
  },
  optimizeDeps: {
    include: ['crypto-js', 'pako', 'buffer'],
  },
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
    commonjsOptions: {
      include: [/node_modules/, /infSign\.min\.js/, /crypto-js/],
      transformMixedEsModules: true,
    },
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        lyric: path.resolve(__dirname, 'lyric.html'),
        trayMenu: path.resolve(__dirname, 'tray-menu.html'),
      },
    },
  },
})
