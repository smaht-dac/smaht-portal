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
        const saved = await data().saveSection('u1', '2026-12-01T00:00:00', { title: ' New ', html: '<div></div>' });
        const { file, ...kept } = RAW;
        expect(put).toHaveBeenCalledWith({ ...kept, title: 'New', body: '<div></div>', options: { filetype: 'html', convert_ext_links: false } });
        expect(saved.title).toBe('New');
    });

    it('does not overwrite a change made meanwhile', async () => {
        const put = jest.fn();
        serve({ 'GET /u1/#raw': { ...RAW, last_modified: { date_modified: '2026-12-02T00:00:00' } }, 'PUT /u1/': put });
        await expect(data().saveSection('u1', '2026-12-01T00:00:00', { title: '', html: '' })).rejects.toThrow('Someone else changed');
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

    it('uploads images with the access of their section', async () => {
        const post = jest.fn(() => ({ '@graph': [{ uuid: 'i1' }] }));
        serve({ 'GET /u1/#raw': RAW, 'POST /images/': post });
        const file = new dom.window.File(['x'], 'My Diagram (1).PNG', { type: 'image/png' });
        const url = await data().uploadImage('u1', file);
        const [sent] = post.mock.calls[0];
        expect(sent).toMatchObject({ status: 'open-network', consortia: ['c1'] });
        expect(sent.attachment.href).toBe('data:image/png;base64,eA==');
        expect(sent.attachment.download).toMatch(/^getting-started-\d+-my-diagram-1\.png$/);
        expect(url).toBe(`/images/i1/@@download/attachment/${sent.attachment.download}`);
        await expect(data().uploadImage('u1', new dom.window.File(['x'], 'a.svg', { type: 'image/svg+xml' }))).rejects.toThrow('PNG');
    });
});

describe('editing on the page', () => {
    const section = (html, modified) => ({
        uuid: 'u1', identifier: 'getting_started', title: 'Start', '@type': ['StaticSection', 'Item'], filetype: 'rst', content: 'x',
        content_as_html: html, last_modified: { date_modified: modified }, options: {},
    });
    const page = {
        '@id': '/docs', title: 'Docs', identifier: 'docs', 'table-of-contents': { enabled: true, 'header-depth': 4 },
        content: [section('<div class="rst-container"><h3>First</h3><p>Text</p><pre><code>pip <span>install</span></code></pre></div>', '2026-12-01T00:00:00')],
    };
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

    it('saves, then updates the page and its table of contents', async () => {
        const edited = section('<div class="rst-container"><h3>First</h3><h3>Added</h3></div>', '2026-12-03T00:00:00');
        const put = jest.fn(() => ({}));
        let saved = false;
        serve({
            'GET /u1/#raw': RAW, 'PUT /u1/': (sent) => { saved = true; return put(sent); },
            'GET /u1/': () => (saved ? edited : page.content[0]),
        });
        await render(['admin']);
        expect(contents()).toContain('First');
        await click(find('.documentation-edit'));
        await settle();
        const save = () => find('.modal button', 'Save');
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

    it('previews and restores the previous version', async () => {
        const put = jest.fn(() => ({}));
        serve({
            'GET /u1/#raw': RAW, 'GET /u1/': page.content[0], 'PUT /u1/': put,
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
