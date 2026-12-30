/**
 * The shopping calculator (docs/07) — a bottom sheet on the trip screen, so
 * working out "2 × 24.99" never means leaving the list.
 *
 * It holds no data of its own: "Put on item" fills that line's Paid field and
 * submits the line's existing form, so the tick, quantity and estimate go with
 * it exactly as if the price had been typed by hand.
 */
(() => {
  const isOp = (ch) => '+−×÷'.includes(ch);
  const MAX_LENGTH = 32;

  /** The expression after one key press. */
  function press(expr, key) {
    if (key === 'C') return '';
    if (key === '⌫') return expr.slice(0, -1);
    const last = expr.slice(-1);
    if (isOp(key)) {
      if (!expr) return '';
      return (isOp(last) || last === '.' ? expr.slice(0, -1) : expr) + key;
    }
    if (expr.length >= MAX_LENGTH) return expr;
    const number = expr.split(/[+−×÷]/).pop();
    if (key === '.') {
      if (number.includes('.')) return expr;
      return expr + (number ? '.' : '0.');
    }
    return (number === '0' ? expr.slice(0, -1) : expr) + key;
  }

  /** Integer cents, × and ÷ before + and −; null when there is no answer yet. */
  function toCents(expr) {
    const tokens = expr.replace(/[+−×÷.]+$/, '').match(/[\d.]+|[+−×÷]/g);
    if (!tokens) return null;
    const terms = [Number(tokens[0])];
    for (let i = 1; i < tokens.length; i += 2) {
      const n = Number(tokens[i + 1]);
      if (tokens[i] === '×') terms.push(terms.pop() * n);
      else if (tokens[i] === '÷') terms.push(terms.pop() / n);
      else terms.push(tokens[i] === '−' ? -n : n);
    }
    // toFixed first: 1.005 × 100 is 100.49999… in floating point.
    const cents = Math.round(Number((terms.reduce((a, b) => a + b, 0) * 100).toFixed(6)));
    return Number.isFinite(cents) ? cents : null;
  }

  globalThis.ghrubCalculator = { press, toCents };
  if (typeof document === 'undefined') return;

  const sheet = document.getElementById('sheet-calculator');
  if (!sheet) return;
  const $ = (name) => sheet.querySelector(`[data-calc="${name}"]`);
  const rand = (cents) => `${cents < 0 ? '−' : ''}R${(Math.abs(cents) / 100).toFixed(2)}`;
  let expr = '';
  let answered = false; // after "=", a digit starts a new sum

  const lineOf = (key) => document.querySelector(`.line[data-keep-open="${key}"]`);
  const lineCents = (line) => {
    const value =
      line.querySelector('[name=actual]').value || line.querySelector('[name=est]').value;
    return value ? Math.round(Number(value) * 100) : 0;
  };

  function render() {
    const cents = toCents(expr);
    const line = lineOf($('item').value);
    $('expr').textContent = expr || '0';
    $('answer').textContent = cents === null ? 'R0.00' : rand(cents);
    $('save').disabled = !line || cents === null || cents <= 0;

    // What the trip comes to if this amount goes on. Choosing an item that
    // already has a price replaces that price rather than counting it twice.
    const bar = document.getElementById('budget-bar').dataset;
    const total = Number(bar.subtotalCents) + (cents ?? 0) - (line ? lineCents(line) : 0);
    const left = bar.budgetCents ? Number(bar.budgetCents) - total : null;
    $('total').textContent =
      `Trip with this: ${rand(total)}` +
      (left === null ? '' : left < 0 ? ` · ${rand(-left)} over` : ` · ${rand(left)} left`);
    $('total').classList.toggle('is-over', left !== null && left < 0);
  }

  /** The list can change while the sheet is shut, so the choices are read on opening. */
  function loadItems() {
    const chosen = $('item').value;
    const lines = [...document.querySelectorAll('.line')];
    lines.sort((a, b) => a.classList.contains('bought') - b.classList.contains('bought'));
    $('item').replaceChildren(
      new Option(lines.length ? 'Choose an item' : 'Nothing on the list yet', ''),
      ...lines.map((line) => {
        const done = line.classList.contains('bought') ? ' ✓' : '';
        return new Option(line.querySelector('.name').textContent + done, line.dataset.keepOpen);
      })
    );
    $('item').value = lineOf(chosen) ? chosen : '';
  }

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-sheet="calculator"]')) return;
    $('note').textContent = '';
    loadItems();
    render();
  });

  sheet.addEventListener('click', (event) => {
    const key = event.target.closest('[data-key]')?.dataset.key;
    if (!key) return;
    $('note').textContent = '';
    if (key === '=') {
      const cents = toCents(expr);
      if (cents === null || cents < 0) return;
      expr = (cents / 100).toFixed(2);
      answered = true;
    } else {
      if (answered && /[\d.]/.test(key)) expr = '';
      answered = false;
      expr = press(expr, key);
    }
    render();
  });

  $('item').addEventListener('change', render);

  $('save').addEventListener('click', () => {
    const line = lineOf($('item').value);
    const cents = toCents(expr);
    if (!line || cents === null) return;
    const name = line.querySelector('.name').textContent;
    const form = line.querySelector('form');
    $('save').disabled = true;
    form.addEventListener(
      'htmx:afterRequest',
      (event) => {
        if (!event.detail.successful) {
          // Keep the sum on screen so nothing has to be worked out again.
          $('note').textContent = `Not saved. ${name} is unchanged — try again.`;
          $('save').disabled = false;
          return;
        }
        $('note').textContent = `${rand(cents)} put on ${name}.`;
        expr = '';
        // Once the new list and budget bar have been swapped in.
        setTimeout(() => {
          $('item').value = '';
          loadItems();
          render();
        }, 50);
      },
      { once: true }
    );
    form.querySelector('[name=actual]').value = (cents / 100).toFixed(2);
    form.requestSubmit();
  });
})();
