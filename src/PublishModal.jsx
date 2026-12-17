import { useState } from 'react';
import { Icon } from './icons';
import {
  LIMITS, isRecipesConfigured, loadAuthor, publishRecipe, saveAuthor, shareUrl,
} from './recipesApi';

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const helper = document.createElement('textarea');
  helper.value = text;
  document.body.appendChild(helper);
  helper.select();
  document.execCommand('copy');
  document.body.removeChild(helper);
}

export function CopyLinkButton({ url, className = 'primary-button', label = 'Copy link' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button className={className} onClick={copy} type="button">
      <Icon name={copied ? 'check' : 'link'} size={16} />
      {copied ? 'Copied!' : label}
    </button>
  );
}

const hasItems = (craft) => craft.steps.some((step) => step.lines.some((line) => line.item));

// Publica o craft atual no banco público. Sem conta: quem publica só escolhe um
// nome de autor opcional (lembrado no navegador). Depois de publicado não dá para
// editar nem apagar pelo site.
export default function PublishModal({ craft, onClose, onPublished }) {
  const [name, setName] = useState(craft.name?.trim() || '');
  const [author, setAuthor] = useState(loadAuthor);
  const [description, setDescription] = useState('');
  const [state, setState] = useState({ status: 'idle', error: null, recipe: null });

  const trimmedName = name.trim();
  const problem = !isRecipesConfigured()
    ? 'The recipe library is not available right now.'
    : !hasItems(craft)
      ? 'Add at least one item to a step before publishing.'
      : null;
  const canSubmit = !problem && trimmedName.length >= 3 && state.status !== 'sending';

  const submit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setState({ status: 'sending', error: null, recipe: null });
    try {
      const recipe = await publishRecipe({ name: trimmedName, author, description, craft });
      saveAuthor(author);
      setState({ status: 'done', error: null, recipe });
      onPublished?.(recipe);
    } catch (error) {
      setState({ status: 'error', error: error.message, recipe: null });
    }
  };

  if (state.status === 'done' && state.recipe) {
    const url = shareUrl(state.recipe.slug);
    return (
      <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
        <section
          aria-labelledby="publish-title"
          aria-modal="true"
          className="unsaved-modal share-modal"
          onMouseDown={(event) => event.stopPropagation()}
          role="dialog"
        >
          <div className="modal-icon success"><Icon name="check" size={22} /></div>
          <span className="eyebrow">Published</span>
          <h2 id="publish-title">“{state.recipe.name}” is in the library</h2>
          <p>Anyone can find it by searching the recipe library, or open it straight from this link:</p>
          <input className="share-link" onFocus={(event) => event.target.select()} readOnly value={url} />
          <div className="modal-actions">
            <a className="modal-cancel as-link" href={`#recipe/${state.recipe.slug}`} onClick={onClose}>View in library</a>
            <CopyLinkButton url={url} />
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <form
        aria-labelledby="publish-title"
        aria-modal="true"
        className="unsaved-modal share-modal publish-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
        role="dialog"
      >
        <div className="modal-icon"><Icon name="globe" size={22} /></div>
        <span className="eyebrow">Publish recipe</span>
        <h2 id="publish-title">Share this craft with everyone</h2>
        <p>
          It goes to the public recipe library: anyone can search, open and copy it.
          No account needed, but <strong>published recipes can&apos;t be edited or deleted</strong>.
        </p>

        <label className="publish-field">
          <span>Recipe name</span>
          <input
            autoFocus
            maxLength={LIMITS.name}
            minLength={3}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Spirit Boots with Omens"
            required
            value={name}
          />
        </label>
        <label className="publish-field">
          <span>Your name <em>optional</em></span>
          <input
            maxLength={LIMITS.author}
            onChange={(event) => setAuthor(event.target.value)}
            placeholder="Shown as the author"
            value={author}
          />
        </label>
        <label className="publish-field">
          <span>Notes <em>optional · {LIMITS.description - description.length} left</em></span>
          <textarea
            maxLength={LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What it makes, when to stop, tips…"
            rows={3}
            value={description}
          />
        </label>

        {(problem || state.error) && (
          <p className="publish-error" role="alert">
            <Icon name="alert" size={14} /> {problem || state.error}
          </p>
        )}

        <div className="modal-actions">
          <button className="modal-cancel" onClick={onClose} type="button">Cancel</button>
          <button className="primary-button" disabled={!canSubmit} type="submit">
            <Icon name="globe" size={16} />
            {state.status === 'sending' ? 'Publishing…' : 'Publish'}
          </button>
        </div>
      </form>
    </div>
  );
}
