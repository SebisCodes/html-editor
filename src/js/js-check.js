/**
 * The syntax check of JavaScript and of JSON in a script: the parser acorn (src/vendor/acorn,
 * loaded the first time a page has script) reads the code; its first error becomes a problem
 * with a sentence of its own for the frequent causes and the exact place in the code.
 *
 * checkJavaScript() runs these steps:
 *   1. read the code with acorn as a classic script, a module or the body of an on… attribute;
 *   2. on an error, find the place (the token where acorn stops) and the open brackets before it;
 *   3. name the cause: a string, template, comment or regular expression never closed, a bracket
 *      never closed (at the open bracket), a bracket of the other kind, a name declared twice …,
 *      else the token that is not expected there.
 */

/** Where acorn is, from this module's place. */
const ACORN_URL = '../vendor/acorn/acorn.js?v=8.19.0';
/** The closing bracket of each opening one (acorn's token labels). */
const CLOSING = { '(': ')', '[': ']', '{': '}', '${': '}' };
/** The longest token quoted in a message. */
const MAX_QUOTED = 24;
/** The token at the start of a text: a word, a number or one other character. */
const TOKEN_AT_START = /^(?:[\w$\u0080-\uffff]+|\S)/;
/** Acorn's message without its "(line:column)". */
const PLACE_SUFFIX = /\s*\(\d+:\d+\)$/;
let acornModule = null;
let acornLoading = null;

/**
 * A problem in JavaScript, with offsets in the code.
 * @typedef {object} JavaScriptProblem
 * @property {number} pos - where its range starts.
 * @property {number} end - where its range ends.
 * @property {string} kind - "error".
 * @property {string} rule - what is wrong ("js-bracket-open" …).
 * @property {string} msg - the message.
 */

/**
 * Returns acorn once it is loaded.
 * @returns {object|null} the acorn module, null before it is loaded.
 */
export function getJavaScriptParser() {
    return acornModule;
}

/**
 * Loads acorn once; later calls wait for the same load.
 * @returns {Promise<object|null>} the acorn module, null when it cannot be loaded.
 */
export function loadJavaScriptParser() {
    acornLoading ??= import(ACORN_URL).then(module => { acornModule = module; return module; }, error => { console.error(error); return null; });
    return acornLoading;
}

/**
 * Checks JavaScript (the steps in the header).
 * @param {object} acorn - the acorn module.
 * @param {string} code - the JavaScript.
 * @param {string} kind - "script", "module" or "handler" (the body of an on… attribute).
 * @param {function(number): number} place - maps an index of the code to its offset in the document.
 * @returns {JavaScriptProblem|null} the first problem, null when the code reads.
 */
export function checkJavaScript(acorn, code, kind, place) {
    try {
        acorn.parse(code, { ecmaVersion: 'latest', sourceType: kind === 'module' ? 'module' : 'script', allowReturnOutsideFunction: kind === 'handler', allowHashBang: kind !== 'handler' });
        return null;
    } catch (error) {
        if (typeof error.pos !== 'number') throw error;
        const problem = buildJavaScriptProblem(acorn, code, error);
        return { ...problem, pos: place(problem.pos), end: place(problem.end), kind: 'error' };
    }
}

/**
 * Builds the problem of an acorn error, with its range in the code (step 3 of the header).
 * @param {object} acorn - the acorn module.
 * @param {string} code - the JavaScript.
 * @param {SyntaxError} error - acorn's error, with pos and raisedAt.
 * @returns {{pos: number, end: number, rule: string, msg: string}} the problem.
 */
function buildJavaScriptProblem(acorn, code, error) {
    const message = String(error.message).replace(PLACE_SUFFIX, '');
    const pos = Math.min(error.pos, code.length), end = Math.max(pos + 1, Math.min(error.raisedAt ?? pos, code.length));
    const range = { pos, end };
    if (/^Unterminated string constant/.test(message)) return { ...range, end: getLineEnd(code, pos), rule: 'js-string-open', msg: 'This string is never closed - add the closing quote' };
    if (/^Unterminated template/.test(message)) return { ...getBacktickRange(code, pos), rule: 'js-template-open', msg: 'This template string (`) is never closed - add `' };
    if (/^Unterminated comment/.test(message)) return { ...range, end: pos + 2, rule: 'js-comment-open', msg: 'The comment /* is never closed - add */' };
    if (/^Unterminated regular expression/.test(message)) return { ...range, rule: 'js-regexp-open', msg: 'This regular expression is never closed - add / at its end' };
    if (/^(Unexpected token|Unexpected keyword|The keyword|Unexpected reserved word|Unexpected character)/.test(message)) return buildUnexpectedProblem(acorn, code, range);
    return buildNamedProblem(message, range);
}

/**
 * Builds the problem of an error that acorn names by its cause.
 * @param {string} message - acorn's message without its place.
 * @param {{pos: number, end: number}} range - the place of the error.
 * @returns {{pos: number, end: number, rule: string, msg: string}} the problem.
 */
function buildNamedProblem(message, range) {
    let match;
    if ((match = /^Identifier '(.+)' has already been declared/.exec(message))) return { pos: range.pos, end: range.pos + match[1].length, rule: 'js-declared-twice', msg: `${match[1]} is declared twice - rename one of them` };
    if (/^'return' outside of function/.test(message)) return { ...range, rule: 'js-return-outside', msg: 'return stands outside a function' };
    if (/^'import' and 'export' may appear only/.test(message)) return { ...range, rule: 'js-module-only', msg: 'import and export need <script type="module">' };
    if (/^Identifier directly after number/.test(message)) return { ...range, rule: 'js-number-name', msg: 'A name right after a number - add a space or an operator' };
    if (/^(Expected number in radix|Invalid number)/.test(message)) return { ...range, rule: 'js-number', msg: 'This number cannot be read' };
    if ((match = /^Unsyntactic (break|continue)/.exec(message))) return { ...range, rule: 'js-loop-only', msg: `${match[1]} stands outside a loop` };
    if (/^(Assigning to rvalue|Invalid left-hand side)/.test(message)) return { ...range, rule: 'js-assign', msg: 'Only a variable or a property can stand left of =' };
    if (/escape/i.test(message)) return { ...range, rule: 'js-escape', msg: 'This escape with \\ cannot be read' };
    if (/regular expression/i.test(message)) return { ...range, rule: 'js-regexp', msg: 'This regular expression cannot be read' };
    if (/strict mode/.test(message)) return { ...range, rule: 'js-strict', msg: 'This is not allowed in strict mode (modules, classes, "use strict")' };
    return { ...range, rule: 'js-syntax', msg: 'The JavaScript cannot be read here - check the code at this place' };
}

/**
 * Builds the problem of a token acorn does not expect: at the end of the code an open bracket or
 * a missing end, at a closing bracket of the other kind the open one, at "{" or ";" inside ( or [
 * that open bracket, else the token itself.
 * @param {object} acorn - the acorn module.
 * @param {string} code - the JavaScript.
 * @param {{pos: number, end: number}} range - the place of the token.
 * @returns {{pos: number, end: number, rule: string, msg: string}} the problem.
 */
function buildUnexpectedProblem(acorn, code, range) {
    const open = findOpenBrackets(acorn, code, range.pos);
    const innermost = open[open.length - 1];
    const token = (TOKEN_AT_START.exec(code.slice(range.pos)) || [''])[0];
    const tokenRange = { pos: range.pos, end: range.pos + Math.max(1, token.length) };
    if (!code.slice(range.pos).trim()) {
        if (innermost) return buildBracketOpenProblem(innermost);
        return { pos: Math.max(0, code.trimEnd().length - 1), end: code.trimEnd().length || 1, rule: 'js-end', msg: 'The script ends too early - something is missing at its end' };
    }
    if (/^[)\]}]$/.test(token)) {
        if (!innermost) return { ...tokenRange, rule: 'js-bracket-stray', msg: `This ${token} has no opening ${token === ')' ? '(' : token === ']' ? '[' : '{'}` };
        if (CLOSING[innermost.label] !== token) return { ...tokenRange, rule: 'js-bracket-mismatch', msg: `${token} does not match the open ${innermost.label} - close it with ${CLOSING[innermost.label]} first` };
    }
    if ((token === '{' || token === ';') && innermost && (innermost.label === '(' || innermost.label === '[')) return buildBracketOpenProblem(innermost);
    const quoted = token.length > MAX_QUOTED ? token.slice(0, MAX_QUOTED) + '…' : token;
    return { ...tokenRange, rule: 'js-unexpected', msg: `"${quoted}" is not expected here - check the code just before it (a comma, bracket or operator may be missing)` };
}

/**
 * Builds the problem of a bracket that is never closed, at the bracket.
 * @param {{label: string, start: number}} bracket - the open bracket.
 * @returns {{pos: number, end: number, rule: string, msg: string}} the problem.
 */
function buildBracketOpenProblem(bracket) {
    return { pos: bracket.start, end: bracket.start + bracket.label.length, rule: 'js-bracket-open', msg: `The ${bracket.label} is never closed - add ${CLOSING[bracket.label]}` };
}

/**
 * Returns the brackets still open before a place, read with acorn's tokenizer.
 * @param {object} acorn - the acorn module.
 * @param {string} code - the JavaScript.
 * @param {number} limit - the place of the error.
 * @returns {Array<{label: string, start: number}>} the open brackets, the innermost last.
 */
function findOpenBrackets(acorn, code, limit) {
    const open = [];
    try {
        for (const token of acorn.tokenizer(code, { ecmaVersion: 'latest', allowHashBang: true })) {
            if (token.start >= limit) break;
            const label = token.type.label;
            if (CLOSING[label]) open.push({ label, start: token.start });
            else if (/^[)\]}]$/.test(label) && open.length && CLOSING[open[open.length - 1].label] === label) open.pop();
        }
    } catch (error) {
        /* the tokens read up to an error of the tokenizer are kept */
    }
    return open;
}

/**
 * Returns the range of the backtick that opens the template string an error is in.
 * @param {string} code - the JavaScript.
 * @param {number} place - the place acorn names (in the template string or at its end).
 * @returns {{pos: number, end: number}} the backtick's range.
 */
function getBacktickRange(code, place) {
    const backtick = code.lastIndexOf('`', Math.max(0, place - 1));
    const pos = backtick < 0 ? place : backtick;
    return { pos, end: pos + 1 };
}

/**
 * Returns where the line of a place ends.
 * @param {string} code - the text.
 * @param {number} place - the place.
 * @returns {number} the place of the line break, or the end of the text.
 */
function getLineEnd(code, place) {
    const lineEnd = code.indexOf('\n', place);
    return lineEnd < 0 ? code.length : lineEnd;
}

/**
 * Checks the JSON of a script (application/json, ld+json, importmap) with the browser's parser.
 * @param {string} code - the JSON.
 * @param {function(number): number} place - maps an index of the code to its offset in the document.
 * @returns {JavaScriptProblem|null} the problem, null when the JSON reads.
 */
export function checkJson(code, place) {
    if (!code.trim()) return null;
    try {
        JSON.parse(code);
        return null;
    } catch (error) {
        const at = Math.min(getJsonErrorPlace(code, String(error.message)), Math.max(0, code.length - 1));
        return { pos: place(at), end: place(at + 1), kind: 'error', rule: 'json-syntax', msg: 'The JSON in this script cannot be read here - check commas, quotes and brackets' };
    }
}

/**
 * Returns the place a JSON error message names: "position N", "line L column C", else the end.
 * @param {string} code - the JSON.
 * @param {string} message - the browser's message.
 * @returns {number} the index in the code.
 */
function getJsonErrorPlace(code, message) {
    const position = /position (\d+)/.exec(message);
    if (position) return +position[1];
    const lineColumn = /line (\d+) column (\d+)/.exec(message);
    if (!lineColumn) return code.trimEnd().length;
    const lines = code.split('\n').slice(0, +lineColumn[1] - 1);
    return lines.reduce((sum, line) => sum + line.length + 1, 0) + (+lineColumn[2] - 1);
}
