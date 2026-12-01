/**
 * The syntax check of CSS: a stylesheet (the content of <style>) or the declarations of a style
 * attribute, with the exact place of each problem. It reads on after an error, so one run lists
 * several problems.
 *
 * checkCss() runs these steps:
 *   1. mask the comments, strings and unquoted url(…) (same length), noting a comment or string
 *      that is never closed;
 *   2. walk the masked CSS: "{" opens a block after its prelude (a selector or an at-rule), "}"
 *      closes it, ";" ends a declaration or an at-rule statement; brackets ( and [ are counted;
 *   3. check each declaration: its ":", its name, its value, a ";" missing before a next
 *      property, and, where the browser can tell (CSS.supports), an unknown property and a value
 *      the property does not take (notes);
 *   4. report the blocks and brackets left open at the end.
 */

/** The at-rules whose block holds descriptors (property: value), which CSS.supports does not know. */
const DESCRIPTOR_AT_RULES = new Set(['font-face', 'page', 'counter-style', 'property', 'font-feature-values', 'font-palette-values', 'view-transition', 'color-profile']);
/** A property name: a custom property, a vendor prefix or a plain name. */
const PROPERTY_NAME = /^-{0,2}[A-Za-z_][\w-]*$/;
/** The start of a next declaration inside a value (a ";" is missing before it), outside brackets. */
const NEXT_DECLARATION = /(^|[\s;])(-{0,2}[A-Za-z_][\w-]*)\s*:/;
/** What ends an unquoted url(…): its ")", or when it is never closed the end of the line, of the block or of the declaration. */
const URL_END = /[)\n}]|;\s/;
/** "!important" at the end of a value. */
const IMPORTANT = /\s*!\s*important\s*$/i;
/** A value the browser fills in later or that holds a masked placeholder: never judged. */
const UNJUDGED_VALUE = /\b(var|env|attr|if|calc-size)\s*\(|__|\{/i;
/** The longest text quoted in a message. */
const MAX_QUOTED = 40;
/** The most problems one piece of CSS reports. */
const MAX_PROBLEMS = 100;

/**
 * A problem in CSS, with offsets in the code.
 * @typedef {object} CssProblem
 * @property {number} pos - where its range starts.
 * @property {number} end - where its range ends.
 * @property {string} kind - "error" or "warn".
 * @property {string} rule - what is wrong ("css-brace-open" …).
 * @property {string} msg - the message.
 */

/**
 * The state of checkCss() while it walks the CSS.
 * @typedef {object} CssReader
 * @property {string} css - the CSS as written.
 * @property {string} masked - the CSS with comments, strings and url(…) masked.
 * @property {function(number): number} place - maps an index of the CSS to its offset in the code.
 * @property {Array<{at: number, prelude: string, declarations: boolean}>} blocks - the open blocks.
 * @property {number[]} brackets - the places of the open ( and [.
 * @property {number} itemStart - where the current declaration, prelude or statement starts.
 * @property {boolean} isAttribute - true for the declarations of a style attribute.
 * @property {CssProblem[]} problems - the problems found.
 */

/**
 * Checks CSS (the steps in the header).
 * @param {string} css - the CSS.
 * @param {function(number): number} place - maps an index of the CSS to its offset in the code.
 * @param {boolean} [isAttribute=false] - true for the declarations of a style attribute.
 * @returns {CssProblem[]} the problems in the order found.
 */
export function checkCss(css, place, isAttribute = false) {
    const reader = { css, masked: '', place, blocks: [], brackets: [], itemStart: 0, isAttribute, problems: [] };
    reader.masked = readMaskedCss(reader);
    for (let index = 0; index < css.length && reader.problems.length < MAX_PROBLEMS; index++) readCssMark(reader, index);
    checkItem(reader, css.length);
    addOpenBracketProblems(reader);
    for (const block of reader.blocks) addCssProblem(reader, block.at, block.at + 1, 'error', 'css-brace-open', `The { after "${formatQuoted(block.prelude)}" is never closed - add }`);
    return reader.problems;
}

/**
 * Adds a problem with its range mapped to the code, up to the most one piece of CSS reports.
 * @param {CssReader} reader - the reader.
 * @param {number} start - where the range starts in the CSS.
 * @param {number} end - where it ends in the CSS.
 * @param {string} kind - "error" or "warn".
 * @param {string} rule - what is wrong.
 * @param {string} message - the message.
 * @returns {void}
 */
function addCssProblem(reader, start, end, kind, rule, message) {
    if (reader.problems.length >= MAX_PROBLEMS) return;
    reader.problems.push({ pos: reader.place(start), end: reader.place(Math.max(end, start + 1)), kind, rule, msg: message });
}

/**
 * Returns a text for a message: white space as single spaces, cut with "…" when long.
 * @param {string} text - the text.
 * @returns {string} the text to quote.
 */
function formatQuoted(text) {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > MAX_QUOTED ? flat.slice(0, MAX_QUOTED) + '…' : flat;
}

/**
 * Returns the CSS with comments as spaces, the inside of strings and of unquoted url(…) as "x"
 * (line breaks kept), and reports a comment or string never closed.
 * @param {CssReader} reader - the reader; problems are added.
 * @returns {string} the masked CSS, as long as the CSS.
 */
function readMaskedCss(reader) {
    const css = reader.css;
    let masked = '', index = 0;
    while (index < css.length) {
        const end = readMaskedPart(reader, index);
        if (end === index) { masked += css[index]; index++; continue; }
        const isComment = css.startsWith('/*', index);
        masked += css.slice(index, end).replace(/[^\n]/g, (character, k) => (isComment ? ' ' : k === 0 ? character : 'x'));
        index = end;
    }
    return masked;
}

/**
 * Returns where a comment, string or unquoted url(…) that starts at an index ends; the index
 * itself when none starts there. A comment, string or url( never closed is reported.
 * @param {CssReader} reader - the reader; problems are added.
 * @param {number} index - the place in the CSS.
 * @returns {number} the end of the masked part.
 */
function readMaskedPart(reader, index) {
    const css = reader.css, character = css[index];
    if (character === '/' && css[index + 1] === '*') {
        const close = css.indexOf('*/', index + 2);
        if (close >= 0) return close + 2;
        addCssProblem(reader, index, index + 2, 'error', 'css-comment-open', 'The comment /* is never closed - add */');
        return css.length;
    }
    if (character === '"' || character === "'") return readString(reader, index);
    const url = /^url\(\s*(?=[^\s"')])/i.exec(css.slice(index, index + 8));
    if (url && !/[\w-]/.test(css[index - 1] || '')) {
        const close = css.slice(index).search(URL_END);
        if (close >= 0 && css[index + close] === ')') return index + close + 1;
        const open = css.indexOf('(', index);
        addCssProblem(reader, open, open + 1, 'error', 'css-paren-open', 'The ( is never closed - add )');
        return close < 0 ? css.length : index + close;
    }
    return index;
}

/**
 * Returns where a string ends (after its closing quote); a string that meets the end of its line
 * is reported and ends there, as the browser reads it.
 * @param {CssReader} reader - the reader; problems are added.
 * @param {number} start - the place of the opening quote.
 * @returns {number} the end of the string.
 */
function readString(reader, start) {
    const css = reader.css, quote = css[start];
    let index = start + 1;
    while (index < css.length && css[index] !== quote && css[index] !== '\n') index += css[index] === '\\' ? 2 : 1;
    if (css[index] === quote) return index + 1;
    addCssProblem(reader, start, Math.min(index, css.length), 'error', 'css-string-open', 'This string is never closed - add the closing quote');
    return Math.min(index, css.length);
}

/**
 * Reads one character of the masked CSS: a bracket, a "{", a "}" or a ";".
 * @param {CssReader} reader - the reader.
 * @param {number} index - the place.
 * @returns {void}
 */
function readCssMark(reader, index) {
    const character = reader.masked[index];
    if (character === '(' || character === '[') reader.brackets.push(index);
    else if ((character === ')' || character === ']') && reader.masked[reader.brackets[reader.brackets.length - 1]] === (character === ')' ? '(' : '[')) reader.brackets.pop();
    else if (character === '{') openBlock(reader, index);
    else if (character === '}') closeBlock(reader, index);
    else if (character === ';') { addOpenBracketProblems(reader); checkItem(reader, index); reader.itemStart = index + 1; }
}

/**
 * Reports the brackets left open and forgets them.
 * @param {CssReader} reader - the reader.
 * @returns {void}
 */
function addOpenBracketProblems(reader) {
    for (const at of reader.brackets) addCssProblem(reader, at, at + 1, 'error', 'css-paren-open', `The ${reader.css[at]} is never closed - add ${reader.css[at] === '(' ? ')' : ']'}`);
    reader.brackets = [];
}

/**
 * Opens a block after its prelude: a selector, an at-rule, or in a style attribute a mistake.
 * @param {CssReader} reader - the reader.
 * @param {number} index - the place of "{".
 * @returns {void}
 */
function openBlock(reader, index) {
    addOpenBracketProblems(reader);
    const prelude = reader.css.slice(reader.itemStart, index).trim();
    if (reader.isAttribute) addCssProblem(reader, index, index + 1, 'error', 'css-brace-in-attribute', 'A style attribute holds declarations only (property: value;) - remove the braces');
    else if (!prelude) addCssProblem(reader, index, index + 1, 'error', 'css-selector-missing', 'A selector is missing before {');
    reader.blocks.push({ at: index, prelude, declarations: isDeclarationBlock(reader, prelude) });
    reader.itemStart = index + 1;
}

/**
 * Tells whether the block a prelude opens holds declarations: a style rule, an at-rule of
 * descriptors, or any at-rule inside a style rule (nesting).
 * @param {CssReader} reader - the reader.
 * @param {string} prelude - the prelude.
 * @returns {boolean} true when declarations may stand in the block.
 */
function isDeclarationBlock(reader, prelude) {
    if (!prelude.startsWith('@')) return true;
    const parent = reader.blocks[reader.blocks.length - 1];
    return DESCRIPTOR_AT_RULES.has(getAtRuleName(prelude)) || Boolean(parent && parent.declarations && !parent.prelude.startsWith('@'));
}

/**
 * Returns the name of an at-rule in lower case, without "@" and vendor prefix.
 * @param {string} prelude - the prelude, starting with "@".
 * @returns {string} the name ("media", "font-face" …).
 */
function getAtRuleName(prelude) {
    return (/^@(?:-[a-z]+-)?([\w-]+)/i.exec(prelude) || ['', ''])[1].toLowerCase();
}

/**
 * Closes the innermost block; a "}" without an open block is reported.
 * @param {CssReader} reader - the reader.
 * @param {number} index - the place of "}".
 * @returns {void}
 */
function closeBlock(reader, index) {
    addOpenBracketProblems(reader);
    checkItem(reader, index);
    reader.itemStart = index + 1;
    if (reader.blocks.length) reader.blocks.pop();
    else addCssProblem(reader, index, index + 1, 'error', 'css-brace-stray', 'This } has no opening {');
}

/**
 * Checks the item that ends at a place: a declaration where declarations stand, else an at-rule
 * statement or a declaration outside a rule.
 * @param {CssReader} reader - the reader.
 * @param {number} end - where the item ends.
 * @returns {void}
 */
function checkItem(reader, end) {
    const masked = reader.masked.slice(reader.itemStart, end);
    if (!masked.trim()) return;
    const start = reader.itemStart + (masked.length - masked.trimStart().length);
    const itemEnd = reader.itemStart + masked.trimEnd().length;
    const block = reader.blocks[reader.blocks.length - 1];
    if (reader.isAttribute || (block && block.declarations)) { checkDeclaration(reader, start, itemEnd); return; }
    if (masked.trim().startsWith('@')) return;
    addCssProblem(reader, start, itemEnd, 'error', 'css-declaration-outside', `"${formatQuoted(reader.css.slice(start, itemEnd))}" stands outside a rule - put it inside a selector { … }`);
}

/**
 * Checks one declaration: its ":", its name, its value, and a ";" missing before a next
 * declaration, which is then checked in turn.
 * @param {CssReader} reader - the reader.
 * @param {number} start - where the declaration starts (its first character).
 * @param {number} end - where it ends (after its last character).
 * @returns {void}
 */
function checkDeclaration(reader, start, end) {
    for (let next = start; next >= 0 && reader.problems.length < MAX_PROBLEMS;) next = checkDeclarationPart(reader, next, end);
}

/**
 * Checks the declaration that starts at a place: its ":", its name and its value up to a next
 * property that a missing ";" runs into.
 * @param {CssReader} reader - the reader.
 * @param {number} start - where the declaration starts.
 * @param {number} end - where the item ends.
 * @returns {number} where the next declaration starts after a missing ";", -1 when the item ends here.
 */
function checkDeclarationPart(reader, start, end) {
    const masked = reader.masked.slice(start, end), text = reader.css.slice(start, end);
    const colon = masked.indexOf(':');
    if (colon < 0) { addCssProblem(reader, start, end, 'error', 'css-colon-missing', `The : is missing in "${formatQuoted(text)}" - write property: value`); return -1; }
    const name = masked.slice(0, colon).trim();
    const nameEnd = start + masked.slice(0, colon).trimEnd().length;
    if (!PROPERTY_NAME.test(name)) { addCssProblem(reader, start, nameEnd, 'error', 'css-colon-missing', `The : is missing in "${formatQuoted(text.slice(0, colon))}" - write property: value`); return -1; }
    const valueStart = start + colon + 1;
    const next = name.startsWith('--') ? null : findNextDeclaration(reader.masked.slice(valueStart, end));
    if (!next) { checkValue(reader, name, start, nameEnd, valueStart, end); return -1; }
    const nextStart = valueStart + next.index;
    addCssProblem(reader, nextStart, nextStart + next.name.length, 'error', 'css-semicolon-missing', `The ; is missing before ${next.name} - end each declaration with ;`);
    checkValue(reader, name, start, nameEnd, valueStart, valueStart + reader.css.slice(valueStart, nextStart).trimEnd().length);
    return nextStart;
}

/**
 * Finds the start of a next declaration inside a value, outside brackets.
 * @param {string} maskedValue - the masked value.
 * @returns {{index: number, name: string}|null} the place and name of the next property, null when there is none.
 */
function findNextDeclaration(maskedValue) {
    const flat = maskedValue.replace(/\([^()]*\)|\[[^[\]]*\]/g, part => ' '.repeat(part.length));
    const match = NEXT_DECLARATION.exec(flat);
    return match ? { index: match.index + match[1].length, name: match[2] } : null;
}

/**
 * Checks a declaration's value: present, and as notes where the browser can tell, a known
 * property and a value it takes.
 * @param {CssReader} reader - the reader.
 * @param {string} name - the property name as written.
 * @param {number} nameStart - where the name starts.
 * @param {number} nameEnd - where the name ends.
 * @param {number} valueStart - where the value starts (after ":").
 * @param {number} valueEnd - where the value ends.
 * @returns {void}
 */
function checkValue(reader, name, nameStart, nameEnd, valueStart, valueEnd) {
    const value = reader.css.slice(valueStart, valueEnd).trim();
    const isCustom = name.startsWith('--');
    if (!value && !isCustom) { addCssProblem(reader, nameStart, nameEnd, 'error', 'css-value-missing', `${name} has no value - add a value or remove it`); return; }
    if (isCustom || name.startsWith('-') || !isPropertyChecked(reader)) return;
    const property = name.toLowerCase();
    if (!globalThis.CSS.supports(property, 'inherit')) { addCssProblem(reader, nameStart, nameEnd, 'warn', 'css-property-unknown', `Unknown CSS property ${name} - check its spelling`); return; }
    const plain = value.replace(IMPORTANT, '');
    if (!plain || UNJUDGED_VALUE.test(plain) || globalThis.CSS.supports(property, plain)) return;
    const shownStart = valueStart + reader.css.slice(valueStart, valueEnd).search(/\S/);
    addCssProblem(reader, shownStart, shownStart + plain.length, 'warn', 'css-value-invalid', `"${formatQuoted(plain)}" is not a valid value for ${name}`);
}

/**
 * Tells whether the browser can judge the declarations here: CSS.supports exists and the block
 * holds properties (not the descriptors of @font-face, @page …).
 * @param {CssReader} reader - the reader.
 * @returns {boolean} true when properties and values are judged.
 */
function isPropertyChecked(reader) {
    if (typeof globalThis.CSS?.supports !== 'function') return false;
    return reader.isAttribute || !reader.blocks.some(open => open.prelude.startsWith('@') && DESCRIPTOR_AT_RULES.has(getAtRuleName(open.prelude)));
}
