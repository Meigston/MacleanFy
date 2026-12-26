import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Nada é resolvido em tempo de execução a partir de node_modules: o que o processo
// principal usa além dos módulos embutidos do Node e do Electron (o electron-updater)
// entra no pacote, e o renderer é empacotado inteiro. Por isso todas as dependências
// ficam em devDependencies.
export default defineConfig({
  // Duas entradas no processo principal: o app e o macleanfy-mcp, o servidor MCP que roda no
  // mesmo executável como Node (build/bin/macleanfy-mcp) e nunca carrega o Electron.
  main: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts'), mcp: resolve(__dirname, 'src/mcp/index.ts') },
      },
    },
  },
  preload: {},
  renderer: {
    plugins: [react()],
  },
});
