/**
 * The problems above the code: errors and notes with their line and column, the first 60
 * listed. A click on a problem selects its range in the code; the list can be hidden. Its text
 * can be selected to copy it without leaving the place.
 */

import { escapeHtml } from './html-tokens.js?v=4';
import { state, ui, NARROW_SCREEN } from './state.js?v=2';
import { showCodePosition } from './code-view.js?v=11';
import { formatProblemPlace, getProblemRange } from './problem-marks.js?v=1';
import { showCodeElement } from './preview.js?v=11';
import { showPane } from './layout.js?v=11';

/** The most problems listed. */
const MAX_LISTED = 60;

/**
 * Draws the problems box: the counts, a Hide/Show button and the list.
 * @returns {void}
 */
export function renderProblems() {
    const problems = state.problems;
    const box = ui.error;
    if (!problems.length) { box.hidden = true; return; }
    const errors = problems.filter(problem => problem.kind === 'error').length, notes = problems.length - errors;
    const counts = [];
    if (errors) counts.push(`<b>${errors} ${errors === 1 ? 'error' : 'errors'}</b>`);
    if (notes) counts.push(`${notes} ${notes === 1 ? 'note' : 'notes'}`);
    const items = problems.slice(0, MAX_LISTED).map(formatProblem).join('');
    box.innerHTML = `<div class="pr-header"><span>${counts.join(' · ')}</span><button type="button" class="button small" data-toggle-probs>${state.showProblems ? 'Hide' : 'Show'}</button></div>${state.showProblems ? `<ul>${items}</ul>` : ''}`;
    box.classList.toggle('only-warnings', !errors);
    box.hidden = false;
}

/**
 * Returns the list item of a problem.
 * @param {import('./html.js').HtmlProblem} problem - the problem.
 * @param {number} index - its index in the list.
 * @returns {string} the item's HTML.
 */
function formatProblem(problem, index) {
    const isError = problem.kind === 'error';
    return `<li class="${isError ? 'err' : 'warn'}"><div class="pr-row" role="button" tabindex="0" data-prob="${index}"><span class="kind">${isError ? '✕' : '!'}</span><span class="line-number">${formatProblemPlace(state.code, problem.pos)}</span><span>${escapeHtml(problem.msg)}</span></div></li>`;
}

/**
 * Connects the problems box: Enter and Space work as a click on a problem.
 * @returns {void}
 */
export function startProblems() {
    ui.error.addEventListener('keydown', event => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-prob]')) { event.preventDefault(); event.target.click(); }
    });
    ui.error.addEventListener('click', handleProblemClick);
}

/**
 * Hides or shows the list, or selects a problem's range in the code (a click handler); a click
 * that ends selecting a problem's text does nothing.
 * @param {MouseEvent} event - the click.
 * @returns {void}
 */
function handleProblemClick(event) {
    if (event.target.closest('[data-prob]') && String(getSelection())) return;
    if (event.target.closest('[data-toggle-probs]')) { state.showProblems = !state.showProblems; renderProblems(); return; }
    const row = event.target.closest('[data-prob]');
    if (!row) return;
    const problem = state.problems[+row.dataset.prob];
    if (NARROW_SCREEN.matches) showPane('code');
    const range = getProblemRange(state.code, problem.pos, problem.end);
    showCodePosition(range.start, true, range.end);
    showCodeElement();
}
