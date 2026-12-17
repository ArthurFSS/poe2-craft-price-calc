import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import {
  CASTLES_ENDPOINT,
  CASTLES_LEAGUE,
  FACTIONS,
  REFRESH_MS,
  adjacencyEdges,
  factionColor,
  factionSummary,
  formatDateTime,
  formatStrength,
  isBloodMoon,
  isUnderAttack,
  normalizeCastles,
  splitAccount,
  timeAgo,
  topAccounts,
} from './castles';

const DAY_MS = 24 * 60 * 60 * 1000;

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

// Dados da API + atualização automática. Em erro mantém os últimos dados.
function useCastles() {
  const [state, setState] = useState({ status: 'loading', castles: [], updatedAt: null, fetchedAt: null, error: null });

  const load = useCallback(async () => {
    setState((current) => ({ ...current, status: current.castles.length ? 'refreshing' : 'loading' }));
    try {
      const response = await fetch(CASTLES_ENDPOINT, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { castles, updatedAt } = normalizeCastles(await response.json());
      setState({ status: 'ready', castles, updatedAt, fetchedAt: new Date(), error: null });
    } catch (error) {
      setState((current) => ({ ...current, status: 'error', error: error.message }));
    }
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, [load]);

  return { ...state, reload: load };
}

function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(interval);
  }, [intervalMs]);
  return now;
}

function FactionDot({ faction, size = 9 }) {
  return (
    <i
      aria-hidden="true"
      className="cs-dot"
      style={{ width: size, height: size, background: factionColor(faction) }}
    />
  );
}

function FactionTag({ faction }) {
  return (
    <span className="cs-faction">
      <FactionDot faction={faction} />
      {faction}
    </span>
  );
}

function Account({ account }) {
  const { name, tag } = splitAccount(account);
  return (
    <span className="cs-account" title={account}>
      {name}<small>{tag}</small>
    </span>
  );
}

function StrengthBar({ value }) {
  return (
    <span className="cs-strength" title={`Relative strength ${formatStrength(value)}`}>
      <span><i style={{ width: `${Math.round(value * 100)}%` }} /></span>
      <b>{formatStrength(value)}</b>
    </span>
  );
}

function CastleTipContent({ castle, now }) {
  return (
    <>
      <strong>Castle #{castle.index} · {castle.faction}</strong>
      <div className="inv-tip-row"><em>Held by</em><b>{castle.account || '—'}</b></div>
      <div className="inv-tip-row"><em>Captured</em><b>{timeAgo(castle.captured, now)}</b></div>
      <div className="inv-tip-row"><em>Relative strength</em><b>{formatStrength(castle.strength)}</b></div>
      <div className="inv-tip-row"><em>Commanders</em><b>{castle.commanders}</b></div>
      {castle.flagLabels.length > 0 && <small>{castle.flagLabels.join(' · ')}</small>}
      <small>Click to see details</small>
    </>
  );
}

// ---------- faction share ----------

function FactionShare({ summary, onPick, active }) {
  const tip = useTip();
  return (
    <section className="inv-panel">
      <header>
        <h2>Who holds the Atlas</h2>
        <p>Share of castles per faction. Click a faction to filter the map and the table.</p>
      </header>
      <div className="inv-chart" ref={tip.ref}>
        <div className="cs-share-bar" role="img" aria-label="Castle share per faction">
          {summary.filter((f) => f.count > 0).map((f) => (
            <button
              aria-label={`${f.faction}: ${f.count} castles`}
              className={active !== 'all' && active !== f.faction ? 'dim' : ''}
              key={f.faction}
              onClick={() => onPick(active === f.faction ? 'all' : f.faction)}
              onMouseLeave={tip.hide}
              onMouseMove={(event) => tip.show(event, (
                <>
                  <strong>{f.faction}</strong>
                  <div className="inv-tip-row"><em>Castles</em><b>{f.count} ({Math.round(f.share * 100)}%)</b></div>
                  <div className="inv-tip-row"><em>Commanders</em><b>{f.commanders}</b></div>
                  <div className="inv-tip-row"><em>Avg. strength</em><b>{formatStrength(f.strength)}</b></div>
                </>
              ))}
              style={{ flexGrow: f.count, background: factionColor(f.faction) }}
              type="button"
            />
          ))}
        </div>
        {tip.node}
      </div>
      <div className="cs-share-legend">
        {summary.map((f) => (
          <button
            aria-pressed={active === f.faction}
            className={`cs-share-item${active === f.faction ? ' active' : ''}`}
            key={f.faction}
            onClick={() => onPick(active === f.faction ? 'all' : f.faction)}
            type="button"
          >
            <span className="cs-share-name"><FactionDot faction={f.faction} size={10} /> {f.faction}</span>
            <strong>{f.count} <em>{Math.round(f.share * 100)}%</em></strong>
            <small>{f.commanders} commanders · avg. strength {formatStrength(f.strength)}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------- atlas map ----------

function AtlasMap({ castles, edges, selected, onSelect, isMatch, now }) {
  const tip = useTip();
  const width = useWidth(tip.ref, 760);
  const [hovered, setHovered] = useState(null);

  const layout = useMemo(() => {
    if (!castles.length) return null;
    const xs = castles.map((c) => c.x);
    const ys = castles.map((c) => c.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pad = 22;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const unit = Math.min((width - pad * 2) / spanX, 24);
    const height = Math.max(280, spanY * unit + pad * 2);
    const offsetX = (width - spanX * unit) / 2;
    const offsetY = (height - spanY * unit) / 2;
    const maxCommanders = Math.max(1, ...castles.map((c) => c.commanders));
    const point = (c) => ({
      cx: offsetX + (c.x - minX) * unit,
      cy: offsetY + (c.y - minY) * unit,
      r: 5 + Math.sqrt(c.commanders / maxCommanders) * 8,
    });
    return { height, point };
  }, [castles, width]);

  if (!layout) return <p className="inv-empty">No castles to show.</p>;

  const focus = hovered ?? selected;
  const focusSet = focus ? new Set([focus.index, ...focus.adjacent]) : null;
  const hasFlags = castles.some((c) => c.flagLabels.length > 0);

  return (
    <div className="inv-chart cs-map" ref={tip.ref}>
      <svg
        aria-label="Atlas map of castles, colored by faction"
        height={layout.height}
        role="img"
        viewBox={`0 0 ${width} ${layout.height}`}
        width={width}
      >
        <g>
          {edges.map(([a, b]) => {
            const pa = layout.point(a);
            const pb = layout.point(b);
            const front = a.faction !== b.faction;
            const lit = focus && (a.index === focus.index || b.index === focus.index);
            const dim = !isMatch(a) && !isMatch(b);
            return (
              <line
                className={`cs-edge${front ? ' front' : ''}${lit ? ' lit' : ''}${dim ? ' dim' : ''}`}
                key={`${a.index}-${b.index}`}
                stroke={front ? undefined : factionColor(a.faction)}
                x1={pa.cx}
                x2={pb.cx}
                y1={pa.cy}
                y2={pb.cy}
              />
            );
          })}
        </g>
        <g>
          {castles.map((castle) => {
            const p = layout.point(castle);
            const matched = isMatch(castle);
            const faded = !matched || (focusSet && !focusSet.has(castle.index));
            const isSelected = selected?.index === castle.index;
            return (
              <g
                className={`cs-node${faded ? ' faded' : ''}${isSelected ? ' selected' : ''}`}
                key={castle.index}
                onClick={() => onSelect(isSelected ? null : castle)}
                onMouseLeave={() => { setHovered(null); tip.hide(); }}
                onMouseMove={(event) => {
                  setHovered(castle);
                  tip.show(event, <CastleTipContent castle={castle} now={now} />);
                }}
              >
                {isUnderAttack(castle) && <circle className="cs-attack" cx={p.cx} cy={p.cy} r={p.r + 5} />}
                {isSelected && <circle className="cs-selected-ring" cx={p.cx} cy={p.cy} r={p.r + 4} />}
                <circle className="cs-castle" cx={p.cx} cy={p.cy} fill={factionColor(castle.faction)} r={p.r} />
                {isBloodMoon(castle) && <circle className="cs-moon" cx={p.cx + p.r * .75} cy={p.cy - p.r * .75} r={3.5} />}
                <circle className="cs-hit" cx={p.cx} cy={p.cy} r={p.r + 7} />
              </g>
            );
          })}
        </g>
      </svg>
      {tip.node}
      <div className="cs-map-legend">
        {FACTIONS.map((faction) => (
          <span key={faction}><FactionDot faction={faction} /> {faction}</span>
        ))}
        <span><i className="cs-legend-line" /> Same-faction link</span>
        <span><i className="cs-legend-line front" /> Front line (different factions)</span>
        <span>Bigger circle = more commanders</span>
        {hasFlags && <span><i className="cs-legend-attack" /> Under attack</span>}
        {hasFlags && <span><i className="cs-legend-moon" /> Blood moon</span>}
      </div>
    </div>
  );
}

function CastleDetails({ castle, byIndex, onSelect, now }) {
  if (!castle) {
    return (
      <div className="cs-details empty">
        <Icon name="castle" size={26} />
        <p>Hover a castle to see who holds it, or click one to pin its details here.</p>
      </div>
    );
  }

  const neighbors = castle.adjacent.map((i) => byIndex.get(i)).filter(Boolean);
  const hostile = neighbors.filter((n) => n.faction !== castle.faction).length;

  return (
    <div className="cs-details">
      <header>
        <span className="eyebrow">Castle #{castle.index}</span>
        <FactionTag faction={castle.faction} />
      </header>
      <dl>
        <div><dt>Held by</dt><dd>{castle.account ? <Account account={castle.account} /> : '—'}</dd></div>
        <div>
          <dt>Captured</dt>
          <dd>{timeAgo(castle.captured, now)} <small>{formatDateTime(castle.captured)}</small></dd>
        </div>
        <div><dt>Relative strength</dt><dd><StrengthBar value={castle.strength} /></dd></div>
        <div><dt>Commanders</dt><dd>{castle.commanders}</dd></div>
        <div><dt>Atlas block</dt><dd>x {castle.x}, y {castle.y}</dd></div>
        <div>
          <dt>Flags</dt>
          <dd>{castle.flagLabels.length ? castle.flagLabels.join(' · ') : <span className="muted">None</span>}</dd>
        </div>
      </dl>
      <div className="cs-neighbors">
        <span>
          Adjacent castles ({neighbors.length}){hostile > 0 && <em> · {hostile} enemy</em>}
        </span>
        <div>
          {neighbors.map((n) => (
            <button key={n.index} onClick={() => onSelect(n)} title={`${n.faction} · ${n.account}`} type="button">
              <FactionDot faction={n.faction} /> #{n.index}
            </button>
          ))}
        </div>
      </div>
      <button className="cs-clear" onClick={() => onSelect(null)} type="button">Clear selection</button>
    </div>
  );
}

// ---------- lists ----------

function RecentCaptures({ castles, onSelect, now }) {
  const recent = useMemo(
    () => castles.filter((c) => c.captured).sort((a, b) => b.captured - a.captured).slice(0, 10),
    [castles],
  );
  return (
    <section className="inv-panel">
      <header>
        <h2>Latest captures</h2>
        <p>The 10 castles that changed hands most recently.</p>
      </header>
      {recent.length === 0 ? <p className="inv-empty">No captures yet.</p> : (
        <ol className="cs-list">
          {recent.map((c) => (
            <li key={c.index}>
              <button onClick={() => onSelect(c)} type="button">
                <FactionDot faction={c.faction} />
                <span className="cs-list-main">
                  <Account account={c.account} />
                  <small>#{c.index} · {c.faction}</small>
                </span>
                <span className="cs-list-side">{timeAgo(c.captured, now)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function TopHolders({ castles, onSearch }) {
  const top = useMemo(() => topAccounts(castles, 10), [castles]);
  return (
    <section className="inv-panel">
      <header>
        <h2>Top holders</h2>
        <p>Accounts holding the most castles. Click one to highlight their castles.</p>
      </header>
      {top.length === 0 ? <p className="inv-empty">No accounts yet.</p> : (
        <ol className="cs-list">
          {top.map((entry) => (
            <li key={entry.account}>
              <button onClick={() => onSearch(entry.account)} type="button">
                <FactionDot faction={entry.faction} />
                <span className="cs-list-main">
                  <Account account={entry.account} />
                  <small>{entry.commanders} commanders</small>
                </span>
                <span className="cs-list-side"><b>{entry.count}</b> {entry.count === 1 ? 'castle' : 'castles'}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------- table ----------

const COLUMNS = [
  { key: 'index', label: '#', num: true, value: (c) => c.index },
  { key: 'faction', label: 'Faction', value: (c) => c.faction },
  { key: 'account', label: 'Held by', value: (c) => c.account.toLowerCase() },
  { key: 'captured', label: 'Captured', num: true, value: (c) => c.captured?.getTime() ?? 0 },
  { key: 'strength', label: 'Strength', num: true, value: (c) => c.strength },
  { key: 'commanders', label: 'Commanders', num: true, value: (c) => c.commanders },
  { key: 'adjacent', label: 'Adjacent', num: true, value: (c) => c.adjacent.length },
  { key: 'flags', label: 'Flags', value: (c) => c.flagLabels.join(' ') },
];

function CastleTable({ castles, selected, onSelect, now }) {
  const [sort, setSort] = useState({ key: 'captured', dir: 'desc' });
  const rows = useMemo(() => {
    const column = COLUMNS.find((c) => c.key === sort.key) ?? COLUMNS[0];
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...castles].sort((a, b) => {
      const va = column.value(a);
      const vb = column.value(b);
      if (va < vb) return -sign;
      if (va > vb) return sign;
      return a.index - b.index;
    });
  }, [castles, sort]);

  const toggleSort = (key) => setSort((current) => (
    current.key === key
      ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: key === 'faction' || key === 'account' || key === 'index' ? 'asc' : 'desc' }
  ));

  return (
    <section className="inv-panel">
      <header>
        <h2>All castles</h2>
        <p>{castles.length} {castles.length === 1 ? 'castle' : 'castles'} with the current filters. Click a row to show it on the map.</p>
      </header>
      <div className="inv-table-wrap cs-table-wrap">
        <table className="inv-table">
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th
                  aria-sort={sort.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={column.num ? 'num' : ''}
                  key={column.key}
                >
                  <button onClick={() => toggleSort(column.key)} type="button">
                    {column.label}
                    <span className="inv-sort">{sort.key === column.key ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr
                className={`cs-row${selected?.index === c.index ? ' selected' : ''}`}
                key={c.index}
                onClick={() => onSelect(c)}
              >
                <td className="num muted">{c.index}</td>
                <td><FactionTag faction={c.faction} /></td>
                <td><Account account={c.account} /></td>
                <td className="num" title={formatDateTime(c.captured)}>{timeAgo(c.captured, now)}</td>
                <td className="num"><StrengthBar value={c.strength} /></td>
                <td className="num">{c.commanders}</td>
                <td className="num muted">{c.adjacent.length}</td>
                <td className="muted">{c.flagLabels.join(' · ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------- view ----------

export default function CastlesView() {
  const { status, castles, updatedAt, error, reload } = useCastles();
  const now = useNow();
  const [faction, setFactionState] = useState('all');
  const [search, setSearchState] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(null);
  // Mudar o filtro limpa a seleção: senão o destaque dos vizinhos esconde o filtro.
  const setFaction = (value) => { setFactionState(value); setSelectedIndex(null); };
  const setSearch = (value) => { setSearchState(value); setSelectedIndex(null); };

  const byIndex = useMemo(() => new Map(castles.map((c) => [c.index, c])), [castles]);
  const edges = useMemo(() => adjacencyEdges(castles), [castles]);
  const summary = useMemo(() => factionSummary(castles), [castles]);
  const selected = selectedIndex != null ? byIndex.get(selectedIndex) ?? null : null;

  const query = search.trim().toLowerCase();
  const isMatch = useCallback((c) => (
    (faction === 'all' || c.faction === faction)
    && (!query || c.account.toLowerCase().includes(query))
  ), [faction, query]);
  const filtered = useMemo(() => castles.filter(isMatch), [castles, isMatch]);

  const kpis = useMemo(() => {
    const leader = [...summary].sort((a, b) => b.count - a.count)[0];
    const lastDay = castles.filter((c) => c.captured && now - c.captured.getTime() <= DAY_MS);
    const latest = castles.reduce((best, c) => (c.captured && (!best || c.captured > best) ? c.captured : best), null);
    const commanders = castles.reduce((sum, c) => sum + c.commanders, 0);
    const flagged = castles.filter((c) => c.flagLabels.length > 0).length;
    return { leader, lastDay: lastDay.length, latest, commanders, flagged };
  }, [castles, summary, now]);

  const mapRef = useRef(null);
  const selectCastle = (castle) => setSelectedIndex(castle ? castle.index : null);
  // Clique numa lista/tabela abaixo do mapa: seleciona e rola até o mapa.
  const showOnMap = (castle) => {
    selectCastle(castle);
    mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const pickAccount = (account) => {
    setSearch(account);
    setFaction('all');
  };

  return (
    <div className="invest-view castles-view">
      <section className="hero inv-hero">
        <div>
          <span className="eyebrow">Atlas war · {CASTLES_LEAGUE}</span>
          <h1>Who holds the Atlas.<br /> <em>Castle by castle.</em></h1>
          <p className="inv-lede">
            Live state of the endgame castles from the official Path of Exile API: which faction and
            account holds each one, when it was taken, how strong it is and which castles border it.
          </p>
        </div>
        <div className="summary-card cs-status">
          <span>Data from the PoE API</span>
          <div>
            <strong>{updatedAt ? timeAgo(updatedAt, now) : '—'}</strong>
          </div>
          <small>{updatedAt ? `Last update ${formatDateTime(updatedAt)}` : 'Waiting for data'}</small>
          <button
            className="cs-refresh"
            disabled={status === 'loading' || status === 'refreshing'}
            onClick={reload}
            type="button"
          >
            <Icon name="refresh" size={14} />
            {status === 'loading' || status === 'refreshing' ? 'Updating…' : 'Refresh'}
          </button>
        </div>
      </section>

      {status === 'error' && (
        <div className="update-banner" role="status">
          <span className="update-spinner" aria-hidden="true" />
          <p>
            <strong>Couldn&apos;t reach the castles API ({error}).</strong>
            <span>{castles.length ? 'Showing the last data loaded. ' : ''}It tries again every 2 minutes.</span>
          </p>
        </div>
      )}

      {status === 'loading' && castles.length === 0 ? (
        <p className="inv-loading">Loading castles…</p>
      ) : castles.length > 0 && (
        <>
          <div className="inv-kpis">
            <div className="inv-kpi">
              <span>Castles</span>
              <strong>{castles.length}</strong>
              <small>{edges.length} borders between them</small>
            </div>
            <div className="inv-kpi">
              <span>Leading faction</span>
              <strong>{kpis.leader?.faction ?? '—'} <em>{kpis.leader ? `${Math.round(kpis.leader.share * 100)}%` : ''}</em></strong>
              <small>{kpis.leader ? `${kpis.leader.count} castles held` : ''}</small>
            </div>
            <div className="inv-kpi">
              <span>Captures in 24h</span>
              <strong>{kpis.lastDay}</strong>
              <small>Latest {timeAgo(kpis.latest, now)}</small>
            </div>
            <div className="inv-kpi">
              <span>Commanders stationed</span>
              <strong>{kpis.commanders.toLocaleString('en-US')}</strong>
              <small>
                {kpis.flagged > 0
                  ? `${kpis.flagged} castles with active flags`
                  : `Avg. ${(kpis.commanders / castles.length).toFixed(1)} per castle`}
              </small>
            </div>
          </div>

          <FactionShare active={faction} onPick={setFaction} summary={summary} />

          <div className="inv-filters">
            <div className="inv-field inline">
              <span>Faction</span>
              <div className="inv-segmented" role="radiogroup" aria-label="Faction">
                {['all', ...FACTIONS].map((value) => (
                  <button
                    aria-checked={faction === value}
                    className={faction === value ? 'active' : ''}
                    key={value}
                    onClick={() => setFaction(value)}
                    role="radio"
                    type="button"
                  >
                    {value === 'all' ? 'All' : <><FactionDot faction={value} /> {value}</>}
                  </button>
                ))}
              </div>
            </div>
            <label className="inv-search">
              <input
                aria-label="Search account"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search account…"
                type="search"
                value={search}
              />
            </label>
            {(faction !== 'all' || query) && (
              <button
                className="cs-clear inline"
                onClick={() => { setFactionState('all'); setSearch(''); }}
                type="button"
              >
                Clear filters
              </button>
            )}
          </div>

          <section className="inv-panel cs-map-panel" ref={mapRef}>
            <header>
              <h2>Atlas map</h2>
              <p>
                Each circle is a castle at its Atlas block, colored by faction. Lines connect adjacent castles;
                dashed lines are front lines between different factions.
              </p>
            </header>
            <div className="cs-map-layout">
              <AtlasMap
                castles={castles}
                edges={edges}
                isMatch={isMatch}
                now={now}
                onSelect={selectCastle}
                selected={selected}
              />
              <CastleDetails byIndex={byIndex} castle={selected} now={now} onSelect={selectCastle} />
            </div>
          </section>

          <div className="inv-grid-2">
            <RecentCaptures castles={filtered} now={now} onSelect={showOnMap} />
            <TopHolders castles={faction === 'all' ? castles : castles.filter((c) => c.faction === faction)} onSearch={pickAccount} />
          </div>

          <CastleTable castles={filtered} now={now} onSelect={showOnMap} selected={selected} />
        </>
      )}
    </div>
  );
}
