import { Node, Mark, Extension, getSchema } from '@tiptap/core';
import { DOMParser as ProseMirrorParser, DOMSerializer } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table';

/**
 * Converts documentation HTML to what the editor can edit, and back.
 *
 * Every top-level block is sent through the editor's schema and back. A block
 * that does not come out the same is kept verbatim as an "HTML block", so
 * opening and saving a page never drops content the editor cannot represent.
 */

export const ADMONITION_KINDS = [['tip', 'Tip'], ['note', 'Note'], ['important', 'Important'], ['info', 'Info']];
export const TABLE_CLASS = 'table table-sm text-start';

const RAW = 'data-raw-html';
const IMAGE = 'data-doc-image';
const SPACER = 'data-doc-spacer';
const IMAGE_ATTRIBUTES = ['src', 'alt', 'title', 'class', 'style', 'width', 'height'];
// Markers docutils adds that carry no styling or meaning on the portal.
const IGNORED_CLASSES = ['reference', 'external', 'internal', 'image-reference', 'first', 'last', 'simple', 'arabic',
    'literal-block', 'literal', 'docutils', 'headerlink'];
const RENAMED_TAGS = { CITE: 'em', B: 'strong', I: 'em', TT: 'code' };
const BLOCK_TAGS = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DETAILS|DIV|DL|FIGURE|H[1-6]|HR|OL|P|PRE|SECTION|TABLE|UL|VIDEO|IFRAME)$/;

const isBlank = (node) => node.nodeType === 8 || (node.nodeType === 3 && !node.textContent.trim());
const meaningful = (element) => Array.from(element.childNodes).filter((node) => !isBlank(node));
const isElement = (node, tag) => node?.nodeType === 1 && node.tagName === tag;

function parseHtml(html) {
    const parsed = document.implementation.createHTMLDocument('');
    parsed.body.innerHTML = html || '';
    return parsed.body;
}

function rename(element, tag) {
    const renamed = element.ownerDocument.createElement(tag);
    while (element.firstChild) renamed.appendChild(element.firstChild);
    element.replaceWith(renamed);
}

function unwrap(element) {
    element.replaceWith(...Array.from(element.childNodes));
}

/** `<li><p>text</p></li>` and `<li>text</li>` are the same list item; use the short form. */
function unwrapLoneParagraph(container) {
    const children = meaningful(container);
    const lists = children.slice(1).every((child) => isElement(child, 'UL') || isElement(child, 'OL'));
    if (isElement(children[0], 'P') && !children[0].attributes.length && lists) unwrap(children[0]);
}

/** Simplifies markup in place without changing how it is displayed. */
function simplify(root) {
    root.querySelectorAll('*').forEach((element) => {
        IGNORED_CLASSES.forEach((name) => element.classList.remove(name));
        if (!element.classList.length) element.removeAttribute('class');
        if (element.tagName === 'COLGROUP') element.remove();
    });
    root.querySelectorAll('cite, b, i, tt').forEach((element) => {
        if (!element.attributes.length) rename(element, RENAMED_TAGS[element.tagName]);
    });
    root.querySelectorAll('li, td, th').forEach(unwrapLoneParagraph);
    return root;
}

/** Text form used to decide whether two blocks are equivalent. */
function fingerprint(node, inPre = false) {
    if (node.nodeType === 8) return '';
    if (node.nodeType === 3) return inPre ? node.textContent : node.textContent.replace(/[ \t\r\n]+/g, ' ');
    if (node.tagName === 'PRE') {
        const code = meaningful(node);
        // A highlighted block is displayed as plain text by the portal.
        const owner = code.length === 1 && isElement(code[0], 'CODE') ? code[0] : node;
        return `<pre ${owner.getAttribute('class') || ''}>${node.textContent.replace(/^\n|\n+$/g, '')}</pre>`;
    }
    const attributes = Array.from(node.attributes)
        .map(({ name, value }) => `${name}=${name === 'style' ? value.replace(/\s+|;\s*$/g, '') : value.trim()}`)
        .sort().join('|');
    const tag = node.tagName.toLowerCase();
    let content = Array.from(node.childNodes).map((child) => fingerprint(child)).join('');
    if (BLOCK_TAGS.test(node.tagName) || /^(LI|TD|TH|TR|THEAD|TBODY)$/.test(node.tagName)) content = content.trim();
    return `<${tag} ${attributes}>${content}</${tag}>`;
}

const tidy = (text) => text.replace(/ +(<\/?(?:p|div|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|pre)\b)/g, '$1')
    .replace(/(<\/?(?:p|div|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|pre)\b[^>]*>) +/g, '$1');

export const equivalent = (first, second) => {
    const [a, b] = [first, second].map((html) => {
        const root = simplify(parseHtml(html));
        return tidy(Array.from(root.childNodes).map((node) => fingerprint(node)).join('').trim());
    });
    return a === b;
};

/** Attributes of an image that stands on its own, or null when `node` is something else. */
function readImage(node) {
    let img = node;
    const found = { wrap: '', link: '', caption: '' };
    if (isElement(node, 'P') || (isElement(node, 'DIV') && node.classList.contains('figure'))) {
        const children = meaningful(node);
        found.wrap = isElement(node, 'P') ? 'p' : 'figure';
        if (found.wrap === 'figure' && isElement(children[1], 'P') && children[1].classList.contains('caption')) {
            found.caption = children.pop().textContent.trim();
        }
        if (children.length !== 1) return null;
        [img] = children;
    }
    if (isElement(img, 'A')) {
        found.link = img.getAttribute('href') || '';
        const children = meaningful(img);
        if (children.length !== 1) return null;
        [img] = children;
    }
    if (!isElement(img, 'IMG')) return null;
    IMAGE_ATTRIBUTES.forEach((name) => { found[name] = img.getAttribute(name) || ''; });
    return found;
}

function imageElement(owner, values) {
    const img = owner.createElement('img');
    IMAGE_ATTRIBUTES.forEach((name) => { if (values[name]) img.setAttribute(name, values[name]); });
    if (!values.alt) img.setAttribute('alt', '');
    let element = img;
    if (values.link) {
        element = owner.createElement('a');
        element.setAttribute('href', values.link);
        element.appendChild(img);
    }
    if (!values.wrap && !values.caption) return element;
    const figure = values.wrap === 'figure' || values.caption;
    const wrapper = owner.createElement(figure ? 'div' : 'p');
    if (figure) wrapper.className = 'figure';
    wrapper.appendChild(element);
    if (values.caption) {
        const caption = owner.createElement('p');
        caption.className = 'caption';
        caption.textContent = values.caption;
        wrapper.appendChild(caption);
    }
    return wrapper;
}

function marker(owner, name, value) {
    const element = owner.createElement('div');
    element.setAttribute(name, value);
    return element;
}

const isSpacer = (node) => isElement(node, 'DIV') && node.classList.contains('line-block') && !node.textContent.trim();

/** Rewrites one stored block into the markup the editor schema parses. */
function encodeBlock(block) {
    const owner = block.ownerDocument;
    const holder = owner.createElement('div');
    holder.appendChild(block.cloneNode(true));
    simplify(holder);
    // Outermost first, so a figure is read whole before its own image is looked at.
    [...holder.querySelectorAll('div.figure, p, a, img')].forEach((element) => {
        if (!holder.contains(element) || element.closest('td, th')) return;
        const parentIsBlock = element.parentNode === holder || /^(DIV|LI|BLOCKQUOTE)$/.test(element.parentNode.tagName);
        const image = parentIsBlock && readImage(element);
        if (image) element.replaceWith(marker(owner, IMAGE, JSON.stringify(image)));
    });
    [...holder.querySelectorAll('div.line-block')].filter(isSpacer).forEach((element) => {
        element.replaceWith(marker(owner, SPACER, 'true'));
    });
    holder.querySelectorAll('pre[class^="language-"]').forEach((pre) => {
        const code = owner.createElement('code');
        code.className = pre.className;
        code.append(...Array.from(pre.childNodes));
        pre.removeAttribute('class');
        pre.appendChild(code);
    });
    holder.querySelectorAll('table').forEach((table) => {
        const wrapper = table.parentNode;
        if (isElement(wrapper, 'DIV') && wrapper !== holder && wrapper.className === 'table-responsive') {
            table.setAttribute('data-responsive', 'true');
            unwrap(wrapper);
        }
        ['thead', 'tbody'].forEach((name) => {
            const section = table.querySelector(name);
            if (section) table.setAttribute(`data-${name}`, section.className);
        });
    });
    return holder.innerHTML;
}

/** Editor HTML → stored blocks. The inverse of `encodeBlock`, for a whole document. */
export function decodeEditorHtml(editorHtml) {
    const root = parseHtml(editorHtml);
    const owner = root.ownerDocument;
    root.querySelectorAll(`[${IMAGE}]`).forEach((element) => {
        element.replaceWith(imageElement(owner, JSON.parse(element.getAttribute(IMAGE))));
    });
    root.querySelectorAll(`[${SPACER}]`).forEach((element) => {
        const spacer = parseHtml('<div class="line-block"><div class="line"><br></div></div>').firstChild;
        element.replaceWith(owner.importNode(spacer, true));
    });
    root.querySelectorAll('table').forEach((table) => {
        const rows = Array.from(table.querySelectorAll('tr'));
        const isHeader = (row) => Array.from(row.children).every((cell) => cell.tagName === 'TH');
        const firstBody = rows.findIndex((row) => !isHeader(row));
        const headerRows = firstBody < 0 ? rows : rows.slice(0, firstBody);
        const bodyRows = firstBody < 0 ? [] : rows.slice(firstBody);
        const attributes = { thead: table.getAttribute('data-thead'), tbody: table.getAttribute('data-tbody') };
        const responsive = table.hasAttribute('data-responsive');
        ['data-thead', 'data-tbody', 'data-responsive'].forEach((name) => table.removeAttribute(name));
        table.replaceChildren();
        [['thead', headerRows], ['tbody', bodyRows]].forEach(([name, sectionRows]) => {
            if (!sectionRows.length) return;
            const section = owner.createElement(name);
            if (attributes[name]) section.className = attributes[name];
            section.append(...sectionRows);
            table.appendChild(section);
        });
        if (responsive) {
            const wrapper = owner.createElement('div');
            wrapper.className = 'table-responsive';
            table.replaceWith(wrapper);
            wrapper.appendChild(table);
        }
    });
    // The portal reads code blocks as the text directly inside <pre>.
    root.querySelectorAll('pre > code').forEach((code) => {
        if (code.className) code.parentNode.className = code.className;
        unwrap(code);
    });
    simplify(root);
    // The editor keeps an empty line at the end to type in.
    while (isElement(root.lastChild, 'P') && !root.lastChild.childNodes.length) root.lastChild.remove();
    // Last, so nothing above touches HTML that has to stay as it is.
    root.querySelectorAll(`[${RAW}]`).forEach((element) => {
        element.replaceWith(...Array.from(parseHtml(element.getAttribute(RAW)).childNodes)
            .map((node) => owner.importNode(node, true)));
    });
    return root.innerHTML;
}

const attribute = (name) => {return {
    default: null,
    parseHTML: (element) => element.getAttribute(name),
    renderHTML: (attributes) => (attributes[name] ? { [name]: attributes[name] } : {}),
};};

/** Attributes that must survive on nodes whose own extension ignores them. */
const PreservedAttributes = Extension.create({
    name: 'preservedAttributes',
    addGlobalAttributes() {
        return [
            { types: ['heading', 'admonition'], attributes: { id: attribute('id') } },
            { types: ['table'], attributes: {
                class: attribute('class'), 'data-thead': attribute('data-thead'), 'data-tbody': attribute('data-tbody'),
                'data-responsive': attribute('data-responsive'),
            } },
            { types: ['tableCell', 'tableHeader'], attributes: { class: attribute('class'), style: attribute('style') } },
        ];
    },
});

/** The table of contents reads headings as plain text, directly below the page root. */
const TOP_LEVEL = 'block | heading';

const Document = Node.create({ name: 'doc', topNode: true, content: `(${TOP_LEVEL})+` });

const DocumentTable = Table.extend({
    renderHTML({ HTMLAttributes }) {
        // The stock table adds its own column widths.
        return ['table', { ...HTMLAttributes, style: null }, ['tbody', 0]];
    },
});

export const Admonition = Node.create({
    name: 'admonition',
    group: 'block',
    content: 'admonitionTitle block+',
    defining: true,
    isolating: true,
    addAttributes() {
        return { class: { ...attribute('class'), default: 'admonition tip' } };
    },
    parseHTML() { return [{ tag: 'div.admonition' }]; },
    renderHTML({ HTMLAttributes }) { return ['div', HTMLAttributes, 0]; },
});

export const AdmonitionTitle = Node.create({
    name: 'admonitionTitle',
    content: 'text*',
    marks: '',
    defining: true,
    parseHTML() { return [{ tag: 'p.admonition-title', priority: 100 }]; },
    renderHTML() { return ['p', { class: 'admonition-title' }, 0]; },
});

const UnderlineSpan = Mark.create({
    name: 'underlineSpan',
    parseHTML() { return [{ tag: 'span.underline' }]; },
    renderHTML() { return ['span', { class: 'underline' }, 0]; },
});

/** Atom blocks hold their data in one attribute, see `encodeBlock`. */
export const RawHtml = Node.create({
    name: 'rawHtml',
    group: 'block',
    atom: true,
    addAttributes() {
        return { html: { default: '', parseHTML: (element) => element.getAttribute(RAW),
            renderHTML: ({ html }) => {return { [RAW]: html };} } };
    },
    parseHTML() { return [{ tag: `div[${RAW}]` }]; },
    renderHTML({ HTMLAttributes }) { return ['div', HTMLAttributes]; },
});

export const DocumentImage = Node.create({
    name: 'documentImage',
    group: 'block',
    atom: true,
    draggable: true,
    addAttributes() {
        return { values: { default: {}, parseHTML: (element) => JSON.parse(element.getAttribute(IMAGE)),
            renderHTML: ({ values }) => {return { [IMAGE]: JSON.stringify(values) };} } };
    },
    parseHTML() { return [{ tag: `div[${IMAGE}]` }]; },
    renderHTML({ HTMLAttributes }) { return ['div', HTMLAttributes]; },
});

const Spacer = Node.create({
    name: 'spacer',
    group: 'block',
    atom: true,
    parseHTML() { return [{ tag: `div[${SPACER}]` }]; },
    renderHTML() { return ['div', { [SPACER]: 'true' }]; },
});

const Heading = Node.create({
    name: 'heading',
    content: 'text*',
    marks: '',
    defining: true,
    addAttributes() {
        return { level: { default: 3, rendered: false } };
    },
    parseHTML() { return [1, 2, 3, 4, 5, 6].map((level) => {return { tag: `h${level}`, attrs: { level } };}); },
    renderHTML({ node, HTMLAttributes }) { return [`h${node.attrs.level}`, HTMLAttributes, 0]; },
    addCommands() {
        return {
            toggleHeading: (attributes) => ({ commands }) => commands.toggleNode(this.name, 'paragraph', attributes),
        };
    },
});

// Unlike the stock mark, code can be combined with bold, italic and links.
const InlineCode = Mark.create({
    name: 'code',
    code: true,
    parseHTML() { return [{ tag: 'code' }]; },
    renderHTML() { return ['code', 0]; },
    addCommands() {
        return { toggleCode: () => ({ commands }) => commands.toggleMark(this.name) };
    },
});

const DOCUMENT_NODES = [
    Heading, InlineCode, UnderlineSpan, PreservedAttributes, Admonition, AdmonitionTitle, Spacer,
    DocumentTable.configure({ resizable: false }), TableRow, TableHeader, TableCell,
];

/** `nodes` lets the editor supply the same nodes with interactive views. */
export function buildExtensions(nodes = {}) {
    return [
        Document,
        StarterKit.configure({
            document: false,
            heading: false,
            strike: false,
            underline: false,
            code: false,
            link: { openOnClick: false, autolink: true, defaultProtocol: 'https', HTMLAttributes: { target: null, rel: null } },
        }),
        ...DOCUMENT_NODES,
        nodes.rawHtml || RawHtml,
        nodes.documentImage || DocumentImage,
    ];
}

let cachedSchema;
function roundTrip(encoded) {
    cachedSchema = cachedSchema || getSchema(buildExtensions());
    const parsed = ProseMirrorParser.fromSchema(cachedSchema).parse(parseHtml(encoded));
    const holder = document.createElement('div');
    holder.appendChild(DOMSerializer.fromSchema(cachedSchema).serializeFragment(parsed.content, { document }));
    return decodeEditorHtml(holder.innerHTML);
}

const isStandalone = (node) => node.nodeType === 1 && Boolean(BLOCK_TAGS.test(node.tagName) || readImage(node));

/** Whether the editor can represent a top-level block, rather than keep it as an HTML block. */
export const isEditableBlock = (node) => isStandalone(node) && equivalent(roundTrip(encodeBlock(node)), node.outerHTML);

/** Same for blocks that display the same. */
export const blockKey = (node) => tidy(fingerprint(node));

/** The element whose children are the document's blocks, and the class to store it with. */
function findRoot(html) {
    const body = parseHtml(html);
    const children = meaningful(body);
    const only = children.length === 1 && isElement(children[0], 'DIV') ? children[0] : null;
    const isContainer = only && (!only.attributes.length || /^(rst|html|md)-container$/.test(only.className));
    return isContainer ? { root: only, className: only.className } : { root: body, className: '' };
}

/** Stored HTML → { html: editor content, className: container class, raw: blocks kept as HTML }. */
export function toEditor(html) {
    const { root, className } = findRoot(html);
    const raw = [];
    const encoded = [];
    let inline = [];
    const keep = (markup) => {
        raw.push(markup);
        encoded.push(marker(root.ownerDocument, RAW, markup).outerHTML);
    };
    const flush = () => {
        const holder = root.ownerDocument.createElement('div');
        holder.append(...inline.map((node) => node.cloneNode(true)));
        const markup = holder.innerHTML.trim();
        if (markup) keep(markup);
        inline = [];
    };
    Array.from(root.childNodes).forEach((node) => {
        if (node.nodeType === 8) return;
        if (!isStandalone(node)) {
            inline.push(node);
            return;
        }
        flush();
        if (isEditableBlock(node)) encoded.push(encodeBlock(node));
        else keep(node.outerHTML);
    });
    flush();
    return { html: encoded.join('') || '<p></p>', className, raw };
}

/**
 * Editor HTML → stored HTML: always one container element, which the table of contents requires.
 * `md-container` has the documentation blocks' styles but leaves headings and lists as Markdown shows them.
 */
export function toStored(editorHtml, className) {
    return `<div class="${className || 'md-container'}">${decodeEditorHtml(editorHtml)}</div>`;
}

/** Stored HTML as the editor would save it without any change. */
export function normalize(html) {
    const opened = toEditor(html);
    return toStored(opened.html, opened.className);
}

export const admonitionKind = (className = '') => (ADMONITION_KINDS.find(([kind]) => className.split(' ').includes(kind)) || ['note'])[0];

/** Schema content for a new table: one header row in the portal's table style. */
export function emptyTable(rows = 3, columns = 3) {
    const cells = (type) => Array.from({ length: columns }, () => {return { type, content: [{ type: 'paragraph' }] };});
    return {
        type: 'table',
        attrs: { class: TABLE_CLASS, 'data-responsive': 'true', 'data-thead': 'thead-smaht', 'data-tbody': 'table-border-inner' },
        content: Array.from({ length: rows }, (_, row) => {return { type: 'tableRow', content: cells(row ? 'tableCell' : 'tableHeader') };}),
    };
}
