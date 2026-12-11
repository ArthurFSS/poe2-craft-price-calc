// Cálculos da aba "League Investment": retorno de comprar itens com exalted nos
// primeiros dias de uma liga, usando o histórico diário fixo da liga anterior.
// Dias são 1-based (dia 1 = primeiro dia da liga).

export const IMAGE_HOST = 'https://web.poecdn.com';

// Paleta categórica (validada contra a superfície escura do app) para as linhas
// dos itens selecionados. A cor segue o item, nunca a posição no ranking.
export const SERIES_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'];
export const MAX_SELECTED = SERIES_COLORS.length;

export const DIVINE_ID = 'Currency__divine-orb';

export const PRESETS = [
  { id: 'first15', label: 'First 15 days', strategy: 'dca', buyFrom: 1, buyTo: 15, sellDay: 15 },
  { id: 'first30', label: 'First 30 days', strategy: 'dca', buyFrom: 1, buyTo: 30, sellDay: 30 },
  { id: 'hold15to30', label: 'Buy 1–15, sell day 30', strategy: 'dca', buyFrom: 1, buyTo: 15, sellDay: 30 },
  { id: 'day15to30', label: 'Days 15 → 30', strategy: 'dca', buyFrom: 15, buyTo: 30, sellDay: 30 },
];

export const LIQUIDITY_OPTIONS = [
  { value: 0, label: 'Any volume' },
  { value: 0.5, label: '≥ 0.5 div / day' },
  { value: 2, label: '≥ 2 div / day' },
  { value: 10, label: '≥ 10 div / day' },
  { value: 100, label: '≥ 100 div / day' },
];

// Preço do item em cada dia, em exalted ou em divine.
export const priceSeries = (item, data, base) => (
  base === 'div' ? item.ex.map((price, i) => price / data.divineInExalted[i]) : item.ex
);

// Retorno de comprar a mesma quantia todo dia de `from` até `to` e vender tudo em `sell`.
const dcaReturn = (prices, from, to, sell) => {
  let units = 0;
  for (let i = from; i <= to; i += 1) units += 1 / prices[i];
  return (units * prices[sell]) / (to - from + 1) - 1;
};

export function normalizeWindow(settings, days) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(Number(value) || min)));
  const buyFrom = clamp(settings.buyFrom, 1, days - 1);
  const sellDay = clamp(settings.sellDay, buyFrom + 1, days);
  const buyTo = settings.strategy === 'dca' ? clamp(settings.buyTo, buyFrom, sellDay) : buyFrom;
  return { ...settings, buyFrom, buyTo, sellDay };
}

export function computeRow(item, data, window) {
  const from = window.buyFrom - 1;
  const to = window.buyTo - 1;
  const sell = window.sellDay - 1;
  const ex = item.ex;
  const div = priceSeries(item, data, 'div');

  const vols = item.vol.slice(from, sell + 1);
  let peakIndex = from;
  for (let i = from; i <= sell; i += 1) if (ex[i] > ex[peakIndex]) peakIndex = i;

  return {
    item,
    returnEx: dcaReturn(ex, from, to, sell),
    returnDiv: dcaReturn(div, from, to, sell),
    onceEx: ex[sell] / ex[from] - 1,
    onceDiv: div[sell] / div[from] - 1,
    buyPriceEx: ex[from],
    sellPriceEx: ex[sell],
    buyPriceDiv: div[from],
    sellPriceDiv: div[sell],
    peakDay: peakIndex + 1,
    fromPeak: ex[sell] / ex[peakIndex] - 1,
    avgVolume: vols.reduce((sum, v) => sum + v, 0) / vols.length,
    minVolume: Math.min(...vols),
  };
}

// Retorno de comprar uma vez no dia `buyDay` e vender no dia `sellDay` (para o heatmap).
export const buyDayReturn = (prices, buyDay, sellDay) => prices[sellDay - 1] / prices[buyDay - 1] - 1;

export const formatPercent = (value) => {
  if (!Number.isFinite(value)) return '—';
  const pct = value * 100;
  const abs = Math.abs(pct);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 0 : 1;
  return `${pct > 0 ? '+' : ''}${pct.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })}%`;
};

export const formatMultiplier = (value) => {
  const m = 1 + value;
  return `${m >= 10 ? m.toFixed(0) : m.toFixed(1)}×`;
};

export const formatPrice = (value) => {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (value >= 10) return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (value >= 1) return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (value >= 0.01) return value.toLocaleString('en-US', { maximumFractionDigits: 3 });
  return value.toPrecision(2);
};

export const formatVolume = (value) => {
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  if (value >= 10) return value.toFixed(0);
  return value.toFixed(value >= 1 ? 1 : 2);
};
