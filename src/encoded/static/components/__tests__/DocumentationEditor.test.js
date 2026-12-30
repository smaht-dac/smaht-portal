/* global jest, describe, it, expect, beforeAll, afterAll, beforeEach */
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util/ajax', () => ({ load: jest.fn() }));
// Ships ESM only; the table of contents uses it to look up elements.
jest.mock('d3', () => ({ select: (selector) => ({ node: () => global.document.querySelector(selector) }) }));
jest.mock('../static-pages/placeholders', () => ({ replaceString: (content) => content }));
// TipTap's Markdown parser ships ESM only; Jest here runs CommonJS, so use its UMD build.
jest.mock('marked', () => jest.requireActual('../../../../../node_modules/marked/lib/marked.umd.js'));
// Stands in for the lazily loaded editor: two buttons that change the text or fail an upload.
jest.mock('documentation-editor', () => ({
    __esModule: true,
    compareDocuments: (...versions) => jest.requireActual('../static-pages/components/DocumentationEditor/compareDocuments').compareDocuments(...versions),
    default: function MockEditor({ html, onReady, onChange, onError }) {
        // eslint-disable-next-line global-require
        require('react').useEffect(() => onReady(html), []);
        return (
            <div>
                <button type="button" id="type" onClick={() => onChange('<div class="rst-container"><h3>First</h3><h3>Added</h3></div>')} />
                <button type="button" id="undo" onClick={() => onChange(html)} />
                <button type="button" id="fail" onClick={() => onError(new Error('Use a PNG, JPEG or GIF image.'))} />
            </div>
        );
    },
}), { virtual: true });

const previous = {};
let dom;
let ajax;
let JWT;
beforeAll(() => {
    dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/docs/', pretendToBeVisual: true });
    const globals = {
        window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true,
        requestAnimationFrame: (callback) => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout,
    };
    ['DOMParser', 'MutationObserver', 'Node', 'Element', 'HTMLElement', 'getComputedStyle', 'getSelection', 'innerHeight'].forEach((name) => {
        globals[name] = dom.window[name];
    });
    dom.window.scrollTo = () => {};
    dom.window.Range.prototype.getClientRects = () => [];
    dom.window.Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
    Object.entries(globals).forEach(([name, value]) => {
        previous[name] = Object.getOwnPropertyDescriptor(global, name);
        Object.defineProperty(global, name, { value, configurable: true, writable: true });
    });
    // Loaded here because parts of it check for a browser as they load.
    // eslint-disable-next-line global-require
    ({ ajax, JWT } = require('@hms-dbmi-bgm/shared-portal-components/es/components/util'));
});
afterAll(() => {
    Object.entries(previous).forEach(([name, descriptor]) => {
        if (descriptor) Object.defineProperty(global, name, descriptor);
        else delete global[name];
    });
});
beforeEach(() => ajax.load.mockReset());

const DIR = '../static-pages/components/DocumentationEditor';
/* eslint-disable global-require */
const model = () => require(`${DIR}/documentModel`);
const data = () => require(`${DIR}/sectionData`);
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => { setTimeout(resolve, 0); }); });

/** Answers requests from `routes`: { 'GET /path': response or function of the sent data }. */
function serve(routes) {
    ajax.load.mockImplementation((url, onSuccess, method, onError, sent) => {
        const [path, query = ''] = url.split('?');
        const key = `${method} ${path}${query.includes('frame=raw') ? '#raw' : ''}`;
        if (!(key in routes)) {
            onError({ description: `No route ${key}` });
            return;
        }
        onSuccess(typeof routes[key] === 'function' ? routes[key](sent && JSON.parse(sent)) : routes[key]);
    });
}

describe('documentation HTML', () => {
    // Markup as produced by docutils, python-markdown and the raw HTML of the current pages.
    const EDITABLE = {
        heading: '<h2>Getting Started</h2>',
        'heading with an anchor': '<h3 id="requesting-access">Requesting Access</h3>',
        'inline styles': '<p>Use <strong>bold</strong>, <em>italic</em>, <cite>names</cite> and <code>--flag &lt;x&gt;</code>.</p>',
        link: '<p>See <a class="reference external" href="https://x.org" rel="noopener noreferrer" target="_blank">x</a> or <a href="/docs/access">docs</a>.</p>',
        'nested list': '<ul class="simple"><li>One<ul><li>Two</li></ul></li><li><p class="first">Three</p></li></ul>',
        'numbered list': '<ol class="arabic simple"><li>Open <em>Okta</em></li><li>Verify</li></ol>',
        admonition: '<div class="admonition tip"><p class="first admonition-title">Tip</p><p>Text</p><ul class="last simple"><li>Item</li></ul></div>',
        'admonition with its own title': '<div class="admonition-portal-access tip admonition" id="portal-access"><p class="first admonition-title">Portal Access</p><p class="last">Text</p></div>',
        'code block': '<pre class="literal-block">pip install x\n  --flag</pre>',
        'Markdown code block': '<pre><code class="language-bash">ls -l\n</code></pre>',
        image: '<img alt="Logo" class="grey-border" src="/static/img/docs/logo.png">',
        'linked image': '<a class="reference external image-reference" href="/static/img/a.png"><img alt="A" src="/static/img/a.png"></a>',
        figure: '<div class="figure"><img alt="Login" src="/static/img/login.png"><p class="caption">Login page</p></div>',
        spacer: '<div class="line-block"><div class="line"><br></div></div>',
        'Markdown table': '<table><thead><tr><th style="text-align: left;">A</th></tr></thead><tbody><tr><td style="text-align: left;">1</td></tr></tbody></table>',
        'portal table': '<div class="table-responsive"><table class="table table-sm text-start"><thead class="thead-smaht"><tr><th>ID</th></tr></thead><tbody class="table-border-inner"><tr><td class="font-monospace">ST001</td></tr></tbody></table></div>',
    };
    const KEPT_AS_HTML = {
        callout: '<div class="callout data-available mb-3"><span class="callout-text"><b>Update</b>: see <a href="#x">below</a>.</span></div>',
        'navigation cards': '<div class="static-page-top-navigation-container"><a class="nav-link" href="#a"><i class="icon icon-globe fas"></i></a></div>',
        'text with an icon': '<p class="text-with-icon"><strong>Recommended</strong> <img alt="Okta" src="/o.png" style="height: 25px"></p>',
        'table with a caption': '<table><caption>(A)</caption><tbody><tr><td>1</td></tr></tbody></table>',
        'styled heading': '<h3>Plain <em>and italic</em></h3>',
        'figure with styled caption': '<figure><img alt="" src="/a.png"><figcaption><span class="fw-bold">(a)</span> Text</figcaption></figure>',
        'loose text': 'Loose <span class="text-success">*</span> text',
        video: '<iframe src="https://www.youtube.com/embed/x"></iframe>',
    };

    it.each(Object.entries(EDITABLE))('edits and keeps: %s', (_, html) => {
        const { toEditor, toStored, equivalent } = model();
        const opened = toEditor(`<div class="rst-container">${html}</div>`);
        expect(opened.raw).toEqual([]);
        expect(equivalent(toStored(opened.html, opened.className), `<div class="rst-container">${html}</div>`)).toBe(true);
    });

    it.each(Object.entries(KEPT_AS_HTML))('keeps unchanged as an HTML block: %s', (_, html) => {
        const { toEditor, toStored } = model();
        const opened = toEditor(`<div class="rst-container"><p>Before</p>${html}<p>After</p></div>`);
        expect(opened.raw).toHaveLength(1);
        expect(toStored(opened.html, opened.className)).toBe(`<div class="rst-container"><p>Before</p>${html}<p>After</p></div>`);
    });

    it('gives every document one container, as the table of contents requires', () => {
        const { toEditor, toStored } = model();
        const markdown = toEditor('<div><h4>Title</h4><p>Text</p></div>');
        expect(toStored(markdown.html, markdown.className)).toBe('<div class="md-container"><h4>Title</h4><p>Text</p></div>');
        const single = toEditor('<p>Only</p>');
        expect(toStored(single.html, single.className)).toBe('<div class="md-container"><p>Only</p></div>');
    });

    it('stores code directly inside <pre>, where the portal looks for it', () => {
        const { toStored } = model();
        expect(toStored('<pre><code>a &lt; b</code></pre>', 'rst-container')).toBe('<div class="rst-container"><pre>a &lt; b</pre></div>');
    });
});

describe('comparing two versions', () => {
    const wrap = (html) => `<div class="rst-container">${html}</div>`;
    const compare = (before, after, titles = ['', '']) => {
        const { compareDocuments } = require(`${DIR}/compareDocuments`);
        const result = compareDocuments({ title: titles[0], html: wrap(before) }, { title: titles[1], html: wrap(after) });
        const html = result.html.replace(/^<div class="rst-container">|<\/div>$/g, '').replace(/documentation-diff-/g, '');
        return { ...result, html: html.replace(/ data-change="\d+"/g, ''), numbered: html };
    };

    it.each([
        ['words', '<p>Submit your data via Excel as described.</p>', '<p>Submit your data with the submission tool as described.</p>',
            '<p>Submit your data <del>via Excel</del><ins>with the submission tool</ins> as described.</p>', 1],
        ['an added word', '<p>Submit your data now.</p>', '<p>Submit all your data now.</p>', '<p>Submit <ins>all </ins>your data now.</p>', 1],
        ['formatting', '<p>See the <a href="/a">page</a> now.</p>', '<p>See the <a href="/b">page</a> <strong>now</strong>.</p>',
            '<p>See the <a href="/b"><span class="format">page</span></a> <strong><span class="format">now</span></strong>.</p>', 1],
        ['heading level', '<h3>Title</h3>', '<h4>Title</h4>', '<h4 class="format">Title</h4>', 1],
        ['paragraphs', '<p>First one.</p><p>Gone away.</p>', '<p>First one.</p><p>Something entirely new</p>',
            '<p>First one.</p><p class="removed"><del>Gone away.</del></p><p class="added"><ins>Something entirely new</ins></p>', 1],
        ['list items', '<ul><li>One item</li><li>Two apples</li></ul>', '<ul><li>One item</li><li>Three pears</li><li>Two apples</li></ul>',
            '<ul><li>One item</li><li class="added"><ins>Three pears</ins></li><li>Two apples</li></ul>', 1],
        ['nested lists', '<ul><li>One<ul><li>Inner text</li></ul></li></ul>', '<ul><li>One<ul><li>Inner new text</li></ul></li></ul>',
            '<ul><li><span>One</span><ul><li>Inner <ins>new </ins>text</li></ul></li></ul>', 1],
        ['table cells', '<table><tbody><tr><td>A</td><td>1</td></tr></tbody></table>', '<table><tbody><tr><td>A</td><td>2</td></tr></tbody></table>',
            '<table><tbody><tr><td>A</td><td><del>1</del><ins>2</ins></td></tr></tbody></table>', 1],
        ['code', '<pre>a b\n  c</pre>', '<pre>a b\n  d</pre>', '<pre>a b\n  <del>c</del><ins>d</ins></pre>', 1],
        ['HTML blocks', '<div class="callout"><span class="x">Old text here</span></div>', '<div class="callout"><span class="x">New text here</span></div>',
            '<div class="callout removed"><span class="x"><del>Old text here</del></span></div><div class="callout added"><span class="x"><ins>New text here</ins></span></div>', 1],
        ['separate places', '<p>One two three four five</p>', '<p>One 2 three four 5</p>',
            '<p>One <del>two</del><ins>2</ins> three four <del>five</del><ins>5</ins></p>', 2],
    ])('marks changed %s', (_, before, after, html, count) => {
        const result = compare(before, after);
        expect(result.html).toBe(html);
        expect(result.count).toBe(count);
    });

    it('marks new images and captions', () => {
        const figure = (src, caption) => `<div class="figure"><img alt="" src="${src}"><p class="caption">${caption}</p></div>`;
        expect(compare('<p>Text</p>', `<p>Text</p>${figure('/a.png', 'Login')}`).html).toContain('<div class="figure added"><img');
        expect(compare(figure('/a.png', 'Login page'), figure('/a.png', 'Login')).html).toContain('<p class="caption">Login<del> page</del></p>');
        expect(compare('<img alt="" src="/a.png">', '<img alt="" src="/b.png">').html).toBe(
            '<span class="removed"><img src="/a.png" alt=""></span><span class="added"><img src="/b.png" alt=""></span>'
        );
    });

    it('compares titles, and finds no change in the same text', () => {
        expect(compare('<p>A</p>', '<p>A</p>', ['Old name', 'New name'])).toMatchObject({ title: expect.stringContaining('</ins> name'), count: 1 });
        const cited = '<p class="first simple">See <cite>this</cite>\n<tt class="literal">x</tt></p><hr class="docutils">';
        expect(compare(cited, '<p>See <em>this</em> <code>x</code></p><hr>').count).toBe(0);
    });
});

describe('admonitions in the editor', () => {
    const open = (html) => {
        const { Editor } = require('@tiptap/core');
        const { setAdmonition } = jest.requireActual(`${DIR}/DocumentationEditor`);
        const { buildExtensions, toEditor, toStored } = model();
        const editor = new Editor({ element: document.createElement('div'), extensions: buildExtensions(), content: toEditor(html).html });
        return { editor, setAdmonition, stored: () => toStored(editor.getHTML(), 'rst-container') };
    };

    it('wraps, changes and removes', () => {
        const { editor, setAdmonition, stored } = open('<div class="rst-container"><p>Text</p></div>');
        editor.commands.setTextSelection(2);
        expect(setAdmonition(editor, 'tip')).toBe(true);
        expect(stored()).toBe('<div class="rst-container"><div class="admonition tip"><p class="admonition-title">Tip</p><p>Text</p></div></div>');
        setAdmonition(editor, 'important');
        expect(stored()).toContain('<div class="admonition important"><p class="admonition-title">Important</p><p>Text</p></div>');
        setAdmonition(editor, '');
        expect(stored()).toBe('<div class="rst-container"><p>Text</p></div>');
        editor.destroy();
    });

    it('keeps a title the author wrote, and leaves headings outside', () => {
        const custom = open('<div class="rst-container"><div class="admonition tip"><p class="admonition-title">Mine</p><p>Text</p></div></div>');
        custom.editor.commands.setTextSelection(8);
        custom.setAdmonition(custom.editor, 'note');
        expect(custom.stored()).toContain('<div class="admonition note"><p class="admonition-title">Mine</p>');
        const heading = open('<div class="rst-container"><h3>Title</h3></div>');
        heading.editor.commands.setTextSelection(2);
        expect(heading.setAdmonition(heading.editor, 'tip')).toBe(false);
        expect(heading.stored()).toBe('<div class="rst-container"><h3>Title</h3></div>');
        custom.editor.destroy();
        heading.editor.destroy();
    });

    it('inserts tables in the portal style', () => {
        const { editor, stored } = open('<div class="rst-container"><p></p></div>');
        editor.commands.insertContent(model().emptyTable(2, 1));
        expect(stored()).toContain('<div class="table-responsive"><table class="table table-sm text-start"><thead class="thead-smaht"><tr><th');
        expect(stored()).toContain('<tbody class="table-border-inner"><tr><td');
        editor.destroy();
    });
});

const RAW = {
    uuid: 'u1', identifier: 'getting_started', status: 'open-network', consortia: ['c1'], title: 'Start', file: '/docs/a.rst',
    options: { filetype: 'rst', convert_ext_links: false }, last_modified: { date_modified: '2026-12-01T00:00:00' },
};

describe('saving a section', () => {
    it('replaces the file with HTML and keeps everything else', async () => {
        const put = jest.fn(() => ({}));
        serve({ 'GET /u1/#raw': RAW, 'PUT /u1/': put, 'GET /u1/': { uuid: 'u1', title: 'New' } });
        const saved = await data().publishSection('u1', '2026-12-01T00:00:00', { title: ' New ', html: '<div></div>' });
        const { file, ...kept } = RAW;
        expect(put).toHaveBeenCalledWith({ ...kept, title: 'New', body: '<div></div>', options: { filetype: 'html', convert_ext_links: false } });
        expect(saved.title).toBe('New');
    });

    it('does not overwrite a change made meanwhile', async () => {
        const put = jest.fn();
        serve({ 'GET /u1/#raw': { ...RAW, last_modified: { date_modified: '2026-12-02T00:00:00' } }, 'PUT /u1/': put });
        await expect(data().publishSection('u1', '2026-12-01T00:00:00', { title: '', html: '' })).rejects.toThrow('Someone else changed');
        expect(put).not.toHaveBeenCalled();
    });

    it('restores the file of the previous version', async () => {
        const put = jest.fn(() => ({}));
        const { file, ...stored } = RAW;
        serve({ 'GET /u1/#raw': { ...stored, body: '<div></div>' }, 'PUT /u1/': put, 'GET /u1/': {} });
        await data().restoreSection('u1', '2026-12-01T00:00:00', { file, options: RAW.options, content: 'x', content_as_html: 'y' });
        const { title, ...expected } = RAW;
        expect(put).toHaveBeenCalledWith(expected);
    });

    it('keeps uploaded images restricted until they are published', async () => {
        const post = jest.fn(() => ({ '@graph': [{ uuid: 'i1' }] }));
        serve({ 'GET /u1/#raw': RAW, 'POST /images/': post });
        const file = new dom.window.File(['x'], 'My Diagram (1).PNG', { type: 'image/png' });
        const url = await data().uploadImage('u1', file);
        const [sent] = post.mock.calls[0];
        expect(sent).toMatchObject({ status: 'in review', consortia: ['c1'] });
        expect(sent.attachment.href).toBe('data:image/png;base64,eA==');
        expect(sent.attachment.download).toMatch(/^getting-started-\d+-my-diagram-1\.png$/);
        expect(url).toBe(`/images/i1/@@download/attachment/${sent.attachment.download}`);
        await expect(data().uploadImage('u1', new dom.window.File(['x'], 'a.svg', { type: 'image/svg+xml' }))).rejects.toThrow('PNG');
    });
});

describe('publishing images', () => {
    it('gives restricted images the access of their section, before the text goes live', async () => {
        const uuids = ['1', '2', '3'].map((digit) => `${digit.repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`);
        const calls = [];
        serve({
            'GET /u1/#raw': RAW, 'GET /u1/': {}, 'PUT /u1/': () => calls.push('put'),
            [`GET /${uuids[0]}/#raw`]: { status: 'in review' }, [`GET /${uuids[1]}/#raw`]: { status: 'open' },
            [`PATCH /${uuids[0]}/`]: (sent) => calls.push(sent.status),
        });
        const html = uuids.map((uuid) => `<img src="/images/${uuid}/@@download/attachment/a.png">`).join('');
        await data().publishSection('u1', '2026-12-01T00:00:00', { title: '', html });
        expect(calls).toEqual(['open-network', 'put']);
    });
});

describe('editing on the page', () => {
    const section = (html, modified) => ({
        uuid: 'u1', identifier: 'getting_started', title: 'Start', '@type': ['StaticSection', 'Item'], filetype: 'rst', content: 'x',
        content_as_html: html, last_modified: { date_modified: modified }, options: {},
    });
    const page = {
        '@id': '/docs', uuid: 'p1', title: 'Docs', identifier: 'docs', 'table-of-contents': { enabled: true, 'header-depth': 4 },
        content: [section('<div class="rst-container"><h3>First</h3><p>Text</p><pre><code>pip <span>install</span></code></pre></div>', '2026-12-01T00:00:00')],
    };
    const NO_DRAFT = { 'GET /p1/@@section-drafts': { drafts: {} }, 'GET /u1/@@draft': { live: 'l1', draft: null } };
    let root;
    const render = async (groups) => {
        jest.spyOn(JWT, 'getUserInfo').mockReturnValue({ details: { groups } });
        const { createRoot } = require('react-dom/client');
        const StaticPage = require('../static-pages/StaticPage').default;
        root = createRoot(document.getElementById('root'));
        await act(async () => root.render(
            <StaticPage context={page} session href="http://localhost/docs" registerWindowOnScrollHandler={() => () => {}}
                navigate={() => {}} windowWidth={1600} windowHeight={900} />
        ));
    };
    const click = (element) => act(async () => element.click());
    const find = (selector, text) => Array.from(document.querySelectorAll(selector)).find((element) => !text || element.textContent.trim() === text);
    const contents = () => Array.from(document.querySelectorAll('.table-content-entry a')).map((link) => link.textContent);
    const close = () => act(async () => root.unmount());

    it('offers no editing to visitors, and shows code inside nested tags', async () => {
        await render(['submitter']);
        expect(find('.documentation-edit')).toBeUndefined();
        expect(find('pre').textContent).toContain('pip install');
        await close();
    });

    it('publishes, then updates the page and its table of contents', async () => {
        const edited = section('<div class="rst-container"><h3>First</h3><h3>Added</h3></div>', '2026-12-03T00:00:00');
        const put = jest.fn(() => ({}));
        let saved = false;
        serve({
            ...NO_DRAFT, 'PUT /u1/@@draft': (sent) => ({ draft: { ...sent, version: 'v1' } }),
            'GET /u1/#raw': RAW, 'PUT /u1/': (sent) => { saved = true; return put(sent); },
            'GET /u1/': () => (saved ? edited : page.content[0]),
        });
        await render(['admin']);
        expect(contents()).toContain('First');
        await click(find('.documentation-edit'));
        await settle();
        const save = () => find('.modal button', 'Publish');
        expect(save().disabled).toBe(true);
        expect(find('.modal button', 'Previous version')).toBeUndefined();
        await click(find('#fail'));
        expect(find('.modal .alert').textContent).toContain('PNG');
        await click(find('#type'));
        expect(save().disabled).toBe(false);
        await click(find('#undo'));
        expect(save().disabled).toBe(true);
        await click(find('#type'));
        await click(save());
        await settle();
        expect(put.mock.calls[0][0].body).toContain('Added');
        expect(contents()).toEqual(expect.arrayContaining(['First', 'Added']));
        await close();
    });

    it('shares a draft without changing the page, then discards it', async () => {
        const put = jest.fn((sent) => ({ draft: { ...sent, version: 'v2', saved_by: 'Me', date_saved: '2026-12-30T10:00:00' } }));
        const publish = jest.fn();
        const discard = jest.fn(() => ({}));
        const draft = {
            title: 'Start', body: '<p>Draft text</p>', version: 'v1', saved_by: 'Ada', date_saved: '2026-12-29T10:00:00', live_changed: true,
        };
        serve({
            'GET /p1/@@section-drafts': { drafts: { u1: draft } }, 'GET /u1/@@draft': { live: 'l1', draft },
            'GET /u1/#raw': RAW, 'GET /u1/': page.content[0], 'PUT /u1/': publish,
            'PUT /u1/@@draft': put, 'DELETE /u1/@@draft': discard,
        });
        await render(['admin']);
        await settle();
        const note = () => find('.documentation-edit').title;
        expect(note()).toContain('Draft saved by Ada, Dec 29, 2026');
        expect(find('.documentation-edit').textContent).toBe('Edit draft');
        await click(find('.documentation-edit'));
        await settle();
        expect(find('.modal .alert-warning').textContent).toContain('live version changed');
        const save = () => find('.modal button', 'Save draft');
        expect(save().disabled).toBe(true);
        expect(find('.modal button', 'Publish').disabled).toBe(false);
        expect(find('.modal button', 'Publish').title).toContain('data portal');
        await click(find('.modal button', 'Preview'));
        expect(find('.documentation-preview').textContent).toContain('Draft text');
        await click(find('.modal button', 'Live version'));
        expect(find('.documentation-preview').textContent).toContain('First');
        await click(find('.modal button', 'Edit'));
        await click(find('#type'));
        await click(find('.modal button', 'Changes'));
        window.Element.prototype.scrollIntoView = jest.fn();
        expect(find('.documentation-changes ins').textContent).toBe('Added');
        expect(find('.documentation-changes-bar [role=status]').textContent).toBe('1 change');
        await click(find('.modal button', 'Next change'));
        expect(find('.documentation-changes-bar [role=status]').textContent).toBe('Change 1 of 1');
        expect(find('ins.is-current, .is-current ins').textContent).toBe('Added');
        await click(save());
        await settle();
        expect(put.mock.calls[0][0]).toMatchObject({ title: 'Start', version: 'v1', live: 'l1' });
        expect(save().disabled).toBe(true);
        expect(note()).toContain('Draft saved by Me');
        expect(contents()).not.toContain('Added');
        window.confirm = jest.fn(() => true);
        await click(find('.modal button', 'Discard draft'));
        await settle();
        expect(discard).toHaveBeenCalled();
        expect(note()).toBe('');
        expect(find('.documentation-edit').textContent).toBe('Edit text');
        expect(publish).not.toHaveBeenCalled();
        await close();
    });

    it('keeps the text as a draft when publishing fails', async () => {
        const put = jest.fn((sent) => ({ draft: { ...sent, version: `v${put.mock.calls.length}`, date_saved: '2026-12-30T10:00:00' } }));
        serve({ ...NO_DRAFT, 'GET /u1/#raw': RAW, 'GET /u1/': page.content[0], 'PUT /u1/@@draft': put });
        await render(['admin']);
        await click(find('.documentation-edit'));
        await settle();
        await click(find('#type'));
        await click(find('.modal button', 'Publish'));
        await settle();
        expect(find('.modal .alert-danger').textContent).toContain('No route PUT /u1/');
        await click(find('.modal button', 'Publish'));
        await settle();
        expect(put.mock.calls.map(([sent]) => sent.version)).toEqual([null, 'v1']);
        await close();
    });

    it('previews and restores the previous version', async () => {
        const put = jest.fn(() => ({}));
        serve({
            ...NO_DRAFT, 'GET /u1/#raw': RAW, 'GET /u1/': page.content[0], 'PUT /u1/': put,
            'GET /u1/@@previous-version': { body: '<p>Older</p>', content: '<p>Older</p>', filetype: 'html', options: { filetype: 'html' } },
        });
        await render(['admin']);
        await click(find('.documentation-edit'));
        await settle();
        await click(find('.modal button', 'Previous version'));
        expect(find('.documentation-preview').textContent).toContain('Older');
        await click(find('.modal button', 'Restore this version'));
        await settle();
        expect(put.mock.calls[0][0]).toMatchObject({ body: '<p>Older</p>', options: { filetype: 'html' } });
        expect(put.mock.calls[0][0].file).toBeUndefined();
        await close();
    });

    it('shows the page\'s own copy again once it is newer than the edit', () => {
        const { withEditedSections } = require('../static-pages/StaticPage');
        const edited = { u1: section('<p>Edited</p>', '2026-12-03T00:00:00') };
        expect(withEditedSections(page, edited).content[0]).toBe(edited.u1);
        const newer = { ...page, content: [section('<p>Newer</p>', '2026-12-04T00:00:00')] };
        expect(withEditedSections(newer, edited).content[0]).toBe(newer.content[0]);
    });
});
