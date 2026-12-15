// Atualiza os preços no Supabase a partir da economia do poe.ninja (PoE2).
// Rodado pelo GitHub Action de hora em hora. Sem dependências: usa fetch nativo (Node 20+).
// Porte da lógica do antigo console C# PriceChecker.
//
// Env obrigatórias:
//   SUPABASE_URL                 ex.: https://xxxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    service role key (ignora RLS para escrever)
// Env opcional:
//   POE_LEAGUE   liga fixa (override manual). Se vazio ou "auto", detecta a liga
//               de desafio atual na poe.ninja; entre ligas cai para "Standard".

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Faltam SUPABASE_URL e/ou SUPABASE_SERVICE_ROLE_KEY no ambiente.');
  process.exit(1);
}

// Key = tipo usado na API do poe.ninja | Value = nome gravado (Source)
const TYPES = {
  Currency: 'Currency',
  Ritual: 'Omen',
  Abyss: 'Abyss',
  Essences: 'Essence',
  Runes: 'Sockets',
  Verisium: 'Verisium',
  Expedition: 'Expedition',
  Breach: 'Breach',
  Delirium: 'Delirium',
  Fragments: 'Fragments',
  UncutGems: 'Uncut Gems',
  LineageSupportGems: 'Lineage Gems',
  SoulCores: 'Soul Cores',
  Idols: 'Idols',
  Forgemarks: 'Forgemarks & Bloodmarks',
};

const NINJA_HEADERS = { 'User-Agent': 'PoE2 Craft Calculator' };

// Piso de itens para considerar a carga "completa" e liberar a poda de obsoletos.
// Uma liga ativa tem ~300-400 itens; abaixo disso é indexação inicial/carga parcial,
// e nesse caso só fazemos upsert (nunca encolhemos o banco).
const MIN_COMPLETE = 150;

// Descobre a liga a usar: override manual via POE_LEAGUE, senão a liga de desafio
// atual da poe.ninja. Entre ligas (só Standard/Hardcore na lista) cai para "Standard".
async function resolveLeague() {
  const override = process.env.POE_LEAGUE?.trim();
  if (override && override.toLowerCase() !== 'auto') return override;

  try {
    const response = await fetch('https://poe.ninja/poe2/api/economy/leagues', { headers: NINJA_HEADERS });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const leagues = await response.json();
    const ids = (Array.isArray(leagues) ? leagues : []).map((l) => l.id).filter(Boolean);
    // Liga de desafio = não permanente, não Hardcore, não SSF.
    const challenge = ids.find((id) =>
      id !== 'Standard' && id !== 'Hardcore'
      && !/hardcore/i.test(id) && !/\bhc\b/i.test(id) && !/ssf/i.test(id));
    return challenge || 'Standard';
  } catch (error) {
    console.warn(`Não foi possível detectar a liga (${error.message}); usando "Standard".`);
    return 'Standard';
  }
}

async function fetchType(apiType, sourceName, league) {
  const url =
    'https://poe.ninja/poe2/api/economy/exchange/current/overview' +
    `?league=${encodeURIComponent(league)}&type=${encodeURIComponent(apiType)}`;

  const response = await fetch(url, { headers: NINJA_HEADERS });
  if (!response.ok) throw new Error(`poe.ninja ${apiType} → HTTP ${response.status}`);
  const root = await response.json();

  const items = root.items ?? root.core?.items ?? [];
  const lines = new Map();
  for (const line of root.lines ?? []) lines.set(line.id, line);

  return items.map((item) => {
    const price = lines.get(item.id);
    return {
      Id: item.id,
      Source: sourceName,
      Name: item.name ?? '',
      Category: sourceName,
      DetailsId: item.detailsId ?? '',
      Image: item.image ?? '',
      Price: price ? Number(price.primaryValue) || 0 : 0,
      Volume: price ? Number(price.volumePrimaryValue) || 0 : 0,
    };
  });
}

async function upsertItems(items) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/items`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(items),
  });
  if (!response.ok) {
    throw new Error(`Supabase upsert items → HTTP ${response.status}: ${await response.text()}`);
  }
}

async function touchSyncState() {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/sync_state?Id=eq.1`, {
    method: 'PATCH',
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ LastUpdatedAt: new Date().toISOString() }),
  });
  if (!response.ok) {
    throw new Error(`Supabase patch sync_state → HTTP ${response.status}: ${await response.text()}`);
  }
}

// Remove do banco os itens que não vieram desta carga (ex.: sobras da liga anterior).
// Em runs normais (mesma liga) o conjunto é idêntico e nada é removido.
async function deleteStale(currentIds) {
  const authHeaders = { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` };

  const res = await fetch(`${SUPABASE_URL}/rest/v1/items?select=Id`, { headers: authHeaders });
  if (!res.ok) throw new Error(`Supabase get ids → HTTP ${res.status}: ${await res.text()}`);

  const current = new Set(currentIds);
  const stale = (await res.json()).map((r) => r.Id).filter((id) => !current.has(id));
  if (stale.length === 0) return 0;

  // Deleta em lotes para não estourar o tamanho da URL.
  for (let i = 0; i < stale.length; i += 100) {
    const list = stale.slice(i, i + 100).map((id) => `"${id}"`).join(',');
    const del = await fetch(`${SUPABASE_URL}/rest/v1/items?Id=in.(${encodeURIComponent(list)})`, {
      method: 'DELETE',
      headers: { ...authHeaders, Prefer: 'return=minimal' },
    });
    if (!del.ok) throw new Error(`Supabase delete stale → HTTP ${del.status}: ${await del.text()}`);
  }
  return stale.length;
}

async function main() {
  const league = await resolveLeague();
  console.log(`Baixando preços do poe.ninja (liga: ${league})...`);

  // Busca todos os tipos em paralelo.
  const results = await Promise.allSettled(
    Object.entries(TYPES).map(([apiType, sourceName]) => fetchType(apiType, sourceName, league)),
  );

  // Dedup por Id (mesmo comportamento do console antigo).
  const byId = new Map();
  let failures = 0;
  results.forEach((result, index) => {
    const apiType = Object.keys(TYPES)[index];
    if (result.status === 'fulfilled') {
      for (const item of result.value) byId.set(item.Id, item);
      console.log(`  OK ${apiType} (${result.value.length})`);
    } else {
      failures += 1;
      console.error(`  ERRO ${apiType}: ${result.reason?.message ?? result.reason}`);
    }
  });

  const items = [...byId.values()];
  if (items.length === 0) {
    console.error('Nenhum item obtido; abortando sem escrever no banco.');
    process.exit(1);
  }

  console.log(`Gravando ${items.length} itens no Supabase...`);
  await upsertItems(items);

  // Só poda quando a carga está completa: todos os tipos OK e acima do piso.
  // Protege a troca de liga (indexação inicial) e falhas parciais de fetch.
  if (failures === 0 && items.length >= MIN_COMPLETE) {
    const removed = await deleteStale(items.map((i) => i.Id));
    if (removed > 0) console.log(`Removidos ${removed} itens obsoletos (fora da liga atual).`);
  } else {
    console.log('Carga incompleta; pulei a limpeza de obsoletos (mantendo dados atuais).');
  }

  await touchSyncState();
  console.log('Concluído.');

  // Falha parcial não derruba o job, mas sinaliza no log.
  if (failures > 0) console.warn(`Atenção: ${failures} tipo(s) falharam.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
