// Dados da API pública de castelos do endgame do PoE2 (guerra entre as facções).
// O fetch passa pelo proxy /api/endgame-castles (Vite no dev, rewrite na Vercel),
// porque a API não manda cabeçalho CORS.

export const CASTLES_LEAGUE = 'Conquerors of Wraeclast';
export const CASTLES_ENDPOINT = `/api/endgame-castles/${encodeURIComponent(CASTLES_LEAGUE)}`;

// A API cacheia por ~85s; atualizar a cada 2 min é suficiente.
export const REFRESH_MS = 120_000;

// Ordem fixa das facções = ordem dos slots da paleta (validada contra --panel).
export const FACTIONS = ['Ezomyte', 'Maraketh', 'Karui'];
export const FACTION_COLORS = {
  Ezomyte: '#338ced',
  Maraketh: '#e76624',
  Karui: '#00a888',
};
export const UNKNOWN_FACTION_COLOR = '#6f7882';
export const factionColor = (faction) => FACTION_COLORS[faction] ?? UNKNOWN_FACTION_COLOR;

const FLAG_LABELS = {
  blood_moon: 'Blood moon',
  bloodmoon: 'Blood moon',
  under_attack: 'Under attack',
  underattack: 'Under attack',
  attacked: 'Under attack',
};

// Flags vêm como objeto ({ blood_moon: true, ... }); a API ainda não documenta as
// chaves exatas, então qualquer chave "verdadeira" vira um rótulo legível.
export function activeFlags(flags) {
  if (!flags || typeof flags !== 'object') return [];
  return Object.entries(flags)
    .filter(([, value]) => Boolean(value))
    .map(([key]) => {
      const normalized = key.toLowerCase();
      if (FLAG_LABELS[normalized]) return FLAG_LABELS[normalized];
      return normalized.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
    });
}

export const isUnderAttack = (castle) => castle.flagLabels.includes('Under attack');
export const isBloodMoon = (castle) => castle.flagLabels.includes('Blood moon');

const toNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

export function normalizeCastles(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const castles = rows.map((row) => {
    const captured = row.captured ? new Date(row.captured) : null;
    return {
      index: toNumber(row.index, -1),
      x: toNumber(row.block_x),
      y: toNumber(row.block_y),
      captured: captured && !Number.isNaN(captured.getTime()) ? captured : null,
      faction: String(row.faction ?? 'Unknown'),
      account: String(row.account ?? ''),
      strength: Math.max(0, Math.min(1, toNumber(row.relative_strength))),
      commanders: Math.max(0, toNumber(row.commanders)),
      adjacent: Array.isArray(row.adjacent_castle_indices)
        ? row.adjacent_castle_indices.map((i) => toNumber(i, -1)).filter((i) => i >= 0)
        : [],
      flagLabels: activeFlags(row.flags),
    };
  });
  const updated = payload?.meta?.last_update ? new Date(payload.meta.last_update) : null;
  return {
    castles,
    updatedAt: updated && !Number.isNaN(updated.getTime()) ? updated : null,
  };
}

// Arestas únicas do grafo de adjacência (a-b e b-a contam uma vez).
export function adjacencyEdges(castles) {
  const byIndex = new Map(castles.map((c) => [c.index, c]));
  const seen = new Set();
  const edges = [];
  castles.forEach((castle) => {
    castle.adjacent.forEach((other) => {
      if (!byIndex.has(other)) return;
      const key = castle.index < other ? `${castle.index}-${other}` : `${other}-${castle.index}`;
      if (seen.has(key)) return;
      seen.add(key);
      edges.push([castle, byIndex.get(other)]);
    });
  });
  return edges;
}

export function factionSummary(castles) {
  const total = castles.length || 1;
  const known = FACTIONS.map((faction) => {
    const owned = castles.filter((c) => c.faction === faction);
    const commanders = owned.reduce((sum, c) => sum + c.commanders, 0);
    const strength = owned.length ? owned.reduce((sum, c) => sum + c.strength, 0) / owned.length : 0;
    return { faction, count: owned.length, share: owned.length / total, commanders, strength };
  });
  // Facção que a API trouxer e que não está na lista fixa: agrupa como "Other".
  const others = castles.filter((c) => !FACTIONS.includes(c.faction));
  if (others.length) {
    known.push({
      faction: 'Other',
      count: others.length,
      share: others.length / total,
      commanders: others.reduce((sum, c) => sum + c.commanders, 0),
      strength: others.reduce((sum, c) => sum + c.strength, 0) / others.length,
    });
  }
  return known;
}

export function topAccounts(castles, limit = 10) {
  const byAccount = new Map();
  castles.forEach((castle) => {
    if (!castle.account) return;
    const entry = byAccount.get(castle.account) ?? { account: castle.account, count: 0, commanders: 0, factions: {} };
    entry.count += 1;
    entry.commanders += castle.commanders;
    entry.factions[castle.faction] = (entry.factions[castle.faction] ?? 0) + 1;
    byAccount.set(castle.account, entry);
  });
  return [...byAccount.values()]
    .map((entry) => ({
      ...entry,
      faction: Object.entries(entry.factions).sort((a, b) => b[1] - a[1])[0][0],
    }))
    .sort((a, b) => b.count - a.count || b.commanders - a.commanders || a.account.localeCompare(b.account))
    .slice(0, limit);
}

// "Dakarien#2335" -> nome e discriminador separados para exibir.
export function splitAccount(account) {
  const at = account.lastIndexOf('#');
  return at > 0 ? { name: account.slice(0, at), tag: account.slice(at) } : { name: account, tag: '' };
}

export function timeAgo(date, now = Date.now()) {
  if (!date) return '—';
  const seconds = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export const formatDateTime = (date) => (date
  ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
  : '—');

export const formatStrength = (value) => `${Math.round(value * 100)}%`;
