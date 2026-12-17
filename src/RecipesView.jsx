import { useEffect, useMemo, useState } from 'react';
import { Icon } from './icons';
import { CURRENCIES, factorFor, useCurrency } from './currency';
import {
  formatDivine, priceLookupKey, recipeTotal, refreshRecipePrices, stepTotal,
} from './model';
import { CopyLinkButton } from './PublishModal';
import {
  PAGE_SIZE, getRecipe, isRecipesConfigured, searchRecipes, shareUrl,
} from './recipesApi';

const SEARCH_DELAY_MS = 300;

const asNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const timeAgo = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 60) return `${days}d ago`;
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(date);
};

// O craft salvo no banco, já com formato seguro para os cálculos do model.
const safeCraft = (record) => {
  const craft = record?.craft ?? {};
  return {
    name: String(record?.name ?? craft.name ?? ''),
    base: { item: String(craft.base?.item ?? ''), price: asNumber(craft.base?.price) },
    steps: (Array.isArray(craft.steps) ? craft.steps : []).map((step) => ({
      comment: String(step?.comment ?? ''),
      repetitions: Math.max(1, Math.floor(asNumber(step?.repetitions, 1))),
      lines: (Array.isArray(step?.lines) ? step.lines : []).map((line) => ({
        type: String(line?.type ?? ''),
        item: String(line?.item ?? ''),
        qty: asNumber(line?.qty, 1),
        price: asNumber(line?.price),
      })),
    })),
  };
};

// Itens distintos usados no craft (para os ícones do card).
const uniqueItems = (craft) => {
  const seen = new Map();
  craft.steps.forEach((step) => step.lines.forEach((line) => {
    if (!line.item) return;
    const key = priceLookupKey(line.type, line.item);
    if (!seen.has(key)) seen.set(key, { type: line.type, item: line.item });
  }));
  return [...seen.values()];
};

function useRecipeCost(craft, latestPrices) {
  const currency = useCurrency();
  return useMemo(() => {
    const priced = latestPrices.size ? refreshRecipePrices(craft, latestPrices) : craft;
    const otherCode = currency.code === 'chaos' ? 'divine' : 'chaos';
    return {
      priced,
      total: recipeTotal(priced, currency.factor),
      other: currency.rate ? recipeTotal(priced, factorFor(otherCode, currency.rate)) : null,
      otherLabel: CURRENCIES[otherCode].label,
      label: currency.label,
      factor: currency.factor,
    };
  }, [craft, latestPrices, currency]);
}

function ItemIcon({ item, images, size = 28 }) {
  const src = images.get(priceLookupKey(item.type, item.item));
  return src
    ? <img alt="" className="rl-item-icon" height={size} loading="lazy" src={src} title={item.item} width={size} />
    : <span className="rl-item-icon placeholder" style={{ width: size, height: size }} title={item.item}>{item.item.slice(0, 1)}</span>;
}

function RecipeCard({ record, images, latestPrices, onOpen }) {
  const craft = useMemo(() => safeCraft(record), [record]);
  const items = useMemo(() => uniqueItems(craft), [craft]);
  const cost = useRecipeCost(craft, latestPrices);
  const shown = items.slice(0, 7);

  return (
    <article className="rl-card">
      <button className="rl-card-main" onClick={() => onOpen(record)} type="button">
        <header>
          <h3>{record.name}</h3>
          <span>{record.author ? `by ${record.author}` : 'Anonymous'} · {timeAgo(record.created_at)}</span>
        </header>
        {craft.base.item && <p className="rl-base">Base: {craft.base.item}</p>}
        {record.description && <p className="rl-desc">{record.description}</p>}
        <div className="rl-items">
          {shown.map((item) => <ItemIcon images={images} item={item} key={`${item.type}-${item.item}`} />)}
          {items.length > shown.length && <span className="rl-more">+{items.length - shown.length}</span>}
        </div>
        <footer>
          <span>{craft.steps.length} {craft.steps.length === 1 ? 'step' : 'steps'}</span>
          <strong>{formatDivine(cost.total)} <em>{cost.label}</em></strong>
        </footer>
      </button>
    </article>
  );
}

function RecipeDetail({ record, images, latestPrices, onClose, onOpenInWorkbench }) {
  const craft = useMemo(() => safeCraft(record), [record]);
  const cost = useRecipeCost(craft, latestPrices);
  const url = shareUrl(record.slug);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        aria-labelledby="recipe-detail-title"
        aria-modal="true"
        className="unsaved-modal rl-detail"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <span className="eyebrow">Recipe library</span>
        <h2 id="recipe-detail-title">{record.name}</h2>
        <p className="rl-meta">
          {record.author ? `by ${record.author}` : 'Anonymous'} · published {timeAgo(record.created_at)}
        </p>
        {record.description && <p className="rl-detail-desc">{record.description}</p>}

        <div className="rl-detail-cost">
          <span>Cost at current prices</span>
          <strong>{formatDivine(cost.total)} <em>{cost.label}</em></strong>
          {cost.other != null && <small>≈ {formatDivine(cost.other)} {cost.otherLabel}</small>}
        </div>

        <ol className="rl-steps">
          {craft.base.item && (
            <li className="rl-step base">
              <span className="rl-step-num">B</span>
              <div>
                <strong>{craft.base.item}</strong>
                <small>Base item</small>
              </div>
              <b>{formatDivine(craft.base.price * cost.factor)}</b>
            </li>
          )}
          {cost.priced.steps.map((step, index) => (
            <li className="rl-step" key={index}>
              <span className="rl-step-num">{index + 1}</span>
              <div>
                <div className="rl-step-lines">
                  {step.lines.filter((line) => line.item).map((line, lineIndex) => (
                    <span key={lineIndex}>
                      <ItemIcon images={images} item={line} size={20} />
                      {Number(line.qty) !== 1 && `${line.qty}× `}{line.item}
                    </span>
                  ))}
                  {step.lines.every((line) => !line.item) && <span className="muted">No item</span>}
                </div>
                {(step.comment || step.repetitions > 1) && (
                  <small>
                    {step.repetitions > 1 && `${step.repetitions} runs`}
                    {step.repetitions > 1 && step.comment && ' · '}
                    {step.comment}
                  </small>
                )}
              </div>
              <b>{formatDivine(stepTotal(step, cost.factor))}</b>
            </li>
          ))}
        </ol>

        <div className="rl-share">
          <input aria-label="Share link" onFocus={(event) => event.target.select()} readOnly value={url} />
          <CopyLinkButton className="rl-copy" url={url} />
        </div>

        <div className="modal-actions">
          <button className="modal-cancel" onClick={onClose} type="button">Close</button>
          <button className="primary-button" onClick={() => onOpenInWorkbench(record)} type="button">
            <Icon name="hammer" size={16} />
            Open in workbench
          </button>
        </div>
      </section>
    </div>
  );
}

export default function RecipesView({ slug, priceData, onOpenInWorkbench, onCloseDetail }) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [results, setResults] = useState({ status: 'loading', recipes: [], hasMore: false, error: null });
  const [detail, setDetail] = useState({ status: 'idle', record: null, error: null });

  // Imagens e preços atuais, por tipo + nome do item.
  const images = useMemo(() => new Map(
    priceData.filter((item) => item.Image).map((item) => [priceLookupKey(item.Source, item.Name), item.Image]),
  ), [priceData]);
  const latestPrices = useMemo(() => new Map(
    priceData.map((item) => [priceLookupKey(item.Source, item.Name), item.Price]),
  ), [priceData]);

  useEffect(() => {
    const timeout = setTimeout(() => setDebounced(query), SEARCH_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    if (!isRecipesConfigured()) {
      setResults({ status: 'error', recipes: [], hasMore: false, error: 'The recipe library is not available right now.' });
      return undefined;
    }
    const controller = new AbortController();
    setResults((current) => ({ ...current, status: 'loading', error: null }));
    searchRecipes({ query: debounced, signal: controller.signal })
      .then(({ recipes, hasMore }) => setResults({ status: 'ready', recipes, hasMore, error: null }))
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setResults({ status: 'error', recipes: [], hasMore: false, error: error.message });
      });
    return () => controller.abort();
  }, [debounced]);

  const loadMore = async () => {
    setResults((current) => ({ ...current, status: 'loading-more' }));
    try {
      const page = await searchRecipes({ query: debounced, offset: results.recipes.length });
      setResults((current) => {
        const known = new Set(current.recipes.map((r) => r.id));
        return {
          status: 'ready',
          recipes: [...current.recipes, ...page.recipes.filter((r) => !known.has(r.id))],
          hasMore: page.hasMore,
          error: null,
        };
      });
    } catch (error) {
      setResults((current) => ({ ...current, status: 'ready', error: error.message }));
    }
  };

  // Link direto (#recipe/<slug>): usa o que já está na lista ou busca no banco.
  useEffect(() => {
    if (!slug) {
      setDetail({ status: 'idle', record: null, error: null });
      return undefined;
    }
    const known = results.recipes.find((r) => r.slug === slug);
    if (known) {
      setDetail({ status: 'ready', record: known, error: null });
      return undefined;
    }
    const controller = new AbortController();
    setDetail({ status: 'loading', record: null, error: null });
    getRecipe(slug, { signal: controller.signal })
      .then((record) => setDetail(record
        ? { status: 'ready', record, error: null }
        : { status: 'error', record: null, error: 'This recipe link does not exist.' }))
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setDetail({ status: 'error', record: null, error: error.message });
      });
    return () => controller.abort();
  }, [slug]);

  const openDetail = (record) => { window.location.hash = `#recipe/${record.slug}`; };
  const searching = debounced.trim().length > 0;

  return (
    <div className="invest-view recipes-view">
      <section className="hero inv-hero">
        <div>
          <span className="eyebrow">Recipe library</span>
          <h1>Crafts from the community.<br /> <em>Priced right now.</em></h1>
          <p className="inv-lede">
            Recipes anyone can publish, no account needed. Costs are recalculated with the current prices,
            so an old recipe always shows what it costs today. Open one in the workbench to tweak and save it.
          </p>
        </div>
        <div className="summary-card rl-howto">
          <span>Share yours</span>
          <p>Open a craft in the workbench and click <strong>Publish</strong>.</p>
          <a className="rl-howto-link" href="#craft"><Icon name="hammer" size={14} /> Go to workbench</a>
        </div>
      </section>

      <div className="inv-filters rl-search">
        <label className="rl-search-field">
          <Icon name="search" size={16} />
          <input
            aria-label="Search recipes"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name, item, author… e.g. omen boots"
            type="search"
            value={query}
          />
        </label>
        <span className="rl-count">
          {results.status === 'loading' ? 'Searching…'
            : results.status === 'error' ? ''
              : `${results.recipes.length}${results.hasMore ? '+' : ''} ${searching ? 'found' : 'recipes'}`}
        </span>
      </div>

      {results.status === 'error' && (
        <div className="update-banner" role="status">
          <span className="update-spinner" aria-hidden="true" />
          <p>
            <strong>Couldn&apos;t load the recipe library.</strong>
            <span>{results.error}</span>
          </p>
        </div>
      )}

      {results.status !== 'error' && results.recipes.length === 0 && results.status !== 'loading' && (
        <div className="rl-empty">
          <Icon name="book" size={30} />
          <h2>{searching ? 'No recipes match your search' : 'No recipes yet'}</h2>
          <p>{searching ? 'Try fewer or different words.' : 'Be the first: open a craft in the workbench and click Publish.'}</p>
        </div>
      )}

      <div className="rl-grid">
        {results.recipes.map((record) => (
          <RecipeCard
            images={images}
            key={record.id}
            latestPrices={latestPrices}
            onOpen={openDetail}
            record={record}
          />
        ))}
      </div>

      {results.hasMore && (
        <div className="rl-load-more">
          <button disabled={results.status === 'loading-more'} onClick={loadMore} type="button">
            {results.status === 'loading-more' ? 'Loading…' : `Load ${PAGE_SIZE} more`}
          </button>
        </div>
      )}

      {detail.status === 'ready' && detail.record && (
        <RecipeDetail
          images={images}
          latestPrices={latestPrices}
          onClose={onCloseDetail}
          onOpenInWorkbench={onOpenInWorkbench}
          record={detail.record}
        />
      )}
      {(detail.status === 'loading' || detail.status === 'error') && (
        <div className="modal-backdrop" role="presentation" onMouseDown={onCloseDetail}>
          <section className="unsaved-modal share-modal" onMouseDown={(event) => event.stopPropagation()} role="dialog">
            {detail.status === 'loading' ? <p>Loading recipe…</p> : (
              <>
                <div className="modal-icon"><Icon name="alert" size={22} /></div>
                <h2>Recipe not found</h2>
                <p>{detail.error}</p>
                <div className="modal-actions">
                  <button className="primary-button" onClick={onCloseDetail} type="button">Browse recipes</button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
