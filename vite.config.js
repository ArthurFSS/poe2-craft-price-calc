import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pricesFile = new URL('./prices.json', import.meta.url);
const pricesFilePath = fileURLToPath(pricesFile);

// Snapshot de fallback embutido em /prices.json.
// No build, tenta baixar os dados atuais do Supabase para manter o fallback fresco
// a cada deploy (sem commits). Se falhar, usa o prices.json versionado no repo.
async function resolvePricesSnapshot() {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (url && key) {
    try {
      const response = await fetch(`${url}/rest/v1/items?select=*`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data) && data.length > 0) {
          console.log(`[prices] fallback atualizado do Supabase (${data.length} itens).`);
          return JSON.stringify(data);
        }
      }
      console.warn('[prices] Supabase não retornou dados; usando prices.json do repo.');
    } catch (error) {
      console.warn(`[prices] falha ao buscar do Supabase (${error.message}); usando prices.json do repo.`);
    }
  }
  return readFileSync(pricesFilePath, 'utf8');
}

const pricesAssetPlugin = {
  name: 'emit-prices-json',
  buildStart() {
    this.addWatchFile(pricesFilePath);
  },
  async generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'prices.json',
      source: await resolvePricesSnapshot(),
    });
  },
};

export default defineConfig({
  plugins: [react(), pricesAssetPlugin],
  // A API de castelos do PoE não manda cabeçalho CORS: no dev o Vite faz proxy,
  // em produção o vercel.json faz o mesmo rewrite.
  server: {
    proxy: {
      '/api/endgame-castles': {
        target: 'https://web.poecdn.com',
        changeOrigin: true,
      },
    },
  },
  define: {
    __PRICES_UPDATED_AT__: JSON.stringify(new Date().toISOString()),
  },
});
