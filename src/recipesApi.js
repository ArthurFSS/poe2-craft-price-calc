// Banco público de recipes no Supabase (tabela "recipes", ver supabase/recipes.sql).
// Sem conta: a chave anon só pode ler e inserir; editar/apagar é bloqueado no banco.

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const ENDPOINT = SUPABASE_URL ? `${SUPABASE_URL}/rest/v1/recipes` : '';
const FIELDS = 'id,slug,name,author,description,craft,step_count,created_at';

export const PAGE_SIZE = 24;
export const LIMITS = { name: 80, author: 40, description: 500 };
const AUTHOR_KEY = 'forge-poe2-recipe-author';

export const isRecipesConfigured = () => Boolean(ENDPOINT);
export const loadAuthor = () => localStorage.getItem(AUTHOR_KEY) ?? '';
export const saveAuthor = (author) => localStorage.setItem(AUTHOR_KEY, author.trim());

export const shareUrl = (slug) =>
  `${window.location.origin}${window.location.pathname}#recipe/${encodeURIComponent(slug)}`;

const headers = (extra = {}) => ({
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  ...extra,
});

// Erro legível a partir da resposta do PostgREST.
async function failure(response) {
  let detail = '';
  try {
    const body = await response.json();
    detail = body?.message ?? '';
    // Tabela ainda não criada no Supabase.
    if (body?.code === '42P01' || body?.code === 'PGRST205' || /relation .* does not exist|Could not find the table/i.test(detail)) {
      return new Error('The recipe library is not set up yet.');
    }
  } catch {
    // corpo não era JSON
  }
  return new Error(detail || `Request failed (HTTP ${response.status})`);
}

// Palavras de busca: tira os caracteres que têm significado na sintaxe do PostgREST.
const searchTerms = (query) => query
  .toLowerCase()
  .replace(/[,()*:%\\."']/g, ' ')
  .split(/\s+/)
  .filter((term) => term.length > 0)
  .slice(0, 6);

export async function searchRecipes({ query = '', offset = 0, signal } = {}) {
  if (!ENDPOINT) throw new Error('Supabase is not configured.');
  const params = new URLSearchParams({
    select: FIELDS,
    order: 'created_at.desc',
    limit: String(PAGE_SIZE + 1),
    offset: String(offset),
  });
  const terms = searchTerms(query);
  if (terms.length) {
    // Todas as palavras precisam aparecer (nome, autor, descrição ou itens).
    params.set('and', `(${terms.map((term) => `search_text.ilike.*${term}*`).join(',')})`);
  }
  const response = await fetch(`${ENDPOINT}?${params}`, { headers: headers(), signal });
  if (!response.ok) throw await failure(response);
  const rows = await response.json();
  return { recipes: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
}

export async function getRecipe(slug, { signal } = {}) {
  if (!ENDPOINT) throw new Error('Supabase is not configured.');
  const params = new URLSearchParams({ select: FIELDS, slug: `eq.${slug}`, limit: '1' });
  const response = await fetch(`${ENDPOINT}?${params}`, { headers: headers(), signal });
  if (!response.ok) throw await failure(response);
  const [recipe] = await response.json();
  return recipe ?? null;
}

// Só o conteúdo do craft vai para o banco (sem ids locais).
const craftPayload = (craft) => ({
  name: craft.name,
  base: { item: craft.base.item, price: craft.base.price },
  steps: craft.steps.map((step) => ({
    comment: step.comment,
    repetitions: step.repetitions,
    lines: step.lines.map(({ type, item, qty, price }) => ({ type, item, qty, price })),
  })),
});

export async function publishRecipe({ name, author, description, craft }) {
  if (!ENDPOINT) throw new Error('Supabase is not configured.');
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
    body: JSON.stringify({
      name: name.trim(),
      author: author.trim() || null,
      description: description.trim() || null,
      craft: craftPayload({ ...craft, name: name.trim() }),
    }),
  });
  if (!response.ok) throw await failure(response);
  const [recipe] = await response.json();
  return recipe;
}
