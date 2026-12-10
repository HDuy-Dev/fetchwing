// Draws JSON rows (json-diff-rows.js) into the page a little at a time, so a huge diff or
// tree never blocks: each frame adds rows for about BUDGET_MS, in <div class="dchunk">s the
// browser skips while they are off screen (content-visibility, compare.css). Folding, unfolding
// and jumping work on the rows already drawn instead of starting over.
// Used by the diff (compare-diff.js) and the single viewer (compare-view.js).

import { ROW_PX, lowerBound } from '../lib/diff-view.js';

const BUDGET_MS = 8; // per frame
const CHUNK_ROWS = 200;
// A block opening with more rows than this inside draws on from itself, a chunk per frame.
const INLINE_MAX = 400;

// table: what holds the chunks; scroller: what scrolls it (may be the same element).
// getRows() → the rows; visible(from, to) → indexes of the rows shown in rows[from..to),
// ascending; htmlOf(i) → one row's HTML.
export function rowTable(table, scroller, { getRows, visible, htmlOf }) {
  let vis = []; // visible row indexes, in order
  let drawn = 0; // vis[0..drawn) are in the page, in order
  let frame = 0;
  let waiter = null; // { row, run(node) } waiting for its row to be drawn
  let restore = null; // { top, need }: scrollTop to put back once the rows reach it
  let stopped = false;

  const rowEl = i => table.querySelector(`[data-row="${i}"]`);
  const posOf = i => lowerBound(vis, i);
  const isDrawn = i => {
    const p = posOf(i);
    return p < drawn && vis[p] === i;
  };

  // Adds up to CHUNK_ROWS more rows as one chunk. Small chunks keep the layout of the ones on
  // screen cheap; the rest are skipped while off screen.
  function appendChunk() {
    const first = drawn;
    const last = Math.min(vis.length, first + CHUNK_ROWS);
    let html = '';
    while (drawn < last) html += htmlOf(vis[drawn++]);
    const chunk = document.createElement('div');
    chunk.className = 'dchunk';
    chunk.setAttribute('role', 'rowgroup');
    chunk.style.containIntrinsicSize = `auto ${(last - first) * ROW_PX}px`;
    chunk.innerHTML = html;
    table.append(chunk);
  }

  function settle() {
    // Rows are at least ROW_PX high, so this many always reach the old scroll position.
    if (restore && (drawn >= vis.length || drawn * ROW_PX >= restore.need)) {
      scroller.scrollTop = restore.top;
      restore = null;
    }
    if (waiter) {
      const { row, run } = waiter;
      const p = posOf(row);
      if (vis[p] !== row) waiter = null; // not shown at all
      else if (p < drawn) {
        waiter = null;
        restore = null; // going to a row wins over the old scroll position
        const node = rowEl(row);
        if (node) run(node);
      }
    }
  }

  function step() {
    frame = 0;
    if (stopped) return;
    // At least one chunk, then more while the frame's budget lasts.
    const t0 = performance.now();
    if (drawn < vis.length) do appendChunk(); while (drawn < vis.length && performance.now() - t0 < BUDGET_MS);
    settle();
    if (drawn < vis.length && !frame) frame = requestAnimationFrame(step);
  }

  // Draws the next chunk now (so the first rows are there straight away), the rest per frame.
  function kick() {
    if (frame) cancelAnimationFrame(frame);
    step();
  }

  // Takes out the drawn rows from position p on.
  function truncate(p) {
    if (p >= drawn) return;
    if (p === 0) {
      table.replaceChildren();
    } else {
      const node = rowEl(vis[p]);
      const chunk = node.parentElement;
      while (chunk.nextElementSibling) chunk.nextElementSibling.remove();
      for (let next = node; next;) {
        const after = next.nextElementSibling;
        next.remove();
        next = after;
      }
      if (!chunk.firstElementChild) chunk.remove();
    }
    drawn = p;
  }

  // Takes out the k drawn rows right after `node`.
  function removeAfter(node, k) {
    for (let next = node.nextElementSibling; k > 0 && next; k--) {
      const after = next.nextElementSibling;
      next.remove();
      next = after;
    }
    for (let chunk = node.parentElement.nextElementSibling; k > 0 && chunk;) {
      const after = chunk.nextElementSibling;
      const n = chunk.childElementCount;
      if (n <= k) {
        chunk.remove();
        k -= n;
      } else {
        for (; k > 0; k--) chunk.firstElementChild.remove();
      }
      chunk = after;
    }
  }

  // Draws the visible rows again, keeping the drawn ones before row `fromRow` that have not
  // changed. `restoreTop` puts the scroll position back once enough rows are in; `then`
  // ({ row, run(node) }) runs once that row is drawn.
  function redraw(fromRow = 0, { restoreTop = null, then = null } = {}) {
    const next = visible(0, getRows().length);
    const limit = Math.min(drawn, next.length);
    let p = 0;
    while (p < limit && vis[p] === next[p] && next[p] < fromRow) p++;
    truncate(p);
    vis = next;
    if (then) waiter = then;
    if (restoreTop !== null && p === 0) restore = { top: restoreTop, need: restoreTop + (scroller.clientHeight || 1200) };
    kick();
  }

  // Draws a block's rows after its fold state changed (the caller changed what visible() says).
  // Keeps focus on the block's row or its fold button.
  function toggle(index) {
    const p = posOf(index);
    if (!(p < drawn && vis[p] === index)) { redraw(index); return; }
    const node = rowEl(index);
    const active = document.activeElement;
    const focus = node.contains(active) ? (active === node ? 'row' : 'fold') : null;
    const refocus = fresh => {
      if (focus === 'row') fresh?.focus({ preventScroll: true });
      else if (focus === 'fold') fresh?.querySelector('.fold')?.focus({ preventScroll: true });
    };
    const { end } = getRows()[index];
    const q = posOf(end + 1); // first position after the block
    // What shows inside it now: nothing when it just closed.
    const inside = visible(index, end + 1).slice(1);
    if (inside.length > INLINE_MAX) {
      redraw(index); // the block's row is drawn again straight away
      refocus(rowEl(index));
      return;
    }
    removeAfter(node, Math.min(q, drawn) - p - 1);
    const html = htmlOf(index) + (q <= drawn ? inside.map(htmlOf).join('') : '');
    node.insertAdjacentHTML('afterend', html);
    const fresh = node.nextElementSibling;
    node.remove();
    // A block running past the drawn rows only closes (an open one hides nothing), so the
    // rest is drawn on from it.
    drawn = q <= drawn ? drawn + inside.length - (q - p - 1) : p + 1;
    vis.splice(p + 1, q - p - 1, ...inside);
    refocus(fresh);
    if (drawn < vis.length && !frame) frame = requestAnimationFrame(step);
  }

  // Runs `run(node)` once row `row` is drawn: now if it is, else when the drawing reaches it.
  function whenDrawn(row, run) {
    waiter = { row, run };
    settle();
  }

  return {
    redraw,
    toggle,
    whenDrawn,
    rowEl,
    isDrawn,
    filling: () => drawn < vis.length,
    // Empties the table (the rows are about to change).
    clear() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      waiter = null;
      restore = null;
      vis = [];
      drawn = 0;
      table.replaceChildren();
    },
    stop() {
      stopped = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      waiter = null;
    },
  };
}
