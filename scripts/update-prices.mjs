// Atualiza os preços no Supabase a partir da economia do poe.ninja (PoE2).
// Rodado pelo GitHub Action de hora em hora. Sem dependências: usa fetch nativo (Node 20+).
// Porte da lógica do antigo console C# PriceChecker.
//
// Env obrigatórias:
//   SUPABASE_URL                 ex.: https://xxxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    service role key (ignora RLS para escrever)
// Env opcional:
//   POE_LEAGUE                   default "Runes of Aldur"

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const LEAGUE = process.env.POE_LEAGUE || 'Runes of Aldur';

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
};

const NINJA_HEADERS = { 'User-Agent': 'PoE2 Craft Calculator' };

async function fetchType(apiType, sourceName) {
  const url =
    'https://poe.ninja/poe2/api/economy/exchange/current/overview' +
    `?league=${encodeURIComponent(LEAGUE)}&type=${encodeURIComponent(apiType)}`;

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

async function main() {
  console.log(`Baixando preços do poe.ninja (liga: ${LEAGUE})...`);

  // Busca os 9 tipos em paralelo.
  const results = await Promise.allSettled(
    Object.entries(TYPES).map(([apiType, sourceName]) => fetchType(apiType, sourceName)),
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
  await touchSyncState();
  console.log('Concluído.');

  // Falha parcial não derruba o job, mas sinaliza no log.
  if (failures > 0) console.warn(`Atenção: ${failures} tipo(s) falharam.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
