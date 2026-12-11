import { useEffect, useMemo, useRef, useState } from 'react';
import league from './data/league-forbidden-rites.json';
import {
  DIVINE_ID,
  IMAGE_HOST,
  LIQUIDITY_OPTIONS,
  MAX_SELECTED,
  PRESETS,
  SERIES_COLORS,
  buyDayReturn,
  computeRow,
  formatMultiplier,
  formatPercent,
  formatPrice,
  formatVolume,
  normalizeWindow,
  priceSeries,
} from './invest';

const SETTINGS_KEY = 'forge-invest-settings-v1';
const DAYS = league.days;
const DAY_NUMBERS = Array.from({ length: DAYS }, (_, i) => i + 1);
const CATEGORIES = [...new Set(league.items.map((item) => item.type))].sort();
const ITEM_BY_ID = new Map(league.items.map((item) => [item.id, item]));
const DIVINE = ITEM_BY_ID.get(DIVINE_ID);

const DEFAULT_SETTINGS = {
  strategy: 'dca',
  buyFrom: 1,
  buyTo: 15,
  sellDay: 15,
  base: 'ex',
  liquidity: 0.5,
  categories: [],
  search: '',
  beatsDivineOnly: false,
  exPerDay: 10,
  today: 1,
  sort: { key: 'returnBase', dir: 'desc' },
  selected: [],
  colors: {},
};

const loadSettings = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    return saved ? { ...DEFAULT_SETTINGS, ...saved } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
};

const dateOfDay = (day) => {
  const date = new Date(`${league.startDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + day - 1);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
};

const itemImage = (item) => (item.image ? `${IMAGE_HOST}${item.image}` : '');

// ---------- scales ----------

const niceStep = (span, count) => {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit >= 5 ? 10 : unit >= 2 ? 5 : unit >= 1 ? 2 : 1) * power;
};

const linearTicks = (min, max, count = 5) => {
  const step = niceStep(max - min || 1, count);
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; ticks.length < 2 || ticks[ticks.length - 1] < max; v += step) ticks.push(Number(v.toPrecision(12)));
  return ticks;
};

const logTicks = (min, max) => {
  const ticks = [];
  for (let k = Math.floor(Math.log10(min)); k <= Math.ceil(Math.log10(max)); k += 1) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** k;
      if (v >= min && v <= max) ticks.push(v);
    }
  }
  if (ticks.length > 7) return ticks.filter((v) => Math.log10(v) % 1 === 0 || ticks.length < 3);
  return ticks;
};

const formatAxis = (v) => {
  if (v >= 1000) return `${(v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}k`;
  if (v >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return v.toLocaleString('en-US', { maximumSignificantDigits: 2 });
};

// Largura real do container: o SVG é desenhado em pixels reais para o texto não encolher.
function useWidth(ref, fallback = 760) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w > 0) setWidth(w);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

// ---------- hover tooltip (posicionado dentro do wrapper do gráfico) ----------

function useTip() {
  const ref = useRef(null);
  const [tip, setTip] = useState(null);
  const show = (event, content) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    setTip({ x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, content });
  };
  const node = tip && (
    <div
      className="inv-tip"
      role="tooltip"
      style={{
        left: tip.x > tip.width - 230 ? tip.x - 14 : tip.x + 14,
        top: tip.y + 14,
        transform: tip.x > tip.width - 230 ? 'translateX(-100%)' : 'none',
      }}
    >
      {tip.content}
    </div>
  );
  return { ref, show, hide: () => setTip(null), node };
}

// ---------- line chart ----------

function LineChart({ series, log = false, height = 260, band, unit, directLabels = false, valueFormat = formatPrice }) {
  const [hover, setHover] = useState(null);
  const tip = useTip();
  const W = useWidth(tip.ref);
  const H = height;
  const showLabels = directLabels && W >= 520;
  const margin = { l: 46, r: showLabels ? 150 : 14, t: 12, b: 28 };
  const pw = W - margin.l - margin.r;
  const ph = H - margin.t - margin.b;
  const n = DAYS;

  const values = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v) && (!log || v > 0));
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  let ticks;
  if (log) {
    lo /= 1.12;
    hi *= 1.12;
    ticks = logTicks(lo, hi);
  } else {
    ticks = linearTicks(0, hi, 5);
    lo = 0;
    hi = ticks[ticks.length - 1];
  }
  const tf = log ? Math.log10 : (v) => v;
  const x = (i) => margin.l + (i / (n - 1)) * pw;
  const y = (v) => margin.t + ph - ((tf(v) - tf(lo)) / (tf(hi) - tf(lo) || 1)) * ph;

  const path = (vals) => vals
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join('');

  // Rótulos diretos no fim das linhas, afastados para não colidir.
  const labels = showLabels
    ? series
      .map((s) => ({ s, y: y(s.values[n - 1]) }))
      .sort((a, b) => a.y - b.y)
      .reduce((acc, label) => {
        const prev = acc[acc.length - 1];
        acc.push({ ...label, y: prev ? Math.max(label.y, prev.y + 14) : label.y });
        return acc;
      }, [])
    : [];

  const onMove = (event) => {
    const rect = event.currentTarget.ownerSVGElement.getBoundingClientRect();
    const px = ((event.clientX - rect.left) * W) / rect.width;
    const idx = Math.min(n - 1, Math.max(0, Math.round(((px - margin.l) / pw) * (n - 1))));
    setHover(idx);
    tip.show(event, (
      <>
        <strong>Day {idx + 1} · {dateOfDay(idx + 1)}</strong>
        {series.map((s) => (
          <span className="inv-tip-row" key={s.id}>
            <i style={{ background: s.color }} className={s.dashed ? 'dashed' : ''} />
            <em>{s.label}</em>
            <b>{valueFormat(s.values[idx])}{unit ? ` ${unit}` : ''}</b>
          </span>
        ))}
      </>
    ));
  };

  return (
    <div className="inv-chart" ref={tip.ref}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.label).join(', ')}>
        {band && (
          <>
            <rect
              className="inv-band"
              x={x(band.buyFrom - 1)}
              y={margin.t}
              width={Math.max(2, x(band.buyTo - 1) - x(band.buyFrom - 1))}
              height={ph}
            />
            <line className="inv-sell-line" x1={x(band.sellDay - 1)} x2={x(band.sellDay - 1)} y1={margin.t} y2={margin.t + ph} />
            <text className="inv-band-label" x={x(band.buyFrom - 1) + 5} y={margin.t + 12}>buy</text>
            <text className="inv-band-label" x={x(band.sellDay - 1) - 5} y={margin.t + 12} textAnchor="end">sell</text>
          </>
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line className="inv-grid" x1={margin.l} x2={margin.l + pw} y1={y(t)} y2={y(t)} />
            <text className="inv-axis" x={margin.l - 8} y={y(t) + 4} textAnchor="end">{formatAxis(t)}</text>
          </g>
        ))}
        {DAY_NUMBERS.filter((d) => d === 1 || d % (W < 480 ? 10 : 5) === 0).map((d) => (
          <text className="inv-axis" key={d} x={x(d - 1)} y={H - 8} textAnchor="middle">D{d}</text>
        ))}
        {series.map((s) => (
          <path
            key={s.id}
            d={path(s.values)}
            className={`inv-line${s.dashed ? ' dashed' : ''}`}
            stroke={s.color}
          />
        ))}
        {labels.map(({ s, y: ly }) => (
          <g key={s.id}>
            <line x1={x(n - 1) + 6} x2={x(n - 1) + 16} y1={ly} y2={ly} stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? '3 3' : undefined} />
            <text className="inv-end-label" x={x(n - 1) + 20} y={ly + 4}>
              {s.label.length > 18 ? `${s.label.slice(0, 17)}…` : s.label}
            </text>
          </g>
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line className="inv-crosshair" x1={x(hover)} x2={x(hover)} y1={margin.t} y2={margin.t + ph} />
            {series.map((s) => (
              <circle key={s.id} cx={x(hover)} cy={y(s.values[hover])} r="4.5" fill={s.color} className="inv-dot" />
            ))}
          </g>
        )}
        <rect
          x={margin.l}
          y={margin.t}
          width={pw}
          height={ph}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => { setHover(null); tip.hide(); }}
        />
      </svg>
      {tip.node}
    </div>
  );
}

// ---------- ranking em barras (escala log do multiplicador) ----------

function TopBars({ rows, base, benchmark, selected, onToggle }) {
  const tip = useTip();
  const W = useWidth(tip.ref);
  if (!rows.length) return <p className="inv-empty" ref={tip.ref}>No items match the filters.</p>;
  const rowH = 26;
  const labelW = Math.min(190, W * 0.38);
  const valueW = 70;
  const H = rows.length * rowH + 30;
  const pw = W - labelW - valueW;
  const val = (r) => Math.log10(1 + (base === 'ex' ? r.returnEx : r.returnDiv));
  const vals = rows.map(val).concat(Math.log10(1 + benchmark), 0);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals) || 1;
  const x = (v) => labelW + ((v - lo) / (hi - lo || 1)) * pw;
  const zero = x(0);
  const bench = x(Math.log10(1 + benchmark));

  return (
    <div className="inv-chart" ref={tip.ref}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Top items by return">
        <line className="inv-grid strong" x1={zero} x2={zero} y1={4} y2={H - 22} />
        {rows.map((r, i) => {
          const v = val(r);
          const ret = base === 'ex' ? r.returnEx : r.returnDiv;
          const yTop = 6 + i * rowH;
          const x0 = Math.min(zero, x(v));
          const w = Math.max(2, Math.abs(x(v) - zero));
          const isSelected = selected.includes(r.item.id);
          return (
            <g
              key={r.item.id}
              className={`inv-bar-row${isSelected ? ' selected' : ''}`}
              onClick={() => onToggle(r.item.id)}
              onPointerMove={(event) => tip.show(event, (
                <>
                  <strong>{r.item.name}</strong>
                  <span className="inv-tip-row"><em>Return (ex)</em><b>{formatPercent(r.returnEx)}</b></span>
                  <span className="inv-tip-row"><em>Return vs Divine</em><b>{formatPercent(r.returnDiv)}</b></span>
                  <span className="inv-tip-row"><em>Price</em><b>{formatPrice(r.buyPriceEx)} → {formatPrice(r.sellPriceEx)} ex</b></span>
                  <small>Click to {isSelected ? 'remove from' : 'add to'} the price chart</small>
                </>
              ))}
              onPointerLeave={tip.hide}
            >
              <rect x={0} y={yTop - 2} width={W} height={rowH} fill="transparent" />
              <text className="inv-bar-label" x={labelW - 10} y={yTop + 14} textAnchor="end">
                {r.item.name.length > labelW / 7 ? `${r.item.name.slice(0, Math.floor(labelW / 7) - 1)}…` : r.item.name}
              </text>
              <rect className="inv-bar" x={x0} y={yTop + 3} width={w} height={rowH - 10} rx="4" data-negative={ret < 0 || undefined} />
              <text className="inv-bar-value" x={Math.max(x(v), zero) + 6} y={yTop + 14}>{formatPercent(ret)}</text>
            </g>
          );
        })}
        {base === 'ex' && (
          <g pointerEvents="none">
            <line className="inv-bench" x1={bench} x2={bench} y1={0} y2={H - 22} />
            <text className="inv-bench-label" x={bench} y={H - 6} textAnchor="middle">Divine {formatPercent(benchmark)}</text>
          </g>
        )}
        {base === 'div' && (
          <text className="inv-bench-label" x={zero} y={H - 6} textAnchor="middle">Holding Divine = 0%</text>
        )}
      </svg>
      {tip.node}
    </div>
  );
}

// ---------- heatmap: retorno por dia de compra ----------

const NEUTRAL = [42, 47, 55];
const POSITIVE = [51, 140, 237]; // azul
const NEGATIVE = [231, 102, 36]; // laranja
const mix = (a, b, t) => `rgb(${a.map((c, i) => Math.round(c + (b[i] - c) * t)).join(',')})`;

function Heatmap({ rows, base, sellDay, today, onPickDay }) {
  const tip = useTip();
  const buyDays = DAY_NUMBERS.filter((d) => d < sellDay);
  if (!rows.length || !buyDays.length) return <p className="inv-empty">Nothing to show for this win.</p>;

  const grid = rows.map((r) => {
    const prices = priceSeries(r.item, league, base);
    return buyDays.map((d) => buyDayReturn(prices, d, sellDay));
  });
  const logs = grid.flat().map((v) => Math.abs(Math.log(1 + v))).sort((a, b) => a - b);
  const cap = logs[Math.floor(logs.length * 0.95)] || 1;

  return (
    <div className="inv-heatmap-wrap" ref={tip.ref}>
      <div className="inv-heatmap" style={{ gridTemplateColumns: `minmax(130px, 190px) repeat(${buyDays.length}, minmax(14px, 1fr))` }}>
        <span />
        {buyDays.map((d) => (
          <button
            className={`inv-heat-day${d === today ? ' today' : ''}`}
            key={d}
            onClick={() => onPickDay(d)}
            title={`Set today to day ${d}`}
            type="button"
          >
            {d === 1 || d % 5 === 0 || d === today ? d : ''}
          </button>
        ))}
        {rows.map((r, ri) => (
          <div className="inv-heat-row" key={r.item.id} style={{ display: 'contents' }}>
            <span className="inv-heat-name" title={r.item.name}>{r.item.name}</span>
            {grid[ri].map((v, ci) => {
              const t = Math.min(1, Math.abs(Math.log(1 + v)) / cap);
              const day = buyDays[ci];
              return (
                <span
                  className={`inv-heat-cell${day === today ? ' today' : ''}`}
                  key={day}
                  style={{ background: mix(NEUTRAL, v >= 0 ? POSITIVE : NEGATIVE, t) }}
                  onPointerMove={(event) => tip.show(event, (
                    <>
                      <strong>{r.item.name}</strong>
                      <span className="inv-tip-row"><em>Buy on day {day}</em><b>{formatPrice(priceSeries(r.item, league, base)[day - 1])} {base}</b></span>
                      <span className="inv-tip-row"><em>Sell on day {sellDay}</em><b>{formatPrice(priceSeries(r.item, league, base)[sellDay - 1])} {base}</b></span>
                      <span className="inv-tip-row"><em>Return ({base})</em><b>{formatPercent(v)}</b></span>
                    </>
                  ))}
                  onPointerLeave={tip.hide}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="inv-legend-scale">
        <span>Loss</span>
        <i style={{ background: `linear-gradient(90deg, ${mix(NEUTRAL, NEGATIVE, 1)}, ${mix(NEUTRAL, NEUTRAL, 0)}, ${mix(NEUTRAL, POSITIVE, 1)})` }} />
        <span>Gain</span>
        <small>Return of buying on that day and selling on day {sellDay}, measured in {base === 'ex' ? 'Exalted' : 'Divine'}. Click a day to set it as today.</small>
      </div>
      {tip.node}
    </div>
  );
}

// ---------- sparkline ----------

function Sparkline({ values, from, sell }) {
  const W = 90;
  const H = 24;
  const seg = values.slice(from - 1, sell);
  const lo = Math.min(...seg.map(Math.log10));
  const hi = Math.max(...seg.map(Math.log10));
  const pts = seg.map((v, i) => `${((i / (seg.length - 1)) * (W - 4) + 2).toFixed(1)},${(H - 3 - ((Math.log10(v) - lo) / (hi - lo || 1)) * (H - 6)).toFixed(1)}`);
  const up = seg[seg.length - 1] >= seg[0];
  return (
    <svg className={`inv-spark ${up ? 'up' : 'down'}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polyline points={pts.join(' ')} />
    </svg>
  );
}

// ---------- tabela ----------

const COLUMNS = [
  { key: 'name', label: 'Item', align: 'left' },
  { key: 'type', label: 'Category', align: 'left' },
  { key: 'returnEx', label: 'Return (ex)', hint: 'Return of the strategy measured in Exalted' },
  { key: 'returnDiv', label: 'Vs Divine', hint: 'Return measured in Divine — above 0% beats simply holding Divine' },
  { key: 'endValue', label: 'You end with', hint: 'Exalted you would have when selling, using the amount per day above' },
  { key: 'onceEx', label: 'Buy once (ex)', hint: 'Buying everything on the first buy day instead of daily' },
  { key: 'buyPriceEx', label: 'Price start', hint: 'Price in Exalted on the first buy day' },
  { key: 'sellPriceEx', label: 'Price sell', hint: 'Price in Exalted on the sell day' },
  { key: 'peakDay', label: 'Peak day', hint: 'Day with the highest Exalted price inside the window' },
  { key: 'avgVolume', label: 'Avg vol', hint: 'Average daily traded volume, in Divine' },
  { key: 'minVolume', label: 'Min vol', hint: 'Lowest daily traded volume inside the window, in Divine' },
];

const sortValue = (row, key) => {
  if (key === 'name') return row.item.name.toLowerCase();
  if (key === 'type') return row.item.type;
  return row[key];
};

function RankingTable({ rows, settings, onSort, selected, colorOf, onToggle }) {
  const [limit, setLimit] = useState(30);
  const visible = rows.slice(0, limit);
  return (
    <div className="inv-table-wrap">
      <table className="inv-table">
        <thead>
          <tr>
            <th aria-label="Show on chart" />
            <th className="num">#</th>
            {COLUMNS.map((col) => {
              const active = settings.sort.key === col.key;
              return (
                <th
                  aria-sort={active ? (settings.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={col.align === 'left' ? '' : 'num'}
                  key={col.key}
                  title={col.hint}
                >
                  <button onClick={() => onSort(col.key)} type="button">
                    {col.label}
                    <span className="inv-sort">{active ? (settings.sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                  </button>
                </th>
              );
            })}
            <th>Trend</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((r, i) => {
            const isSelected = selected.includes(r.item.id);
            const isDivine = r.item.id === DIVINE_ID;
            return (
              <tr className={`${isSelected ? 'selected' : ''}${isDivine ? ' divine' : ''}`} key={r.item.id}>
                <td>
                  <label className="inv-check" style={isSelected ? { '--c': colorOf(r.item.id) } : undefined}>
                    <input
                      checked={isSelected}
                      disabled={!isSelected && selected.length >= MAX_SELECTED}
                      onChange={() => onToggle(r.item.id)}
                      type="checkbox"
                      aria-label={`Show ${r.item.name} on the price chart`}
                    />
                    <span />
                  </label>
                </td>
                <td className="num muted">{i + 1}</td>
                <td>
                  <span className="inv-item">
                    {itemImage(r.item) && <img alt="" loading="lazy" src={itemImage(r.item)} />}
                    <span>{r.item.name}{isDivine && <em className="inv-tag">benchmark</em>}</span>
                  </span>
                </td>
                <td className="muted">{r.item.type}</td>
                <td className={`num strong ${r.returnEx >= 0 ? 'pos' : 'neg'}`}>{formatPercent(r.returnEx)}</td>
                <td className={`num ${r.returnDiv > 0 ? 'pos' : 'neg'}`}>
                  <span className="inv-badge" data-beats={r.returnDiv > 0 || undefined}>
                    {r.returnDiv > 0 ? '▲' : '▼'} {formatPercent(r.returnDiv)}
                  </span>
                </td>
                <td className="num">{formatPrice(r.endValue)} ex</td>
                <td className="num muted">{formatPercent(r.onceEx)}</td>
                <td className="num">{formatPrice(r.buyPriceEx)}</td>
                <td className="num">{formatPrice(r.sellPriceEx)}</td>
                <td className="num muted">D{r.peakDay}{r.fromPeak < -0.1 && <small className="neg"> {formatPercent(r.fromPeak)}</small>}</td>
                <td className="num muted">{formatVolume(r.avgVolume)}</td>
                <td className={`num ${r.minVolume < 0.5 ? 'neg' : 'muted'}`}>{formatVolume(r.minVolume)}</td>
                <td><Sparkline values={r.item.ex} from={settings.buyFrom} sell={settings.sellDay} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="inv-table-foot">
        <span>Showing {visible.length} of {rows.length} items</span>
        {rows.length > limit && (
          <button onClick={() => setLimit((l) => l + 50)} type="button">Show 50 more</button>
        )}
        {limit > 30 && <button onClick={() => setLimit(30)} type="button">Collapse</button>}
      </div>
    </div>
  );
}

// ---------- controles ----------

function DaySelect({ label, value, min, max, onChange }) {
  return (
    <label className="inv-field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {DAY_NUMBERS.filter((d) => d >= min && d <= max).map((d) => (
          <option key={d} value={d}>Day {d} · {dateOfDay(d)}</option>
        ))}
      </select>
    </label>
  );
}

function Segmented({ value, options, onChange, label }) {
  return (
    <div className="inv-field">
      <span>{label}</span>
      <div className="inv-segmented" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            aria-checked={value === o.value}
            className={value === o.value ? 'active' : ''}
            key={o.value}
            onClick={() => onChange(o.value)}
            role="radio"
            type="button"
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- view ----------

export default function InvestView() {
  const [settings, setSettings] = useState(loadSettings);
  const update = (patch) => setSettings((s) => normalizeWindow({ ...s, ...patch }, DAYS));

  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings]);

  const win = normalizeWindow(settings, DAYS);
  const nBuys = win.buyTo - win.buyFrom + 1;
  const invested = settings.exPerDay * nBuys;

  const allRows = useMemo(() => league.items.map((item) => {
    const row = computeRow(item, league, win);
    return { ...row, endValue: invested * (1 + row.returnEx) };
  }), [win.strategy, win.buyFrom, win.buyTo, win.sellDay, invested]);

  const divineRow = allRows.find((r) => r.item.id === DIVINE_ID);
  const benchmark = divineRow.returnEx;
  const baseKey = settings.base === 'ex' ? 'returnEx' : 'returnDiv';

  const filtered = useMemo(() => {
    const q = settings.search.trim().toLowerCase();
    return allRows.filter((r) => (
      (r.item.id === DIVINE_ID || r.minVolume >= settings.liquidity)
      && (!settings.categories.length || settings.categories.includes(r.item.type))
      && (!q || r.item.name.toLowerCase().includes(q))
      && (!settings.beatsDivineOnly || r.returnDiv > 0 || r.item.id === DIVINE_ID)
    ));
  }, [allRows, settings.search, settings.liquidity, settings.categories, settings.beatsDivineOnly]);

  const sorted = useMemo(() => {
    const key = settings.sort.key === 'returnBase' ? baseKey : settings.sort.key;
    const dir = settings.sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = sortValue(a, key);
      const vb = sortValue(b, key);
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
    });
  }, [filtered, settings.sort, baseKey]);

  const ranked = useMemo(
    () => [...filtered].filter((r) => r.item.id !== DIVINE_ID).sort((a, b) => b[baseKey] - a[baseKey]),
    [filtered, baseKey],
  );

  // Seleção padrão: top 3 do ranking atual.
  useEffect(() => {
    if (!settings.selected.length && ranked.length) {
      const ids = ranked.slice(0, 3).map((r) => r.item.id);
      setSettings((s) => ({ ...s, selected: ids, colors: Object.fromEntries(ids.map((id, i) => [id, i])) }));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = settings.selected.filter((id) => ITEM_BY_ID.has(id));
  const colorOf = (id) => SERIES_COLORS[settings.colors[id] ?? 0];

  const toggleSelected = (id) => setSettings((s) => {
    if (s.selected.includes(id)) {
      const colors = { ...s.colors };
      delete colors[id];
      return { ...s, selected: s.selected.filter((x) => x !== id), colors };
    }
    if (s.selected.length >= MAX_SELECTED) return s;
    const used = new Set(s.selected.map((x) => s.colors[x]));
    const slot = SERIES_COLORS.findIndex((_, i) => !used.has(i));
    return { ...s, selected: [...s.selected, id], colors: { ...s.colors, [id]: slot } };
  });

  const onSort = (key) => setSettings((s) => {
    const current = s.sort.key === 'returnBase' ? baseKey : s.sort.key;
    if (current === key) return { ...s, sort: { key, dir: s.sort.dir === 'asc' ? 'desc' : 'asc' } };
    return { ...s, sort: { key, dir: key === 'name' || key === 'type' ? 'asc' : 'desc' } };
  });

  const applyPreset = (preset) => update({
    strategy: preset.strategy, buyFrom: preset.buyFrom, buyTo: preset.buyTo, sellDay: preset.sellDay,
  });
  const activePreset = PRESETS.find((p) => p.strategy === win.strategy && p.buyFrom === win.buyFrom
    && p.buyTo === win.buyTo && p.sellDay === win.sellDay);

  const beating = ranked.filter((r) => r.returnDiv > 0).length;
  const best = ranked[0];

  // Planner: comprar hoje (dia X) e vender no dia de venda.
  const today = Math.min(settings.today, DAYS);
  const planner = useMemo(() => {
    if (today >= win.sellDay) return [];
    return ranked
      .map((r) => ({
        r,
        ex: buyDayReturn(r.item.ex, today, win.sellDay),
        div: buyDayReturn(priceSeries(r.item, league, 'div'), today, win.sellDay),
        minVol: Math.min(...r.item.vol.slice(today - 1, win.sellDay)),
      }))
      .filter((p) => p.minVol >= settings.liquidity)
      .sort((a, b) => (settings.base === 'ex' ? b.ex - a.ex : b.div - a.div))
      .slice(0, 8);
  }, [ranked, today, win.sellDay, settings.base, settings.liquidity]);
  const divineToday = buyDayReturn(DIVINE.ex, today, Math.max(today, win.sellDay));

  // Séries do gráfico de preços: índice (preço / preço no 1º dia de compra).
  const priceChartSeries = selected.map((id) => {
    const item = ITEM_BY_ID.get(id);
    const prices = priceSeries(item, league, settings.base);
    const ref = prices[win.buyFrom - 1];
    return { id, label: item.name, color: colorOf(id), values: prices.map((p) => p / ref) };
  });
  if (settings.base === 'ex') {
    const ref = DIVINE.ex[win.buyFrom - 1];
    priceChartSeries.push({ id: 'divine-ref', label: 'Divine Orb', color: '#9aa3ad', dashed: true, values: DIVINE.ex.map((p) => p / ref) });
  }

  return (
    <div className="invest-view">
      <section className="hero inv-hero">
        <div>
          <span className="eyebrow">League investment · {league.league}</span>
          <h1>Buy early.<br /> <em>Sell the climb.</em></h1>
          <p className="inv-lede">
            What each currency did in the first {DAYS} days of the last league ({dateOfDay(1)} – {dateOfDay(DAYS)}),
            if you spent your Exalted on it. Divine is the benchmark: anything above it beat simply holding Divine.
          </p>
        </div>
        <div className="summary-card">
          <span>Divine benchmark</span>
          <div><strong>{formatPercent(benchmark)}</strong><em>in ex</em></div>
          <small>{formatPrice(DIVINE.ex[win.buyFrom - 1])} → {formatPrice(DIVINE.ex[win.sellDay - 1])} ex per Divine</small>
        </div>
      </section>

      <section className="inv-controls" aria-label="Strategy">
        <div className="inv-presets">
          {PRESETS.map((p) => (
            <button className={activePreset?.id === p.id ? 'active' : ''} key={p.id} onClick={() => applyPreset(p)} type="button">
              {p.label}
            </button>
          ))}
        </div>
        <div className="inv-control-row">
          <Segmented
            label="Strategy"
            onChange={(strategy) => update({ strategy })}
            options={[{ value: 'dca', label: 'Buy every day' }, { value: 'once', label: 'Buy once' }]}
            value={win.strategy}
          />
          <DaySelect label="Buy from" max={DAYS - 1} min={1} onChange={(buyFrom) => update({ buyFrom })} value={win.buyFrom} />
          {win.strategy === 'dca' && (
            <DaySelect label="Buy until" max={win.sellDay} min={win.buyFrom} onChange={(buyTo) => update({ buyTo })} value={win.buyTo} />
          )}
          <DaySelect label="Sell on" max={DAYS} min={win.buyFrom + 1} onChange={(sellDay) => update({ sellDay })} value={win.sellDay} />
          <Segmented
            label="Measure in"
            onChange={(base) => update({ base })}
            options={[{ value: 'ex', label: 'Exalted' }, { value: 'div', label: 'Divine' }]}
            value={settings.base}
          />
          <label className="inv-field narrow">
            <span>Ex per {win.strategy === 'dca' ? 'day' : 'buy'}</span>
            <input
              min="1"
              onChange={(event) => update({ exPerDay: Math.max(1, Number(event.target.value) || 1) })}
              type="number"
              value={settings.exPerDay}
            />
          </label>
        </div>
      </section>

      <section className="inv-kpis">
        <div className="inv-kpi">
          <span>You invest</span>
          <strong>{formatPrice(invested)} ex</strong>
          <small>{win.strategy === 'dca' ? `${settings.exPerDay} ex × ${nBuys} days` : `once on day ${win.buyFrom}`}</small>
        </div>
        <div className="inv-kpi">
          <span>In Divine you'd end with</span>
          <strong>{formatPrice(invested * (1 + benchmark))} ex</strong>
          <small>{formatMultiplier(benchmark)} your Exalted</small>
        </div>
        <div className="inv-kpi">
          <span>Best item</span>
          <strong>{best ? formatPrice(best.endValue) : '—'} ex</strong>
          <small>{best ? `${best.item.name} · ${formatPercent(best.returnEx)}` : 'No items'}</small>
        </div>
        <div className="inv-kpi">
          <span>Beat holding Divine</span>
          <strong>{beating} <em>of {ranked.length}</em></strong>
          <small>items in the current filter</small>
        </div>
      </section>

      <section className="inv-filters" aria-label="Filters">
        <label className="inv-search">
          <input
            onChange={(event) => update({ search: event.target.value })}
            placeholder="Search item…"
            type="search"
            value={settings.search}
          />
        </label>
        <label className="inv-field inline">
          <span>Liquidity</span>
          <select value={settings.liquidity} onChange={(event) => update({ liquidity: Number(event.target.value) })}>
            {LIQUIDITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="inv-toggle">
          <input
            checked={settings.beatsDivineOnly}
            onChange={(event) => update({ beatsDivineOnly: event.target.checked })}
            type="checkbox"
          />
          <span>Only items that beat Divine</span>
        </label>
        <div className="inv-chips" role="group" aria-label="Categories">
          <button className={!settings.categories.length ? 'active' : ''} onClick={() => update({ categories: [] })} type="button">All</button>
          {CATEGORIES.map((c) => (
            <button
              aria-pressed={settings.categories.includes(c)}
              className={settings.categories.includes(c) ? 'active' : ''}
              key={c}
              onClick={() => update({
                categories: settings.categories.includes(c)
                  ? settings.categories.filter((x) => x !== c)
                  : [...settings.categories, c],
              })}
              type="button"
            >
              {c}
            </button>
          ))}
        </div>
      </section>

      <div className="inv-grid-2">
        <section className="inv-panel">
          <header>
            <h2>Top 15 by return</h2>
            <p>{settings.base === 'ex' ? 'Measured in Exalted. Dashed line = Divine.' : 'Measured in Divine. Above 0% beats holding Divine.'} Log scale. Click a bar to chart it.</p>
          </header>
          <TopBars
            base={settings.base}
            benchmark={settings.base === 'ex' ? benchmark : 0}
            onToggle={toggleSelected}
            rows={ranked.slice(0, 15)}
            selected={selected}
          />
        </section>

        <section className="inv-panel">
          <header>
            <h2>Divine price</h2>
            <p>Exalted per Divine each day. Shaded = buy window, line = sell day.</p>
          </header>
          <LineChart
            band={win}
            height={300}
            series={[{ id: 'divine', label: 'Divine Orb', color: '#d2a44e', values: league.divineInExalted }]}
            unit="ex"
          />
        </section>
      </div>

      <section className="inv-panel">
        <header>
          <h2>Price curves</h2>
          <p>
            Price relative to day {win.buyFrom} ({settings.base === 'ex' ? 'in Exalted' : 'in Divine'}; 1 = same price, 10 = 10× more). Log scale.
            Pick up to {MAX_SELECTED} items in the table or the bars.
          </p>
        </header>
        {priceChartSeries.length ? (
          <>
            <div className="inv-legend">
              {priceChartSeries.map((s) => (
                <span key={s.id}>
                  <i className={s.dashed ? 'dashed' : ''} style={{ background: s.color }} />
                  {s.label}
                  {!s.dashed && (
                    <button aria-label={`Remove ${s.label}`} onClick={() => toggleSelected(s.id)} type="button">×</button>
                  )}
                </span>
              ))}
            </div>
            <LineChart
              band={win}
              directLabels={priceChartSeries.length <= 5}
              height={320}
              log
              series={priceChartSeries}
              unit="×"
              valueFormat={(v) => (v >= 10 ? v.toFixed(0) : v.toFixed(2))}
            />
          </>
        ) : <p className="inv-empty">Select items in the table to compare their price curves.</p>}
      </section>

      <div className="inv-grid-2 planner">
        <section className="inv-panel">
          <header>
            <h2>Daily planner</h2>
            <p>If today is league day…, what did best from here until day {win.sellDay}?</p>
          </header>
          <DaySelect label="Today is" max={DAYS} min={1} onChange={(d) => update({ today: d })} value={today} />
          {today >= win.sellDay ? (
            <p className="inv-empty">Today is on or after the sell day. Move the sell day later to plan.</p>
          ) : (
            <>
              <p className="inv-planner-bench">
                Divine from day {today} to {win.sellDay}: <strong>{formatPercent(divineToday)}</strong> in ex
              </p>
              <ol className="inv-planner">
                {planner.map(({ r, ex, div }) => (
                  <li key={r.item.id}>
                    {itemImage(r.item) && <img alt="" loading="lazy" src={itemImage(r.item)} />}
                    <span>
                      <strong>{r.item.name}</strong>
                      <small>{r.item.type} · {formatPrice(r.item.ex[today - 1])} → {formatPrice(r.item.ex[win.sellDay - 1])} ex</small>
                    </span>
                    <b className={ex >= 0 ? 'pos' : 'neg'}>{formatPercent(ex)}</b>
                    <em className={div > 0 ? 'pos' : 'neg'}>{div > 0 ? '▲' : '▼'} {formatPercent(div)} vs div</em>
                  </li>
                ))}
                {!planner.length && <p className="inv-empty">No items pass the liquidity filter for these days.</p>}
              </ol>
            </>
          )}
        </section>

        <section className="inv-panel">
          <header>
            <h2>Best day to buy</h2>
            <p>Top 12 of the current ranking: return of buying once on each day and selling on day {win.sellDay}.</p>
          </header>
          <Heatmap
            base={settings.base}
            onPickDay={(d) => update({ today: d })}
            rows={ranked.slice(0, 12)}
            sellDay={win.sellDay}
            today={today}
          />
        </section>
      </div>

      <section className="inv-panel">
        <header>
          <h2>All items</h2>
          <p>Click a column to sort. Tick items to compare them in the price curves. Min vol in red = thin market, prices hard to get.</p>
        </header>
        <RankingTable
          colorOf={colorOf}
          onSort={onSort}
          onToggle={toggleSelected}
          rows={sorted}
          selected={selected}
          settings={{ ...settings, ...win, sort: settings.sort.key === 'returnBase' ? { key: baseKey, dir: settings.sort.dir } : settings.sort }}
        />
      </section>

      <p className="inv-note">
        Data: {league.source}, fixed snapshot of the {league.league} league. Prices are daily averages; in game you also pay the spread
        and the first days have little volume. Past leagues don't guarantee the next one.
      </p>
    </div>
  );
}
