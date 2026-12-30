import { blockKey, isEditableBlock, normalize } from './documentModel';

/**
 * Marks what changed between two versions of a section, in the HTML of the new one.
 *
 * Blocks are matched first, by how similar their text is, then compared word by
 * word. Added and removed text is wrapped in <ins> and <del>; whole blocks also get
 * a class. All marks of one change share a `data-change` number, counted from 1.
 */

const ADDED = 'documentation-diff-added';
const REMOVED = 'documentation-diff-removed';
const FORMAT = 'documentation-diff-format';
const CHANGE = 'data-change';

const BLOCKS = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|CAPTION|DETAILS|DIV|DL|DT|DD|FIGCAPTION|FIGURE|H[1-6]|HR|IFRAME|LI|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL|VIDEO)$/;
// Runs of letters and digits, also when joined as in file names and links; other characters one by one.
const WORDS = /\s+|[\p{L}\p{N}_]+(?:[-'’./:@][\p{L}\p{N}_]+)*|[^\s]/gu;
const MIN_SIMILARITY = 0.35;
// Beyond this many comparisons the text in between is shown as replaced.
const MAX_COMPARISONS = 4000000;

const isBlock = (node) => node.nodeType === 1 && BLOCKS.test(node.tagName);
const isBlank = (text) => !text.trim();

/** Numbers the changes. Marks with nothing unchanged between them belong to the same one. */
function createCounter() {
    let count = 0;
    let open = false;
    return {
        mark(element) {
            if (!open) count += 1;
            open = true;
            element.setAttribute(CHANGE, count);
            return element;
        },
        unchanged() { open = false; },
        get count() { return count; },
    };
}

/** Best alignment of two lists as [oldIndex, newIndex] pairs. `score` is 0 when two items do not match. */
function align(first, second, isSame, score) {
    let start = 0;
    while (start < first.length && start < second.length && isSame(first[start], second[start])) start += 1;
    let end = 0;
    while (end < first.length - start && end < second.length - start
        && isSame(first[first.length - 1 - end], second[second.length - 1 - end])) end += 1;

    const pairs = Array.from({ length: start }, (_, index) => [index, index]);
    const rows = first.length - start - end;
    const columns = second.length - start - end;
    if (rows && columns && rows * columns <= MAX_COMPARISONS) {
        const width = columns + 1;
        const best = new Float32Array((rows + 1) * width);
        const scores = new Float32Array(rows * columns);
        for (let i = rows - 1; i >= 0; i--) {
            for (let j = columns - 1; j >= 0; j--) {
                const value = score(first[start + i], second[start + j]);
                scores[i * columns + j] = value;
                best[i * width + j] = Math.max(
                    best[(i + 1) * width + j], best[i * width + j + 1], value ? value + best[(i + 1) * width + j + 1] : 0
                );
            }
        }
        for (let i = 0, j = 0; i < rows && j < columns;) {
            const value = scores[i * columns + j];
            const current = best[i * width + j];
            if (value && Math.fround(value + best[(i + 1) * width + j + 1]) === current) {
                pairs.push([start + i, start + j]);
                i += 1;
                j += 1;
            } else if (best[(i + 1) * width + j] === current) i += 1;
            else j += 1;
        }
    }
    for (let index = end; index > 0; index--) pairs.push([first.length - index, second.length - index]);
    return pairs;
}

/** Calls `onGap(oldFrom, oldTo, newFrom, newTo)` and `onPair(old, new)` in document order. */
function walk(pairs, oldLength, newLength, onGap, onPair) {
    let [oldNext, newNext] = [0, 0];
    [...pairs, [oldLength, newLength]].forEach(([oldIndex, newIndex]) => {
        if (oldIndex > oldNext || newIndex > newNext) onGap(oldNext, oldIndex, newNext, newIndex);
        if (oldIndex < oldLength && newIndex < newLength) onPair(oldIndex, newIndex);
        [oldNext, newNext] = [oldIndex + 1, newIndex + 1];
    });
}

/** Words, spaces and images of `root`, with the formatting around each. */
function readTokens(root) {
    const tokens = [];
    const visit = (node, format) => {
        if (node.nodeType === 3) {
            const inPre = Boolean(node.parentNode.closest('pre'));
            (node.data.match(WORDS) || []).forEach((text) => {
                const blank = isBlank(text);
                tokens.push({ node, text, blank, format: blank ? '' : format, key: blank && !inPre ? ' ' : text });
            });
        } else if (node.nodeType === 1) {
            if (/^(IMG|BR|IFRAME|VIDEO|I)$/.test(node.tagName) && !node.textContent) {
                tokens.push({ node, format, blank: false, key: node.outerHTML });
                return;
            }
            const own = isBlock(node) ? '' : `<${node.tagName} ${node.getAttribute('href') || ''} ${node.className}>`;
            node.childNodes.forEach((child) => visit(child, format + own));
        }
    };
    root.childNodes.forEach((child) => visit(child, ''));
    return tokens;
}

function similarity(first, second) {
    const counts = new Map();
    first.forEach((key) => counts.set(key, (counts.get(key) || 0) + 1));
    let shared = 0;
    second.forEach((key) => {
        const left = counts.get(key);
        if (left) {
            shared += 1;
            counts.set(key, left - 1);
        }
    });
    return first.length + second.length ? (2 * shared) / (first.length + second.length) : 0;
}

/** Marks a whole block, and its text for readers who do not see the class. */
function markBlock(element, isAdded, counter) {
    counter.mark(element).classList.add(isAdded ? ADDED : REMOVED);
    const texts = [];
    const visit = (node) => (node.nodeType === 3 ? texts.push(node) : node.childNodes.forEach(visit));
    visit(element);
    texts.filter((text) => !isBlank(text.data)).forEach((text) => {
        const wrapper = element.ownerDocument.createElement(isAdded ? 'ins' : 'del');
        text.replaceWith(wrapper);
        wrapper.appendChild(text);
    });
    if (!isAdded) [element, ...element.querySelectorAll('[id]')].forEach((node) => node.removeAttribute('id'));
    return element;
}

/** Compares the text of two blocks word by word and marks it in `current`. */
function compareText(old, current, counter) {
    const owner = current.ownerDocument;
    const before = readTokens(old);
    const after = readTokens(current);
    const isSame = (first, second) => first.key === second.key;
    const pairs = align(before, after, isSame, (first, second) => {
        if (!isSame(first, second)) return 0;
        return first.blank ? 0.1 : 1;
    }).filter(([oldIndex, newIndex], index, all) => {
        // A space alone between two changes would split them for no reason.
        if (!before[oldIndex].blank) return true;
        const [previous, next] = [all[index - 1] || [-1, -1], all[index + 1] || [before.length, after.length]];
        const afterChange = previous[0] !== oldIndex - 1 || previous[1] !== newIndex - 1;
        const beforeChange = next[0] !== oldIndex + 1 || next[1] !== newIndex + 1;
        return !(afterChange && beforeChange);
    });

    const pieces = new Map(); // text node of `current` → what replaces it
    const put = (node, piece) => pieces.set(node, [...(pieces.get(node) || []), piece]);
    const wrap = (tag, tokens) => {
        const element = counter.mark(owner.createElement(tag));
        tokens.forEach((token) => element.append(token.text === undefined ? owner.importNode(token.node, true) : token.text));
        return element;
    };
    const place = (token, piece) => {
        if (!token) current.append(piece);
        else if (token.text === undefined) token.node.before(piece);
        else put(token.node, piece);
    };

    walk(pairs, before.length, after.length, (oldFrom, oldTo, newFrom, newTo) => {
        const removed = before.slice(oldFrom, oldTo);
        const added = after.slice(newFrom, newTo);
        if (removed.some(({ blank }) => !blank)) {
            const previous = after[newFrom - 1];
            const staysWithPrevious = previous?.text !== undefined && (!after[newFrom] || previous.format === removed[0].format);
            place(staysWithPrevious ? previous : after[newFrom], wrap('del', removed));
        }
        let index = 0;
        while (index < added.length) {
            const { node, text } = added[index];
            const sameNode = [];
            while (index < added.length && added[index].node === node) sameNode.push(added[index++]);
            if (text === undefined) {
                const element = counter.mark(owner.createElement('ins'));
                node.replaceWith(element);
                element.appendChild(node);
            } else if (sameNode.every(({ blank }) => blank)) sameNode.forEach((token) => put(node, token.text));
            else put(node, wrap('ins', sameNode));
        }
    }, (oldIndex, newIndex) => {
        const { node, text, blank, format } = after[newIndex];
        if (blank || before[oldIndex].format === format) {
            if (!blank) counter.unchanged();
            if (text !== undefined) put(node, text);
            return;
        }
        if (text === undefined) return;
        const element = counter.mark(owner.createElement('span'));
        element.className = FORMAT;
        element.append(text);
        put(node, element);
    });
    pieces.forEach((parts, node) => node.replaceWith(...parts));
}

/** Child blocks of `parent`. Text directly beside blocks is wrapped, so it can be compared as one. */
function readUnits(parent) {
    const units = [];
    let run = [];
    const flush = () => {
        if (run.some((node) => node.nodeType === 1 || !isBlank(node.textContent))) {
            const wrapper = parent.ownerDocument.createElement('span');
            run[0].before(wrapper);
            wrapper.append(...run);
            units.push(wrapper);
        }
        run = [];
    };
    Array.from(parent.childNodes).forEach((node) => {
        if (node.nodeType === 8) return;
        if (!isBlock(node)) {
            run.push(node);
            return;
        }
        flush();
        units.push(node);
    });
    flush();
    return units.map((element) => {
        const words = readTokens(element).filter(({ blank }) => !blank).map(({ key }) => key);
        return { element, words, key: blockKey(element) };
    });
}

const kindOf = ({ tagName }) => {
    if (/^H[1-6]$/.test(tagName)) return 'heading';
    return /^[OU]L$/.test(tagName) ? 'list' : tagName;
};

function compareBlocks(oldParent, parent, counter, isTopLevel) {
    const before = readUnits(oldParent);
    const after = readUnits(parent);
    const isSame = (first, second) => first.key === second.key;
    const isRow = parent.tagName === 'TR' && before.length === after.length;
    const pairs = isRow ? before.map((_, index) => [index, index]) : align(before, after, isSame, (first, second) => {
        if (isSame(first, second)) return 2;
        if (kindOf(first.element) !== kindOf(second.element)) return 0;
        const value = similarity(first.words, second.words);
        return value < MIN_SIMILARITY ? 0 : value;
    });
    const remove = (unit, next) => {
        const element = markBlock(parent.ownerDocument.importNode(unit.element, true), false, counter);
        if (next) next.element.before(element);
        else parent.append(element);
    };

    walk(pairs, before.length, after.length, (oldFrom, oldTo, newFrom, newTo) => {
        before.slice(oldFrom, oldTo).forEach((unit) => remove(unit, after[newFrom]));
        after.slice(newFrom, newTo).forEach(({ element }) => markBlock(element, true, counter));
    }, (oldIndex, newIndex) => {
        const [old, current] = [before[oldIndex], after[newIndex]];
        if (isSame(old, current)) {
            counter.unchanged();
            return;
        }
        // Words cannot be marked reliably in markup the editor does not know: show both versions.
        if (isTopLevel && !(isEditableBlock(old.element) && isEditableBlock(current.element))) {
            remove(old, current);
            markBlock(current.element, true, counter);
            return;
        }
        if (old.element.tagName !== current.element.tagName || old.element.className !== current.element.className) {
            counter.mark(current.element).classList.add(FORMAT);
        }
        const hasBlocks = [old.element, current.element].some((element) => Array.from(element.children).some(isBlock));
        if (hasBlocks) compareBlocks(old.element, current.element, counter, false);
        else compareText(old.element, current.element, counter);
        if (current.element.tagName !== 'SPAN') counter.unchanged();
    });
}

function parse(html) {
    const { body } = document.implementation.createHTMLDocument('');
    body.innerHTML = html;
    return body;
}

/** `{ title, html }` of two versions → `{ title, html, count }` with the changes marked; `title` is HTML too. */
export function compareDocuments(old, current) {
    const counter = createCounter();
    const [oldTitle, title] = [old, current].map((version) => {
        const element = parse('<h2></h2>').firstChild;
        element.textContent = (version.title || '').trim();
        return element;
    });
    compareText(oldTitle, title, counter);
    counter.unchanged();
    const [oldRoot, root] = [old, current].map((version) => parse(normalize(version.html)).firstChild);
    compareBlocks(oldRoot, root, counter, true);
    return { title: title.innerHTML, html: root.outerHTML, count: counter.count };
}
