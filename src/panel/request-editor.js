// Request editor: method + URL + Send, missing-variable warning, Docs / Params / Headers / Body / Script.

import { el, icon, debounce, METHODS, toast, showMenu } from './ui.js';
import { BODY_MODES, bodyBadge, bodylessWarning, blankRowLabels } from '../lib/body-view.js';
import { reformatted } from '../lib/json-format.js';
import { createCodeEditor, requestCompletions } from './code-editor.js';
import { createRichText, hasText } from './rich-text.js';
import { varCompletions, varMarks, refreshVarMarks, withVarMarks } from './var-suggest.js';

const BODY_HINTS = {
  urlencoded: 'Sent as key=value&key2=value2.',
  formdata: "Text fields only. File upload isn't supported yet.",
};
const TEXT_PLACEHOLDER = 'Enter the request body';
const JSON_PLACEHOLDER = '{\n  "name": "value"\n}';
const DOCS_PLACEHOLDER = 'Describe this API: what it does, when to call it, what to send…';
const SCRIPT_PLACEHOLDER = "// Runs after the response arrives\nconst data = fw.response.json();\nfw.env.set('token', data.token);";
const SCRIPT_HINT = 'Runs after each Send. Use fw.response.json(), fw.env.get/set(), console.log(). Scripts using pm.* also work.';

// Query string <-> rows, keeping the user's encoding as typed.
export function splitUrl(url) {
  const hashAt = url.indexOf('#');
  const noHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const qAt = noHash.indexOf('?');
  if (qAt === -1) return { base: noHash, rows: [] };
  const rows = noHash.slice(qAt + 1).split('&').filter(Boolean).map(pair => {
    const at = pair.indexOf('=');
    return at === -1 ? { key: pair, value: '' } : { key: pair.slice(0, at), value: pair.slice(at + 1) };
  });
  return { base: noHash.slice(0, qAt), rows };
}

export function joinUrl(base, rows) {
  const query = rows.filter(r => r.key || r.value).map(r => (r.value === '' ? r.key : `${r.key}=${r.value}`)).join('&');
  return query ? `${base}?${query}` : base;
}

// opts: { onChange(patch), onSend(), onCancel(), onAddVar(name), missingFor(draft): string[], vars(): {name: value}, onPendingChange() }
export function createRequestEditor(container, request, opts) {
  const draft = structuredClone({ method: request.method, url: request.url, headers: request.headers, body: request.body, script: request.script ?? '', docs: request.docs ?? null });
  const save = debounce(() => { opts.onChange(structuredClone(draft)); opts.onPendingChange?.(); }, 300);
  const touch = () => { save(); updateMissing(); opts.onPendingChange?.(); };
  let tab = hasText(draft.docs) ? 'docs' : 'params';
  let busy = false;
  // The tab's editor (CodeMirror or Tiptap), destroyed when the tab is redrawn.
  let tabEditor = null;
  container.disposeEditor?.();
  container.disposeEditor = () => { tabEditor?.destroy(); tabEditor = null; };

  const methodSel = el('button', { type: 'button', class: 'method-btn', 'aria-haspopup': 'menu' });
  const drawMethod = () => {
    methodSel.className = `method-btn m ${draft.method}`;
    methodSel.setAttribute('aria-label', `Method: ${draft.method}`);
    methodSel.replaceChildren(draft.method, icon('chevron'));
  };
  drawMethod();
  const urlInput = el('input', { type: 'text', value: draft.url, placeholder: 'https://api.example.com/path or {{base}}/path', 'aria-label': 'URL', spellcheck: 'false' });
  const urlField = withVarMarks(urlInput, opts.vars);
  const sendBtn = el('button', { class: 'send', type: 'button', title: 'Send (⌘↵)' }, 'Send');
  const missingEl = el('div', { class: 'var-warning', role: 'status', hidden: true });
  const tabsEl = el('div', { class: 'subtabs', role: 'tablist' });
  const tabBody = el('div', { class: 'tab-body' });
  const bodyWarning = el('div', { class: 'var-warning body-warning', role: 'status' });

  const updateBodyWarning = () => {
    const text = bodylessWarning(draft.method, draft.body.mode);
    bodyWarning.textContent = '';
    bodyWarning.hidden = !text;
    if (text) bodyWarning.append(icon('warn'), text);
  };

  const updateMissing = () => {
    const missing = opts.missingFor(draft);
    missingEl.textContent = '';
    missingEl.hidden = !missing.length;
    if (!missing.length) return;
    missingEl.append(icon('warn'), el('span', {}, ...missing.flatMap((m, i) => [i ? ', ' : '', el('b', {}, m)]), ' undefined'),
      el('button', { type: 'button', class: 'ibtn', 'aria-label': `Add variable ${missing[0]}`, title: 'Add variable', onclick: () => opts.onAddVar(missing[0]) }, icon('plus')));
  };

  const pickMethod = method => {
    methodSel.focus();
    if (method === draft.method) return;
    draft.method = method;
    drawMethod();
    updateBodyWarning();
    touch();
  };
  methodSel.addEventListener('click', () => {
    const box = methodSel.getBoundingClientRect();
    showMenu(box.left, box.bottom + 4, METHODS.map(m => ({ label: m, className: `m ${m}${m === draft.method ? ' on' : ''}`, action: () => pickMethod(m) })));
    document.querySelector('#menu .on')?.focus();
  });
  urlInput.addEventListener('input', () => {
    draft.url = urlInput.value;
    if (tab === 'params') { renderTab(); drawTabs(); }
    touch();
  });
  const fire = () => {
    if (busy) { opts.onCancel(); return; }
    save.flush();
    opts.onSend();
  };
  sendBtn.addEventListener('click', fire);
  container.onkeydown = e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); fire(); }
  };

  // rows: [{key, value, enabled?}]. Always ends with a blank row to type into.
  function kvTable(rows, { onEdit, withEnabled, kind = 'field' }) {
    const blank = blankRowLabels(kind);
    const table = el('table', { class: 'kv' });
    const draw = focusIndex => {
      table.textContent = '';
      table.append(el('thead', {}, el('tr', {},
        el('th', {}, withEnabled ? el('span', { class: 'sr-only' }, 'On') : null), el('th', {}, 'Key'), el('th', {}, 'Value'), el('th', {}))));
      const body = el('tbody');
      const all = [...rows, null];
      all.forEach((row, i) => {
        const isBlank = row === null;
        const commit = (field, value) => {
          if (isBlank) {
            rows.push(withEnabled ? { key: '', value: '', enabled: true } : { key: '', value: '' });
            rows[rows.length - 1][field] = value;
            onEdit();
            draw({ row: i, field });
            return;
          }
          row[field] = value;
          onEdit();
        };
        const name = field => (isBlank ? blank[field] : field === 'key' ? 'Key' : 'Value');
        const input = field => el('input', {
          type: 'text', value: row?.[field] ?? '', placeholder: name(field), 'aria-label': name(field), spellcheck: 'false',
          dataset: { row: String(i), field },
          oninput: e => commit(field, e.target.value),
        });
        body.append(el('tr', { class: isBlank ? 'blank' : null },
          el('td', { class: 'cb' }, isBlank ? icon('plus') : withEnabled ? el('input', {
            type: 'checkbox', class: 'cbx', checked: row.enabled !== false, 'aria-label': 'Enabled',
            onchange: e => { row.enabled = e.target.checked; onEdit(); },
          }) : null),
          el('td', {}, withVarMarks(input('key'), opts.vars)),
          el('td', {}, withVarMarks(input('value'), opts.vars)),
          el('td', { class: 'act' }, isBlank ? null : el('button', {
            type: 'button', class: 'ibtn row-x', 'aria-label': 'Remove row', title: 'Remove',
            onclick: () => { rows.splice(i, 1); onEdit(); draw(); },
          }, icon('x')))));
      });
      table.append(body);
      if (focusIndex) {
        const target = table.querySelector(`input[data-row="${focusIndex.row}"][data-field="${focusIndex.field}"]`);
        target?.focus();
        target?.setSelectionRange(target.value.length, target.value.length);
      }
    };
    draw();
    return table;
  }

  function renderTab() {
    container.disposeEditor();
    tabBody.textContent = '';
    if (tab === 'docs') {
      renderDocs();
    } else if (tab === 'params') {
      const { base, rows } = splitUrl(draft.url);
      tabBody.append(kvTable(rows, {
        onEdit: () => {
          draft.url = joinUrl(base, rows);
          urlInput.value = draft.url;
          urlField.paint();
          drawTabs();
          touch();
        },
      }));
    } else if (tab === 'headers') {
      tabBody.append(kvTable(draft.headers, { withEnabled: true, kind: 'header', onEdit: () => { drawTabs(); touch(); } }));
    } else if (tab === 'script') {
      renderScript();
    } else {
      renderBody();
    }
  }

  function renderDocs() {
    const hadDocs = () => hasText(draft.docs);
    tabEditor = createRichText({
      doc: draft.docs,
      placeholder: DOCS_PLACEHOLDER,
      onChange: doc => {
        const before = hadDocs();
        draft.docs = doc;
        if (before !== hadDocs()) drawTabs();
        touch();
      },
    });
    tabBody.append(tabEditor.dom);
  }

  // A CodeMirror editor in the tab, with a Format button over its corner.
  function codeBox(editor, formatTitle) {
    tabEditor = editor;
    const formatBtn = el('button', { type: 'button', class: 'mini-btn dt-format', title: formatTitle,
      onclick: () => editor.format().then(ok => { if (ok) editor.focus(); }) }, icon('pretty'), 'Format');
    return el('div', { class: 'dt-editor req-code' }, formatBtn, editor.dom);
  }

  const formatError = message => toast(`Can't format: ${message}`, 4000);
  // ⌘↵ sends (the container's handler); the editor must not also add a line.
  const sendKey = [{ key: 'Mod-Enter', run: () => true }];

  function renderScript() {
    const hadScript = () => Boolean(draft.script.trim());
    const editor = createCodeEditor({
      doc: draft.script,
      placeholder: SCRIPT_PLACEHOLDER,
      completions: requestCompletions(),
      onChange: text => {
        const before = hadScript();
        draft.script = text;
        if (before !== hadScript()) drawTabs();
        touch();
      },
      onFormatError: formatError,
      keys: sendKey,
    });
    tabBody.append(codeBox(editor, 'Format code (Shift+Alt+F)'), el('div', { class: 'hint body-note' }, SCRIPT_HINT));
  }

  function renderBody() {
    const { mode } = draft.body;
    tabBody.append(el('div', { class: 'body-modes', role: 'radiogroup', 'aria-label': 'Body type' },
      BODY_MODES.map(([value, label]) => el('label', {},
        el('input', {
          type: 'radio', name: 'bodymode', value, checked: mode === value,
          onchange: () => {
            draft.body.mode = value;
            touch();
            drawTabs();
            renderTab();
            // The redraw replaced the radio; keep the keyboard on it.
            tabBody.querySelector(`input[name="bodymode"][value="${value}"]`)?.focus();
          },
        }),
        el('span', {}, label)))), bodyWarning);
    updateBodyWarning();

    if (mode === 'none') {
      tabBody.append(el('div', { class: 'hint body-empty' }, 'This request has no body. Pick a type above to add one.'));
    } else if (mode === 'json') {
      // A JSON body is shown formatted, like a response (numbers and {{variables}} kept as written).
      const tidy = reformatted(draft.body.raw);
      if (tidy !== null) { draft.body.raw = tidy; touch(); }
      const editor = createCodeEditor({
        doc: draft.body.raw,
        language: 'json',
        label: 'Body',
        dataKey: 'body',
        placeholder: JSON_PLACEHOLDER,
        formatOnPaste: true,
        completions: varCompletions(() => Object.keys(opts.vars())),
        marks: varMarks(opts.vars),
        onChange: text => { draft.body.raw = text; touch(); },
        onFormatError: formatError,
        keys: sendKey,
      });
      tabBody.append(codeBox(editor, 'Format JSON (Shift+Alt+F)'));
    } else if (mode === 'text') {
      const area = el('textarea', { class: 'code-area', spellcheck: 'false', 'aria-label': 'Body', placeholder: TEXT_PLACEHOLDER });
      area.value = draft.body.raw;
      area.addEventListener('input', () => { draft.body.raw = area.value; touch(); });
      tabBody.append(withVarMarks(area, opts.vars));
    } else {
      tabBody.append(kvTable(draft.body.fields, { withEnabled: true, onEdit: () => touch() }),
        el('div', { class: 'hint body-note' }, BODY_HINTS[mode]));
    }
  }

  function drawTabs() {
    tabsEl.textContent = '';
    const params = splitUrl(draft.url).rows.length;
    const headers = draft.headers.filter(h => h.enabled !== false && h.key).length;
    const badge = bodyBadge(draft.body.mode);
    for (const [id, label, count] of [['docs', 'Docs', 0], ['params', 'Params', params], ['headers', 'Headers', headers], ['body', 'Body', 0], ['script', 'Script', 0]]) {
      tabsEl.append(el('button', {
        type: 'button', role: 'tab', class: 'subtab', 'aria-selected': String(tab === id), dataset: { tab: id },
        onclick: () => { tab = id; drawTabs(); renderTab(); },
      }, label, count ? el('span', { class: 'count' }, String(count)) : null,
      id === 'body' && badge ? el('span', { class: 'count' }, badge) : null,
      id === 'script' && draft.script.trim() ? el('span', { class: 'count', title: 'Has a script', 'aria-label': 'has a script' }, '•') : null,
      id === 'docs' && hasText(draft.docs) ? el('span', { class: 'count', title: 'Has docs', 'aria-label': 'has docs' }, '•') : null));
    }
  }

  container.textContent = '';
  container.append(
    el('div', { class: 'urlbar' }, el('div', { class: 'urlgroup' }, methodSel, urlField), sendBtn),
    missingEl,
    tabsEl,
    tabBody,
  );
  updateMissing();
  drawTabs();
  renderTab();

  return {
    flush: () => { if (save.isPending()) save.flush(); },
    isPending: () => save.isPending(),
    getDraft: () => draft,
    setSending(on) {
      busy = on;
      sendBtn.className = on ? 'send busy' : 'send';
      sendBtn.textContent = '';
      if (on) sendBtn.append(el('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Cancel');
      else sendBtn.append('Send');
      sendBtn.title = on ? 'Cancel' : 'Send (⌘↵)';
    },
    // The environment changed: recheck which variables exist.
    refreshMissing() {
      updateMissing();
      container.querySelectorAll('.var-field').forEach(f => f.paint());
      if (tab === 'body' && draft.body.mode === 'json') tabEditor?.view.dispatch({ effects: refreshVarMarks.of(null) });
    },
  };
}
