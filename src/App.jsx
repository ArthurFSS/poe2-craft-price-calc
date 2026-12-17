import {
  Suspense, lazy, useEffect, useMemo, useState,
} from 'react';
import { Icon } from './icons';
import PublishModal from './PublishModal';
import {
  CURRENCIES, CurrencyContext, factorFor, roundTo2, useCurrency,
} from './currency';
import {
  createLine,
  createRecipe,
  createStep,
  formatDivine,
  lineTotal,
  normalizeCrafts,
  priceLookupKey,
  refreshRecipePrices,
  recipeTotal,
  roundDivineUp,
  stepTotal,
  stepUnitTotal,
} from './model';

const InvestView = lazy(() => import('./InvestView'));
const CastlesView = lazy(() => import('./CastlesView'));
const RecipesView = lazy(() => import('./RecipesView'));

const TAB_HASHES = { '#invest': 'invest', '#castles': 'castles', '#recipes': 'recipes' };
// #recipe/<slug> abre a biblioteca já com a recipe compartilhada aberta.
const routeFromHash = () => {
  const { hash } = window.location;
  const shared = hash.match(/^#recipe\/([\w-]+)/);
  if (shared) return { tab: 'recipes', slug: decodeURIComponent(shared[1]) };
  return { tab: TAB_HASHES[hash] ?? 'craft', slug: null };
};

const STORAGE_KEY = 'forge-poe2-saved-crafts-v3';
const CURRENCY_KEY = 'forge-poe2-currency';
const LEGACY_STORAGE_KEY = 'forge-poe2-crafts-v2';
const PRICES_FILE_UPDATED_AT = __PRICES_UPDATED_AT__;

// Live prices come straight from Supabase (REST). The bundled prices.json is the
// fallback shown if Supabase can't be reached.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const ITEMS_ENDPOINT = SUPABASE_URL ? `${SUPABASE_URL}/rest/v1/items?select=*` : '';
const SYNC_ENDPOINT = SUPABASE_URL
  ? `${SUPABASE_URL}/rest/v1/sync_state?select=LastUpdatedAt&Id=eq.1`
  : '';
const FETCH_TIMEOUT_MS = 8000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 4000;

const formatUpdatedAt = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
};

const cloneCraft = (craft) => (
  globalThis.structuredClone
    ? globalThis.structuredClone(craft)
    : JSON.parse(JSON.stringify(craft))
);

// A single craft encoded as a base64 string that can be copied and shared.
const encodeCraft = (craft) => {
  const json = JSON.stringify({ v: 3, crafts: [craft] });
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
};

const decodeCraft = (code) => {
  const binary = atob(code.trim());
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const json = new TextDecoder().decode(bytes);
  const crafts = normalizeCrafts(JSON.parse(json));
  if (!crafts.length) throw new Error('The code does not contain a craft.');
  return crafts[0];
};

const loadSavedCrafts = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizeCrafts(JSON.parse(saved));

    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    return legacy ? normalizeCrafts(JSON.parse(legacy)) : [];
  } catch {
    return [];
  }
};

function CurrencyToggle({ value, rate, onChange }) {
  return (
    <div className="currency-toggle">
      <div aria-label="Active currency" className="currency-switch" role="radiogroup">
        {Object.values(CURRENCIES).map((currency) => {
          const disabled = currency.code === 'chaos' && !rate;
          return (
            <button
              aria-checked={value === currency.code}
              className={value === currency.code ? 'active' : ''}
              disabled={disabled}
              key={currency.code}
              onClick={() => onChange(currency.code)}
              role="radio"
              title={disabled ? 'Chaos Orb price not available yet' : `Show values in ${currency.label}`}
              type="button"
            >
              {currency.label}
            </button>
          );
        })}
      </div>
      <small>{rate ? `1 Divine = ${roundTo2(rate).toLocaleString('en-US')} Chaos` : 'Chaos rate unavailable'}</small>
    </div>
  );
}

function IconButton({ label, icon, className = '', ...props }) {
  return (
    <button className={`icon-button ${className}`} title={label} aria-label={label} {...props}>
      <Icon name={icon} size={16} />
    </button>
  );
}

function NumberInput({ value, onChange, min = 0, step = 'any', label }) {
  return (
    <input
      aria-label={label}
      className="number-input"
      min={min}
      onChange={(event) => onChange(Number(event.target.value))}
      step={step}
      type="number"
      value={value}
    />
  );
}

function IngredientLine({ line, prices, types, canRemove, onChange, onRemove }) {
  const currency = useCurrency();
  const items = prices.get(line.type) ?? [];
  const selectedImage = line.item
    ? items.find((candidate) => candidate.Name === line.item)?.Image || ''
    : '';

  const selectType = (type) => onChange({ ...line, type, item: '', price: 0 });
  const selectItem = (itemName) => {
    const item = items.find((candidate) => candidate.Name === itemName);
    onChange({ ...line, item: itemName, price: Number(item?.Price) || 0 });
  };

  return (
    <div className="ingredient-row">
      <div className="field type-field">
        <label>Type</label>
        <select value={line.type} onChange={(event) => selectType(event.target.value)}>
          <option value="">Select</option>
          {types.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </div>

      <div className="field item-field">
        <label>Item</label>
        <div className={`select-with-icon${selectedImage ? ' has-icon' : ''}`}>
          {selectedImage && <img alt="" className="select-icon" src={selectedImage} />}
          <select
            disabled={!line.type}
            value={line.item}
            onChange={(event) => selectItem(event.target.value)}
          >
            <option value="">{line.type ? 'Select item' : 'Choose a type first'}</option>
            {items.map((item) => <option key={`${item.Id}-${item.Name}`} value={item.Name}>{item.Name}</option>)}
          </select>
        </div>
      </div>

      <div className="field qty-field">
        <label>Qty</label>
        <NumberInput
          label="Quantity"
          min={0}
          value={line.qty}
          onChange={(qty) => onChange({ ...line, qty: Number.isFinite(qty) ? qty : 0 })}
        />
      </div>

      <div className="value-cell unit-value">
        <span>Unit</span>
        <strong>{formatDivine(line.price * currency.factor)}</strong>
      </div>

      <div className="value-cell line-value">
        <span>Total</span>
        <strong>{formatDivine(lineTotal(line, currency.factor))}</strong>
      </div>

      <div className="remove-cell">
        <IconButton
          className="danger"
          disabled={!canRemove}
          icon="trash"
          label="Remove item from step"
          onClick={onRemove}
          type="button"
        />
      </div>
    </div>
  );
}

function StepCard({ step, index, prices, types, isCollapsed, onChange, onRemove, onToggleCollapse }) {
  const currency = useCurrency();
  const updateLine = (lineIndex, nextLine) => {
    const lines = step.lines.map((line, currentIndex) => currentIndex === lineIndex ? nextLine : line);
    onChange({ ...step, lines });
  };

  const removeLine = (lineIndex) => {
    if (step.lines.length === 1) return;
    onChange({ ...step, lines: step.lines.filter((_, currentIndex) => currentIndex !== lineIndex) });
  };

  const updateRepetitions = (delta) => {
    onChange({ ...step, repetitions: Math.max(1, step.repetitions + delta) });
  };

  const itemSummary = step.lines
    .map((line) => {
      const name = line.item || line.type || 'No item selected';
      return Number(line.qty) !== 1 ? `${line.qty}× ${name}` : name;
    })
    .join(' + ');

  return (
    <article className={`step-card${isCollapsed ? ' collapsed' : ''}`}>
      <header className="step-header">
        <div className="step-identity">
          <span className="step-number">{index + 1}</span>
          <div>
            <p>Step {index + 1}</p>
            <span>{step.lines.length > 1 ? `${step.lines.length} combined items` : 'Single action'}</span>
          </div>
        </div>

        {isCollapsed && (
          <div className="collapsed-summary">
            <strong title={itemSummary}>{itemSummary}</strong>
            {step.comment && <span title={step.comment}>{step.comment}</span>}
          </div>
        )}

        <div className="step-actions">
          {isCollapsed ? (
            <>
              <span className="collapsed-repeat" title={`${step.repetitions} runs`}>
                <Icon name="repeat" size={13} />
                {step.repetitions}×
              </span>
              <span className="collapsed-total">
                <strong>{formatDivine(stepTotal(step, currency.factor))}</strong>
                <small>{currency.label}</small>
              </span>
            </>
          ) : (
            <div className="repeat-control" aria-label="Number of step runs">
              <Icon name="repeat" size={15} />
              <span className="repeat-label">Runs</span>
              <IconButton
                disabled={step.repetitions === 1}
                icon="minus"
                label="Remove one repetition"
                onClick={() => updateRepetitions(-1)}
                type="button"
              />
              <strong>{step.repetitions}×</strong>
              <IconButton
                icon="plus"
                label="Repeat step once more"
                onClick={() => updateRepetitions(1)}
                type="button"
              />
            </div>
          )}
          <IconButton
            aria-expanded={!isCollapsed}
            className={`collapse-toggle${isCollapsed ? '' : ' expanded'}`}
            icon="chevron"
            label={isCollapsed ? `Expand step ${index + 1}` : `Collapse step ${index + 1}`}
            onClick={onToggleCollapse}
            type="button"
          />
          <IconButton
            className="danger remove-step"
            icon="trash"
            label={`Delete step ${index + 1}`}
            onClick={onRemove}
            type="button"
          />
        </div>
      </header>

      <div className="step-expandable" aria-hidden={isCollapsed}>
        <div className="step-expandable-inner">
          <div className="ingredients">
            {step.lines.map((line, lineIndex) => (
              <IngredientLine
                canRemove={step.lines.length > 1}
                key={line.id}
                line={line}
                onChange={(nextLine) => updateLine(lineIndex, nextLine)}
                onRemove={() => removeLine(lineIndex)}
                prices={prices}
                types={types}
              />
            ))}
          </div>

          <div className="step-footer">
            <button
              className="add-combination"
              onClick={() => onChange({ ...step, lines: [...step.lines, createLine()] })}
              type="button"
            >
              <Icon name="plus" size={15} />
              Combine item
            </button>

            <label className="comment-field">
              <Icon name="comment" size={15} />
              <input
                maxLength={160}
                onChange={(event) => onChange({ ...step, comment: event.target.value })}
                placeholder="Comment for this step (optional)"
                type="text"
                value={step.comment}
              />
            </label>

            <div className="step-subtotal">
              {step.repetitions > 1 && (
                <span>{formatDivine(stepUnitTotal(step, currency.factor))} × {step.repetitions}</span>
              )}
              <strong>{formatDivine(stepTotal(step, currency.factor))} <small>{currency.label}</small></strong>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function RecipeCard({ recipe, prices, types, isDirty, onChange, onSave }) {
  const currency = useCurrency();
  const otherCode = currency.code === 'chaos' ? 'divine' : 'chaos';
  const otherFactor = factorFor(otherCode, currency.rate);
  const [collapsedStepIds, setCollapsedStepIds] = useState(() => new Set());

  const updateStep = (stepIndex, nextStep) => {
    const steps = recipe.steps.map((step, currentIndex) => currentIndex === stepIndex ? nextStep : step);
    onChange({ ...recipe, steps });
  };

  const removeStep = (stepIndex) => {
    const removedStepId = recipe.steps[stepIndex]?.id;
    setCollapsedStepIds((current) => {
      const next = new Set(current);
      next.delete(removedStepId);
      return next;
    });
    onChange({ ...recipe, steps: recipe.steps.filter((_, currentIndex) => currentIndex !== stepIndex) });
  };

  const toggleStepCollapse = (stepId) => {
    setCollapsedStepIds((current) => {
      const next = new Set(current);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  };

  const addStep = () => {
    const previousStep = recipe.steps[recipe.steps.length - 1];
    if (previousStep) {
      setCollapsedStepIds((current) => new Set(current).add(previousStep.id));
    }
    onChange({ ...recipe, steps: [...recipe.steps, createStep()] });
  };

  return (
    <section className="recipe-card">
      <header className="recipe-header">
        <div className="recipe-title">
          <span className="recipe-index">Current craft</span>
          <input
            aria-label="Recipe name"
            maxLength={80}
            onChange={(event) => onChange({ ...recipe, name: event.target.value })}
            value={recipe.name}
          />
        </div>
        <div className="recipe-save-area">
          <span className={`save-state${isDirty ? ' dirty' : ''}`}>
            <i /> {isDirty ? 'Unsaved changes' : 'Saved'}
          </span>
          <button className="save-button" disabled={!isDirty} onClick={onSave} type="button">
            <Icon name="save" size={16} />
            Save
          </button>
        </div>
      </header>

      <div className="recipe-content">
        <div className="base-row">
          <div className="base-badge">Base</div>
          <label className="base-name">
            <span>Base item</span>
            <input
              onChange={(event) => onChange({
                ...recipe,
                base: { ...recipe.base, item: event.target.value },
              })}
              placeholder="e.g. Expert Feathered Sandals"
              type="text"
              value={recipe.base.item}
            />
          </label>
          <label className="base-price">
            <span>Base price</span>
            <div>
              <NumberInput
                label={`Base price in ${currency.label}`}
                min={0}
                step={currency.code === 'chaos' ? 1 : 0.01}
                value={roundTo2(recipe.base.price * currency.factor)}
                onChange={(price) => {
                  const valid = Number.isFinite(price) && price > 0;
                  // Stored in Divine; typed in the active currency.
                  const divine = !valid ? 0
                    : currency.code === 'divine' ? roundDivineUp(price) : price / currency.factor;
                  onChange({ ...recipe, base: { ...recipe.base, price: divine } });
                }}
              />
              <em>{currency.label}</em>
            </div>
          </label>
        </div>

        <div className="steps-list">
          {recipe.steps.map((step, stepIndex) => (
            <StepCard
              index={stepIndex}
              isCollapsed={collapsedStepIds.has(step.id)}
              key={step.id}
              onChange={(nextStep) => updateStep(stepIndex, nextStep)}
              onRemove={() => removeStep(stepIndex)}
              onToggleCollapse={() => toggleStepCollapse(step.id)}
              prices={prices}
              step={step}
              types={types}
            />
          ))}
        </div>

        <div className="recipe-bottom">
          <button
            className="add-step"
            onClick={addStep}
            type="button"
          >
            <span><Icon name="plus" size={18} /></span>
            Add step
          </button>

          <div className="recipe-total">
            <span>Estimated cost</span>
            <strong>{formatDivine(recipeTotal(recipe, currency.factor))}</strong>
            <em>{currency.label}</em>
            {currency.rate && (
              <small className="other-currency">
                ≈ {formatDivine(recipeTotal(recipe, otherFactor))} {CURRENCIES[otherCode].label}
              </small>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function EmptyState({ onCreate }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name="layers" size={30} /></div>
      <h2>Your workbench is empty</h2>
      <p>Create or load a craft to build the steps and calculate the total cost.</p>
      <button className="primary-button" onClick={onCreate} type="button">
        <Icon name="plus" />
        Create first craft
      </button>
    </div>
  );
}

function SavedCraftsSidebar({ crafts, activeCraftId, onLoad, onDelete }) {
  const currency = useCurrency();
  return (
    <aside className="craft-library">
      <div className="library-header">
        <div>
          <span>Library</span>
          <h2>Saved crafts</h2>
        </div>
        <span className="library-count">{crafts.length}</span>
      </div>

      <div className="saved-craft-list">
        {crafts.length === 0 ? (
          <div className="library-empty">
            <Icon name="folder" size={22} />
            <p>No crafts saved yet.</p>
            <span>Use the Save button on the current craft.</span>
          </div>
        ) : crafts.map((craft) => (
          <article className={`saved-craft-card${activeCraftId === craft.id ? ' active' : ''}`} key={craft.id}>
            <button className="saved-craft-main" onClick={() => onLoad(craft)} type="button">
              <strong>{craft.name}</strong>
              <span>
                <b>{formatDivine(recipeTotal(craft, currency.factor))} {currency.label}</b>
                <em>{craft.steps.length} {craft.steps.length === 1 ? 'step' : 'steps'}</em>
              </span>
            </button>
            <IconButton
              className="danger saved-craft-delete"
              icon="trash"
              label={`Delete craft ${craft.name}`}
              onClick={() => onDelete(craft.id)}
              type="button"
            />
          </article>
        ))}
      </div>
    </aside>
  );
}

function UnsavedChangesModal({ craftName, onSave, onDiscard, onCancel }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onCancel}>
      <section
        aria-labelledby="unsaved-title"
        aria-modal="true"
        className="unsaved-modal"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="modal-icon"><Icon name="save" size={22} /></div>
        <span className="eyebrow">Unsaved changes</span>
        <h2 id="unsaved-title">Save before continuing?</h2>
        <p>The craft <strong>{craftName}</strong> has been changed. Do you want to save it before opening another one?</p>
        <div className="modal-actions">
          <button className="modal-cancel" onClick={onCancel} type="button">Cancel</button>
          <button className="modal-discard" onClick={onDiscard} type="button">Discard</button>
          <button className="primary-button" onClick={onSave} type="button">
            <Icon name="save" size={16} />
            Save and open
          </button>
        </div>
      </section>
    </div>
  );
}

function ExportModal({ craftName, code, onClose }) {
  const [copied, setCopied] = useState(false);

  const copyCode = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const helper = document.createElement('textarea');
        helper.value = code;
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        aria-labelledby="export-title"
        aria-modal="true"
        className="unsaved-modal share-modal"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="modal-icon"><Icon name="download" size={22} /></div>
        <span className="eyebrow">Share craft</span>
        <h2 id="export-title">Export “{craftName}”</h2>
        <p>Copy the code below and share it. Whoever pastes it into Import will get this exact craft.</p>
        <textarea className="share-code" readOnly value={code} onFocus={(event) => event.target.select()} />
        <div className="modal-actions">
          <button className="modal-cancel" onClick={onClose} type="button">Close</button>
          <button className="primary-button" onClick={copyCode} type="button">
            <Icon name={copied ? 'check' : 'download'} size={16} />
            {copied ? 'Copied!' : 'Copy code'}
          </button>
        </div>
      </section>
    </div>
  );
}

function ImportModal({ onImport, onClose }) {
  const [code, setCode] = useState('');

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        aria-labelledby="import-title"
        aria-modal="true"
        className="unsaved-modal share-modal"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="modal-icon"><Icon name="upload" size={22} /></div>
        <span className="eyebrow">Import craft</span>
        <h2 id="import-title">Paste a craft code</h2>
        <p>Paste a shared craft code below. It will be opened as the current craft.</p>
        <textarea
          autoFocus
          className="share-code"
          onChange={(event) => setCode(event.target.value)}
          placeholder="Paste the craft code here…"
          value={code}
        />
        <div className="modal-actions">
          <button className="modal-cancel" onClick={onClose} type="button">Cancel</button>
          <button className="primary-button" disabled={!code.trim()} onClick={() => onImport(code)} type="button">
            <Icon name="upload" size={16} />
            Import craft
          </button>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const [savedCrafts, setSavedCrafts] = useState(loadSavedCrafts);
  const [activeCraft, setActiveCraft] = useState(null);
  const [pendingCraft, setPendingCraft] = useState(null);
  const [priceData, setPriceData] = useState([]);
  const [priceStatus, setPriceStatus] = useState({
    state: 'loading',
    message: 'Loading prices',
    updatedAt: null,
  });
  const [recipeName, setRecipeName] = useState('');
  const [notice, setNotice] = useState(null);
  const [exportCode, setExportCode] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [route, setRoute] = useState(routeFromHash);
  const { tab } = route;
  const [publishOpen, setPublishOpen] = useState(false);
  const [currencyCode, setCurrencyCode] = useState(() => (
    localStorage.getItem(CURRENCY_KEY) === 'chaos' ? 'chaos' : 'divine'
  ));

  const changeCurrency = (code) => {
    setCurrencyCode(code);
    localStorage.setItem(CURRENCY_KEY, code);
  };

  useEffect(() => {
    const onHashChange = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    let active = true;
    let retryTimer = null;

    const fetchJson = async (url, headers) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const response = await fetch(url, { signal: controller.signal, headers });
        if (!response.ok) throw new Error(`status ${response.status}`);
        return await response.json();
      } finally {
        clearTimeout(timeout);
      }
    };

    // Bundled prices.json — shown if Supabase can't be reached.
    const loadFallback = async () => {
      try {
        const data = await fetchJson(`/prices.json?v=${Date.now()}`, {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        });
        if (!active || !Array.isArray(data)) return;
        setPriceData((current) => (current.length ? current : data));
      } catch {
        // Ignore: the status pill shows the offline notice.
      }
    };

    // Reads items (and the last-updated time) straight from Supabase REST.
    const fetchFromSupabase = async () => {
      if (!ITEMS_ENDPOINT) throw new Error('Supabase not configured');
      const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
      const [items, sync] = await Promise.all([
        fetchJson(ITEMS_ENDPOINT, headers),
        fetchJson(SYNC_ENDPOINT, headers).catch(() => null),
      ]);
      if (!Array.isArray(items) || items.length === 0) throw new Error('empty');
      return { items, lastUpdatedAt: sync?.[0]?.LastUpdatedAt ?? null };
    };

    const attempt = async (tries = 0) => {
      try {
        const { items, lastUpdatedAt } = await fetchFromSupabase();
        if (!active) return;
        setPriceData(items);
        setPriceStatus({
          state: 'success',
          message: `${items.length.toLocaleString('en-US')} items updated`,
          updatedAt: formatUpdatedAt(lastUpdatedAt ?? new Date().toISOString()),
        });
      } catch {
        if (!active) return;
        await loadFallback();
        if (!active) return;
        if (tries + 1 < MAX_ATTEMPTS) {
          retryTimer = setTimeout(() => attempt(tries + 1), RETRY_MS);
          return;
        }
        setPriceStatus({
          state: 'offline',
          message: 'Live prices unavailable',
          updatedAt: formatUpdatedAt(PRICES_FILE_UPDATED_AT),
        });
      }
    };

    attempt();

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 3, crafts: savedCrafts }));
  }, [savedCrafts]);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timeout);
  }, [notice]);

  const pricesByType = useMemo(() => {
    const result = new Map();
    priceData.forEach((item) => {
      const items = result.get(item.Source) ?? [];
      items.push(item);
      result.set(item.Source, items);
    });
    result.forEach((items) => items.sort((a, b) => a.Name.localeCompare(b.Name)));
    return result;
  }, [priceData]);

  const latestPrices = useMemo(() => new Map(
    priceData.map((item) => [priceLookupKey(item.Source, item.Name), item.Price]),
  ), [priceData]);

  useEffect(() => {
    if (latestPrices.size === 0) return;

    setSavedCrafts((current) => {
      let changed = false;
      const refreshed = current.map((craft) => {
        const nextCraft = refreshRecipePrices(craft, latestPrices);
        if (nextCraft !== craft) changed = true;
        return nextCraft;
      });
      return changed ? refreshed : current;
    });

    setActiveCraft((current) => (
      current ? refreshRecipePrices(current, latestPrices) : current
    ));
  }, [latestPrices]);

  const types = useMemo(() => [...pricesByType.keys()].sort(), [pricesByType]);
  // Chaos per Divine, from the Chaos Orb price (which poe.ninja gives in Divine).
  const chaosRate = useMemo(() => {
    const chaos = priceData.find((item) => item.Source === 'Currency' && item.Name === 'Chaos Orb');
    const price = Number(chaos?.Price);
    return price > 0 ? 1 / price : null;
  }, [priceData]);
  const activeCode = chaosRate ? currencyCode : 'divine';
  const currency = useMemo(() => ({
    ...CURRENCIES[activeCode],
    factor: factorFor(activeCode, chaosRate),
    rate: chaosRate,
  }), [activeCode, chaosRate]);
  const otherCode = activeCode === 'chaos' ? 'divine' : 'chaos';
  const currentTotal = activeCraft ? recipeTotal(activeCraft, currency.factor) : 0;
  const otherTotal = activeCraft ? recipeTotal(activeCraft, factorFor(otherCode, chaosRate)) : 0;
  const savedVersion = activeCraft
    ? savedCrafts.find((craft) => craft.id === activeCraft.id)
    : null;
  const isDirty = Boolean(
    activeCraft && (!savedVersion || JSON.stringify(activeCraft) !== JSON.stringify(savedVersion)),
  );

  // Abrir um craft (salvo, importado ou da biblioteca) já usa os preços atuais.
  const openCraft = (craft) => setActiveCraft(
    latestPrices.size ? refreshRecipePrices(cloneCraft(craft), latestPrices) : cloneCraft(craft),
  );

  const requestOpenCraft = (craft) => {
    if (activeCraft?.id === craft.id) return;
    if (isDirty) setPendingCraft(craft);
    else openCraft(craft);
  };

  const addRecipe = () => {
    const name = recipeName.trim();
    if (!name) return;
    const nextCraft = createRecipe(name);
    setRecipeName('');
    if (isDirty) setPendingCraft(nextCraft);
    else openCraft(nextCraft);
  };

  const createPlaceholderRecipe = () => {
    const nextCraft = createRecipe('New recipe');
    if (isDirty) setPendingCraft(nextCraft);
    else openCraft(nextCraft);
  };

  const saveActiveCraft = () => {
    if (!activeCraft) return;
    const snapshot = cloneCraft({
      ...activeCraft,
      name: activeCraft.name.trim() || 'Untitled craft',
    });
    setActiveCraft(snapshot);
    setSavedCrafts((current) => {
      const exists = current.some((craft) => craft.id === snapshot.id);
      return exists
        ? current.map((craft) => craft.id === snapshot.id ? snapshot : craft)
        : [snapshot, ...current];
    });
    setNotice({ state: 'success', message: 'Craft saved to library' });
  };

  const saveAndContinue = () => {
    if (!pendingCraft) return;
    saveActiveCraft();
    openCraft(pendingCraft);
    setPendingCraft(null);
  };

  const discardAndContinue = () => {
    if (!pendingCraft) return;
    openCraft(pendingCraft);
    setPendingCraft(null);
  };

  const deleteSavedCraft = (craftId) => {
    setSavedCrafts((current) => current.filter((craft) => craft.id !== craftId));
    setNotice({ state: 'success', message: 'Craft removed from library' });
  };

  // Recipe da biblioteca pública -> vira o craft atual (ainda não salvo localmente).
  const openSharedRecipe = (record) => {
    let craft;
    try {
      [craft] = normalizeCrafts([{ ...record.craft, name: record.name }]);
    } catch {
      setNotice({ state: 'error', message: 'This recipe could not be opened' });
      return;
    }
    window.location.hash = '#craft';
    if (isDirty) {
      setPendingCraft(craft);
    } else {
      openCraft(craft);
      setNotice({ state: 'success', message: 'Recipe opened — save it to keep a copy' });
    }
  };

  // Export only the active craft as a shareable base64 code.
  const exportActiveCraft = () => {
    if (!activeCraft) return;
    setExportCode(encodeCraft(activeCraft));
  };

  // Import a single craft from a code; it becomes the active craft.
  // If the current craft has unsaved changes, ask before replacing it.
  const importFromCode = (code) => {
    if (!code.trim()) return;
    let imported;
    try {
      imported = decodeCraft(code);
    } catch {
      setNotice({ state: 'error', message: 'Invalid craft code' });
      return;
    }
    setImportOpen(false);
    if (isDirty) {
      setPendingCraft(imported);
    } else {
      openCraft(imported);
      setNotice({ state: 'success', message: 'Craft imported' });
    }
  };

  return (
    <CurrencyContext.Provider value={currency}>
      <div className="app-shell">
        <nav className="topbar">
          <a className="brand" href="#top" aria-label="Forge — home">
            <span className="brand-mark"><Icon name="hammer" size={22} /></span>
            <span><strong>FORGE</strong><small>PoE2 Craft Calculator</small></span>
          </a>

          <div className="tabs" role="tablist" aria-label="Sections">
            <a aria-selected={tab === 'craft'} className={tab === 'craft' ? 'active' : ''} href="#craft" role="tab">
              <Icon name="hammer" size={15} /> Craft
            </a>
            <a aria-selected={tab === 'invest'} className={tab === 'invest' ? 'active' : ''} href="#invest" role="tab">
              <Icon name="chart" size={15} /> League investment
            </a>
            <a aria-selected={tab === 'recipes'} className={tab === 'recipes' ? 'active' : ''} href="#recipes" role="tab">
              <Icon name="book" size={15} /> Recipes
            </a>
            <a aria-selected={tab === 'castles'} className={tab === 'castles' ? 'active' : ''} href="#castles" role="tab">
              <Icon name="castle" size={15} /> Atlas war
            </a>
          </div>

          <div className={`price-status ${priceStatus.state}`}>
            <span className="status-dot" />
            <span>
              <strong>{priceStatus.message}</strong>
              {priceStatus.updatedAt && <small>Updated at {priceStatus.updatedAt}</small>}
            </span>
          </div>
        </nav>

        {tab === 'invest' && (
          <main id="top">
            <Suspense fallback={<p className="inv-loading">Loading league data…</p>}>
              <InvestView />
            </Suspense>
          </main>
        )}
        {tab === 'recipes' && (
          <main id="top">
            <Suspense fallback={<p className="inv-loading">Loading recipes…</p>}>
              <RecipesView
                onCloseDetail={() => { window.location.hash = '#recipes'; }}
                onOpenInWorkbench={openSharedRecipe}
                priceData={priceData}
                slug={route.slug}
              />
            </Suspense>
          </main>
        )}
        {tab === 'castles' && (
          <main id="top">
            <Suspense fallback={<p className="inv-loading">Loading castles…</p>}>
              <CastlesView />
            </Suspense>
          </main>
        )}
        {tab === 'craft' && (
        <main id="top">
          {priceStatus.state === 'offline' && (
            <div className="update-banner" role="status">
              <span className="update-spinner" aria-hidden="true" />
              <p>
                <strong>Couldn't reach live prices.</strong>
                <span>Showing the latest saved snapshot — reload to try the live data again.</span>
              </p>
            </div>
          )}

          <section className="hero">
            <div>
              <span className="eyebrow">Craft workbench</span>
              <h1>Plan the craft.<br /> <em>Know the cost.</em></h1>
            </div>

            <div className="summary-card">
              <span>Current craft total</span>
              <div><strong>{formatDivine(currentTotal)}</strong><em>{currency.label}</em></div>
              {chaosRate && (
                <p className="summary-other">
                  ≈ {formatDivine(otherTotal)} {CURRENCIES[otherCode].label}
                </p>
              )}
              <CurrencyToggle onChange={changeCurrency} rate={chaosRate} value={activeCode} />
              <small>{activeCraft ? `${activeCraft.steps.length} ${activeCraft.steps.length === 1 ? 'step' : 'steps'}` : 'No craft open'}</small>
            </div>
          </section>

          <section className="toolbar-panel">
            <div className="new-recipe-field">
              <label htmlFor="recipe-name">New craft</label>
              <div>
                <input
                  id="recipe-name"
                  maxLength={80}
                  onChange={(event) => setRecipeName(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') addRecipe(); }}
                  placeholder="e.g. Spirit Boots"
                  type="text"
                  value={recipeName}
                />
                <button className="primary-button" disabled={!recipeName.trim()} onClick={addRecipe} type="button">
                  <Icon name="plus" />
                  Create craft
                </button>
              </div>
            </div>

            <div className="file-actions">
              <button disabled={!activeCraft} onClick={() => setPublishOpen(true)} type="button">
                <Icon name="globe" />
                Publish
              </button>
              <button disabled={!activeCraft} onClick={exportActiveCraft} type="button">
                <Icon name="download" />
                Export
              </button>
              <button onClick={() => setImportOpen(true)} type="button">
                <Icon name="upload" />
                Import
              </button>
            </div>
          </section>

          <div className="workspace-layout">
            <SavedCraftsSidebar
              activeCraftId={activeCraft?.id}
              crafts={savedCrafts}
              onDelete={deleteSavedCraft}
              onLoad={requestOpenCraft}
            />

            <div className="recipe-list">
              {activeCraft ? (
              <RecipeCard
                isDirty={isDirty}
                key={activeCraft.id}
                onChange={setActiveCraft}
                onSave={saveActiveCraft}
                prices={pricesByType}
                recipe={activeCraft}
                types={types}
              />
              ) : (
                <EmptyState onCreate={createPlaceholderRecipe} />
              )}
            </div>
          </div>

          <footer>
            <span><Icon name="hammer" size={15} /> Forge</span>
            <p>Values are estimates based on the current price data.</p>
          </footer>
        </main>
        )}

        {notice && (
          <div className={`toast ${notice.state}`} role="status">
            <Icon name={notice.state === 'success' ? 'check' : 'alert'} />
            {notice.message}
          </div>
        )}

        {pendingCraft && activeCraft && (
          <UnsavedChangesModal
            craftName={activeCraft.name || 'Untitled craft'}
            onCancel={() => setPendingCraft(null)}
            onDiscard={discardAndContinue}
            onSave={saveAndContinue}
          />
        )}

        {exportCode && (
          <ExportModal
            code={exportCode}
            craftName={activeCraft?.name || 'Untitled craft'}
            onClose={() => setExportCode(null)}
          />
        )}

        {publishOpen && activeCraft && (
          <PublishModal
            craft={activeCraft}
            onClose={() => setPublishOpen(false)}
          />
        )}

        {importOpen && (
          <ImportModal
            onClose={() => setImportOpen(false)}
            onImport={importFromCode}
          />
        )}
      </div>
    </CurrencyContext.Provider>
  );
}
