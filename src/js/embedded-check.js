/**
 * The check of the code inside HTML: CSS in <style> and in style="" (css-check.js), JavaScript
 * in <script> and in on…="" and JSON in a JSON script (js-check.js), each problem at its place in
 * the HTML code.
 *
 * checkEmbeddedCode() runs these steps:
 *   1. collect the pieces from the tokens: the raw content of style and script with the kind of
 *      the script (its type), and the style and on… attributes with their entities read and the
 *      place of each character kept;
 *   2. with template placeholders, mask each tag as underscores of its length, so it reads as a name;
 *   3. check each piece by its kind; JavaScript only once acorn is loaded.
 */

import { getAttributeValue, getDecodedRange } from './html-tokens.js?v=5';
import { checkCss } from './css-check.js?v=1';
import { checkJavaScript, checkJson } from './js-check.js?v=1';

/** A template tag in safe brace form ({{__name}}), as the preview reads the code. */
const BRACE_TAG = /\{\{[^{}\n]*\}\}/g;
/** Script types that hold JavaScript; an empty type is JavaScript as well. */
const JAVASCRIPT_TYPE = /^(text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript|module)$/;
/** Script types that hold JSON. */
const JSON_TYPE = /^(application\/json|application\/ld\+json|importmap|speculationrules)$/;
/** An event handler attribute. */
const HANDLER_ATTRIBUTE = /^on[a-z]+$/;

/**
 * A piece of code inside the HTML.
 * @typedef {object} EmbeddedPiece
 * @property {string} kind - "css", "css-attribute", "script", "module", "handler" or "json".
 * @property {string} text - the code of the piece, entities read.
 * @property {function(number): number} place - maps an index of the text to its offset in the HTML code.
 */

/**
 * Tells whether the HTML holds JavaScript to check, so acorn is needed.
 * @param {import('./html-tokens.js').HtmlToken[]} tokens - the tokens of the code.
 * @param {string} source - the HTML code.
 * @returns {boolean} true when a script or an on… attribute holds code.
 */
export function hasEmbeddedJavaScript(tokens, source) {
    return collectEmbeddedPieces(tokens, source).some(piece => isJavaScriptKind(piece.kind));
}

/**
 * Checks the code inside the HTML (the steps in the header).
 * @param {import('./html-tokens.js').HtmlToken[]} tokens - the tokens of the code.
 * @param {string} source - the HTML code (template tags in brace form).
 * @param {object} options - acorn: the acorn module or null (JavaScript left out); isTemplate: true
 *     when the code is a template with placeholders.
 * @returns {import('./html.js').HtmlProblem[]} the problems with their places in the HTML code.
 */
export function checkEmbeddedCode(tokens, source, { acorn = null, isTemplate = false } = {}) {
    const problems = [];
    for (const piece of collectEmbeddedPieces(tokens, source)) {
        const text = isTemplate ? piece.text.replace(BRACE_TAG, tag => '_'.repeat(tag.length)) : piece.text;
        if (piece.kind === 'css' || piece.kind === 'css-attribute') for (const problem of checkCss(text, piece.place, piece.kind === 'css-attribute')) problems.push(problem);
        else if (piece.kind === 'json') addProblem(problems, checkJson(text, piece.place));
        else if (acorn) addProblem(problems, checkJavaScript(acorn, text, piece.kind, piece.place));
    }
    return problems;
}

/**
 * Adds a problem when there is one.
 * @param {import('./html.js').HtmlProblem[]} problems - the problems; added to.
 * @param {import('./html.js').HtmlProblem|null} problem - the problem or null.
 * @returns {void}
 */
function addProblem(problems, problem) {
    if (problem) problems.push(problem);
}

/**
 * Tells whether a piece kind is JavaScript.
 * @param {string} kind - the kind of a piece.
 * @returns {boolean} true for a script, a module and an on… attribute.
 */
function isJavaScriptKind(kind) {
    return kind === 'script' || kind === 'module' || kind === 'handler';
}

/**
 * Collects the pieces of CSS, JavaScript and JSON in the HTML (step 1 of the header).
 * @param {import('./html-tokens.js').HtmlToken[]} tokens - the tokens.
 * @param {string} source - the HTML code.
 * @returns {EmbeddedPiece[]} the pieces in code order.
 */
function collectEmbeddedPieces(tokens, source) {
    const pieces = [];
    tokens.forEach((token, index) => {
        if (token.t === 'start') pieces.push(...collectAttributePieces(token, source));
        else if (token.t === 'raw') addRawPiece(pieces, token, tokens[index - 1], source);
    });
    return pieces;
}

/**
 * Adds the raw content of a style or script element as a piece of its kind; the content of an
 * element whose end tag is missing runs to the end of the code and is left out.
 * @param {EmbeddedPiece[]} pieces - the pieces; added to.
 * @param {import('./html-tokens.js').HtmlToken} token - the raw token.
 * @param {import('./html-tokens.js').HtmlToken} startTag - the start tag before it.
 * @param {string} source - the HTML code.
 * @returns {void}
 */
function addRawPiece(pieces, token, startTag, source) {
    const kind = token.name === 'style' ? 'css' : token.name === 'script' ? getScriptKind(startTag) : '';
    if (!kind || startTag.unclosedRaw) return;
    pieces.push({ kind, text: source.slice(token.a, token.b), place: index => token.a + index });
}

/**
 * Returns the kind of a script by its type: JavaScript, a module, JSON, or "" for other text.
 * @param {import('./html-tokens.js').HtmlToken} startTag - the script's start tag.
 * @returns {string} "script", "module", "json" or "".
 */
function getScriptKind(startTag) {
    const type = (getAttributeValue(startTag, 'type') || '').trim().toLowerCase().replace(/\s*;.*$/, '');
    if (type === 'module') return 'module';
    if (!type || JAVASCRIPT_TYPE.test(type)) return 'script';
    return JSON_TYPE.test(type) ? 'json' : '';
}

/**
 * Returns the pieces of a start tag's style and on… attributes, with their entities read.
 * @param {import('./html-tokens.js').HtmlToken} token - the start tag.
 * @param {string} source - the HTML code.
 * @returns {EmbeddedPiece[]} the pieces.
 */
function collectAttributePieces(token, source) {
    const pieces = [];
    for (const attribute of token.attrs) {
        if (attribute.va < 0 || token.quoteOpen) continue;
        const kind = attribute.name === 'style' ? 'css-attribute' : HANDLER_ATTRIBUTE.test(attribute.name) ? 'handler' : '';
        if (!kind || !attribute.value.trim()) continue;
        const decoded = attribute.value.includes('&') ? getDecodedRange(source, attribute.va, attribute.vb) : null;
        const place = decoded ? index => decoded.starts[Math.min(index, decoded.starts.length - 1)] : index => attribute.va + index;
        pieces.push({ kind, text: decoded ? decoded.text : attribute.value, place });
    }
    return pieces;
}
