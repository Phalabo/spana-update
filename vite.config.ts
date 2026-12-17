import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

function disableHmrClientWebSocketPlugin(): Plugin {
  let hmrDisabled = false;
  return {
    name: 'disable-hmr-ws-client',
    apply: 'serve',
    enforce: 'post',
    configResolved(config) {
      hmrDisabled =
        process.env.DISABLE_HMR === 'true' ||
        config.server.hmr === false ||
        config.server.ws === false;
    },
    transform(code, id) {
      if (!hmrDisabled) return;
      const cleanId = id.split('?')[0].replace(/\\/g, '/');
      if (
        cleanId.endsWith('/vite/dist/client/client.mjs') &&
        code.includes('transport.connect(createHMRHandler(handleMessage))')
      ) {
        return {
          code: code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled */'
          ),
          map: null,
        };
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), disableHmrClientWebSocketPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname ?? '.', '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      ws: process.env.DISABLE_HMR === 'true' ? (false as const) : undefined,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
