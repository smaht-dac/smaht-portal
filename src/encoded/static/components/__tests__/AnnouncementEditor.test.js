/* global jest, describe, it, expect */
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { navigate } from '../util';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    ajax: { load: jest.fn() },
}));
jest.mock('../util', () => ({ navigate: jest.fn() }));
jest.mock('../forms/SMaHTSubmissionView', () => () => <div>Generic submission view</div>);
jest.mock('../static-pages/placeholders', () => ({ replaceString: (content) => content }));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime', () => ({
    LocalizedTime: ({ timestamp }) => <time>{timestamp}</time>,
}));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util/object', () => ({
    htmlToJSX: require('html-react-parser').default || require('html-react-parser'),
}));
// TipTap's Markdown parser ships ESM only; Jest here runs CommonJS, so use its UMD build.
jest.mock('marked', () => jest.requireActual('../../../../../node_modules/marked/lib/marked.umd.js'));
// The webpack alias is not resolvable in Jest; the form then falls back to a Markdown textarea.
jest.mock('announcement-rich-text-editor', () => { throw new Error('not bundled in tests'); }, { virtual: true });

function setup() {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/portal-announcements/manage' });
    const previous = { window: global.window, document: global.document, navigator: global.navigator,
        act: global.IS_REACT_ACT_ENVIRONMENT };
    global.window = dom.window;
    global.document = dom.window.document;
    Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const { createRoot } = require('react-dom/client');
    const container = document.getElementById('root');
    const root = createRoot(container);
    ajax.load.mockReset();
    return { root, container, cleanup: () => {
        act(() => root.unmount());
        dom.window.close();
        global.window = previous.window;
        global.document = previous.document;
        Object.defineProperty(global, 'navigator', { value: previous.navigator, configurable: true, writable: true });
        global.IS_REACT_ACT_ENVIRONMENT = previous.act;
    } };
}

const editor = () => require('../static-pages/components/AnnouncementEditor');

describe('announcement editor data mapping', () => {
    it('creates a Markdown draft with a generated identifier and SMaHT attribution', () => {
        const { emptyDraft, payloadFromDraft, SMAHT_CONSORTIUM } = editor();
        const draft = { ...emptyDraft(), title: 'Scheduled Maintenance!', announcement_date: '2026-12-24',
            body: '**Down** on Friday', category: 'Maintenance', cta_label: '  ', cta_url: '' };
        const { body, deleteFields } = payloadFromDraft(draft, 'draft');
        expect(body).toEqual({
            title: 'Scheduled Maintenance!', category: 'Maintenance', announcement_type: 'info',
            announcement_date: '2026-12-24', body: '**Down** on Friday', featured: true, pinned: false,
            show_as_banner: false, options: { filetype: 'md' }, status: 'draft',
            identifier: 'home.announcement.scheduled-maintenance-2026-12-24', section_type: 'Announcement',
            consortia: [SMAHT_CONSORTIUM],
        });
        expect(deleteFields).toEqual([]);
    });

    it('edits keep unconverted text and clear emptied optional fields', () => {
        const { draftFromItem, payloadFromDraft } = editor();
        const stored = {
            uuid: 'u1', identifier: 'home.announcement.data-retraction', title: 'Data Retraction', status: 'public',
            announcement_type: 'warning', body: '<span>Retracted</span>', options: { filetype: 'html' },
            publish_at: '2025-12-11', expire_at: '2026-05-28', summary: 'Old summary',
        };
        const draft = draftFromItem(stored);
        expect(draft).toMatchObject({ publish_at: '2025-12-11', expire_at: '2026-05-28', filetype: 'html', featured: false });
        const { body, deleteFields } = payloadFromDraft({ ...draft, summary: '', expire_at: '2026-06-30' }, 'public');
        expect(body).toMatchObject({ publish_at: '2025-12-11', expire_at: '2026-06-30' });
        // Unconverted HTML is left untouched.
        expect(body).not.toHaveProperty('body');
        expect(body).not.toHaveProperty('options');
        expect(body).not.toHaveProperty('consortia');
        expect(deleteFields).toEqual(expect.arrayContaining(['summary', 'category', 'cta_label', 'cta_url']));
    });

    it('validates like the schema before saving and maps server errors to fields', () => {
        const { emptyDraft, validateDraft, serverErrors } = editor();
        const base = { ...emptyDraft(), title: 'T', body: 'B' };
        expect(validateDraft(base)).toEqual({});
        expect(validateDraft({ ...base, title: ' ', body: '' })).toEqual({ title: 'Add a title.', body: 'Write the announcement text.' });
        expect(validateDraft({ ...base, cta_label: 'Go' })).toHaveProperty('cta_url');
        expect(validateDraft({ ...base, cta_url: '/x' })).toHaveProperty('cta_label');
        expect(validateDraft({ ...base, cta_label: 'Go', cta_url: 'javascript:alert(1)' })).toHaveProperty('cta_url');
        expect(validateDraft({ ...base, show_as_banner: true })).toEqual({ expire_at: 'A site banner needs an end date.' });
        expect(validateDraft({ ...base, publish_at: '2026-12-10', expire_at: '2026-12-09' })).toHaveProperty('expire_at');
        expect(validateDraft({ ...base, summary: 'x'.repeat(201) })).toHaveProperty('summary');
        expect(serverErrors({ errors: [
            { name: ['identifier'], description: 'already exists' },
            { name: [], description: 'show_as_banner requires an expire_at date' },
        ] })).toEqual({ identifier: 'already exists', show_as_banner: 'show_as_banner requires an expire_at date' });
        expect(serverErrors({ description: 'Forbidden' })).toEqual({ form: 'Forbidden' });
    });
});

describe('announcement editor page', () => {
    it('opens empty for Create New, loads stored properties for Edit, and keeps the advanced editor', () => {
        const { root, container, cleanup } = setup();
        const AnnouncementEditView = editor().default;
        try {
            act(() => root.render(<AnnouncementEditView currentAction="add" href="/search/?type=Announcement&currentAction=add"
                context={{ '@type': ['AnnouncementSearchResults'] }} />));
            expect(container.querySelector('h3').textContent).toBe('New announcement');
            expect(container.querySelector('#ae-title').value).toBe('');
            expect(ajax.load).not.toHaveBeenCalled();
            act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click());
            expect(navigate).toHaveBeenCalledWith('/search/?type=Announcement');

            ajax.load.mockImplementation((url, success) => success({
                uuid: 'u1', identifier: 'home.announcement.x', title: 'Stored title', status: 'public',
                body: 'Stored **text**', options: { filetype: 'md' },
            }));
            const context = { '@id': '/announcements/u1/', uuid: 'u1', title: 'Stored title' };
            act(() => root.render(<AnnouncementEditView currentAction="edit" href="/announcements/u1/?currentAction=edit" context={context} />));
            expect(ajax.load.mock.calls[0][0]).toBe('/u1/?frame=object&datastore=database&format=json');
            expect(container.querySelector('h3').textContent).toBe('Edit announcement');
            expect(container.querySelector('#ae-title').value).toBe('Stored title');
            expect(container.querySelector('#ae-body').value).toBe('Stored **text**');

            act(() => root.render(<AnnouncementEditView currentAction="edit" href="/announcements/u1/?currentAction=edit&advanced=true" context={context} />));
            expect(container.textContent).toContain('Generic submission view');
        } finally {
            cleanup();
        }
    });

    it('previews the unsaved text and publishes after confirmation', async () => {
        const { root, container, cleanup } = setup();
        const { AnnouncementForm, emptyDraft } = editor();
        const save = jest.fn((draft, status, success) => success({ ...draft, uuid: 'new', status }));
        const onSaved = jest.fn();
        const type = (element, value) => act(() => {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
            setter.call(element, value);
            element.dispatchEvent(new window.Event('input', { bubbles: true }));
        });
        const button = (label) => [...container.querySelectorAll('button')].find((node) => node.textContent === label);
        try {
            await act(async () => root.render(<AnnouncementForm initial={{ ...emptyDraft(), announcement_date: '2026-12-24' }}
                onSaved={onSaved} onCancel={() => {}} save={save} />));
            act(() => button('Publish').click());
            expect(container.textContent).toContain('Add a title.');
            expect(save).not.toHaveBeenCalled();

            type(container.querySelector('#ae-title'), 'Portal maintenance');
            type(container.querySelector('#ae-body'), 'Read the **notes**');
            type(container.querySelector('#ae-summary'), 'Down on Friday');
            expect(container.querySelector('.announcement-editor-preview')).toBeNull();
            act(() => button('Preview').click());
            const homepage = container.querySelector('.announcement-preview-homepage');
            expect(homepage.textContent).toContain('Portal maintenance');
            expect(homepage.textContent).toContain('Down on Friday');
            expect(container.querySelector('.announcement-preview-archive strong').textContent).toBe('notes');
            expect(container.querySelector('.announcement-editor-preview').textContent).toContain('Turn on “Site banner”');
            // Going back keeps the unsaved text.
            act(() => button('Edit').click());
            expect(container.querySelector('#ae-body').value).toBe('Read the **notes**');

            act(() => button('Publish').click());
            expect(container.querySelector('[role="alertdialog"]').textContent)
                .toContain('It will appear on the homepage, the announcements archive starting now.');
            act(() => container.querySelector('[role="alertdialog"] .btn-primary').click());
            expect(save).toHaveBeenCalledTimes(1);
            expect(save.mock.calls[0][1]).toBe('public');
            expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'new' }), 'public');
        } finally {
            cleanup();
        }
    });
});

describe('announcement editor actions', () => {
    it('updates a public announcement in one step and returns to the form on errors', async () => {
        const { root, container, cleanup } = setup();
        const { AnnouncementForm, emptyDraft } = editor();
        const save = jest.fn((draft, status, success, error) => error({ errors: [{ name: ['title'], description: 'Too long' }] }));
        const button = (label) => [...container.querySelectorAll('button')].find((node) => node.textContent === label);
        try {
            await act(async () => root.render(<AnnouncementForm save={save} onSaved={() => {}} onCancel={() => {}}
                initial={{ ...emptyDraft(), uuid: 'u1', title: 'T', body: 'B', status: 'public' }} />));
            act(() => button('Preview').click());
            act(() => button('Update').click());
            expect(container.querySelector('[role="alertdialog"]')).toBeNull();
            expect(save.mock.calls[0][1]).toBe('public');
            expect(container.querySelector('.announcement-editor-preview')).toBeNull();
            expect(container.querySelector('#ae-title-error').textContent).toBe('Too long');
        } finally {
            cleanup();
        }
    });
});

describe('announcement audience', () => {
    it('maps statuses to an audience and keeps an equivalent status', () => {
        const { audienceOf, statusForAudience } = require('../static-pages/components/announcementUtils');
        expect(['public', 'open', 'open-network', 'protected-network', 'released', 'draft', 'in review'].map(audienceOf))
            .toEqual(['everyone', 'everyone', 'network', 'network', 'network', '', '']);
        expect(statusForAudience('network', 'draft')).toBe('open-network');
        expect(statusForAudience('', 'draft')).toBeUndefined();
        expect(statusForAudience('network', 'protected-network')).toBe('protected-network');
        expect(statusForAudience('everyone', 'protected-network')).toBe('public');
        expect(statusForAudience('network', 'public')).toBe('open-network');
    });

    it('never widens the audience without a confirmation', async () => {
        const { AnnouncementForm, draftFromItem } = editor();
        const open = async (status) => {
            const context = setup();
            const save = jest.fn();
            await act(async () => context.root.render(<AnnouncementForm save={save} onSaved={() => {}} onCancel={() => {}}
                initial={draftFromItem({ uuid: 'u1', title: 'T', body: 'B', status, options: { filetype: 'md' } })} />));
            const select = context.container.querySelector('#ae-audience');
            return { ...context, save, select,
                click: (label) => act(() => [...context.container.querySelectorAll('.announcement-editor-actions button')]
                    .find((node) => node.textContent === label).click()),
                choose: (value) => act(() => {
                    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value').set.call(select, value);
                    select.dispatchEvent(new window.Event('change', { bubbles: true }));
                }) };
        };

        let form = await open('protected-network');
        try {
            // An unrelated update keeps the stored status.
            form.click('Update');
            expect(form.save.mock.calls[0][1]).toBe('protected-network');
        } finally { form.cleanup(); }

        form = await open('open-network');
        try {
            form.choose('everyone');
            form.click('Update');
            expect(form.save).not.toHaveBeenCalled();
            expect(form.container.querySelector('[role="alertdialog"]').textContent).toContain('to everyone');
            form.click('Publish');
            expect(form.save.mock.calls[0][1]).toBe('public');
        } finally { form.cleanup(); }

        // A stored draft has no audience, so it must be chosen before publishing.
        form = await open('draft');
        try {
            expect(form.select.value).toBe('');
            const tip = (label) => [...form.container.querySelectorAll('.announcement-editor-actions button')]
                .find((node) => node.textContent === label).getAttribute('data-tip');
            expect(tip('Save draft')).toBe('Saves with status “draft”');
            expect(tip('Publish')).toBe('Choose who can see it first');
            form.click('Publish');
            expect(form.container.querySelector('#ae-audience-error').textContent).toBe('Choose who can see it.');
            form.choose('network');
            expect(tip('Publish')).toBe('Saves with status “open-network”');
            form.click('Publish');
            expect(form.container.querySelector('[role="alertdialog"]').textContent).toContain('network members only');
            form.click('Publish');
            expect(form.save).toHaveBeenCalledTimes(1);
            expect(form.save.mock.calls[0][1]).toBe('open-network');
        } finally { form.cleanup(); }
    });
});

describe('legacy HTML text', () => {
    it('is not converted when the rich text editor could not be loaded', async () => {
        const { root, container, cleanup } = setup();
        const { AnnouncementForm, draftFromItem } = editor();
        try {
            await act(async () => root.render(<AnnouncementForm onSaved={() => {}} onCancel={() => {}} save={() => {}}
                initial={draftFromItem({ uuid: 'u1', title: 'T', status: 'public', body: '<b>Old</b>', options: { filetype: 'html' } })} />));
            await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
            const convert = [...container.querySelectorAll('button')].find((node) => node.textContent === 'Convert to editable text');
            expect(convert.disabled).toBe(true);
            expect(container.querySelector('.announcement-editor-legacy').textContent).toContain('could not be loaded');
        } finally {
            cleanup();
        }
    });
});

describe('WYSIWYG content is stored as Markdown the portal renders', () => {
    it('round-trips editor formatting and converts legacy HTML', () => {
        const dom = new JSDOM('<!doctype html><div></div>');
        const previous = { window: global.window, document: global.document, navigator: global.navigator };
        global.window = dom.window;
        global.document = dom.window.document;
        Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
        // ProseMirror's view reads these window globals directly.
        const browserGlobals = ['innerHeight', 'innerWidth', 'getComputedStyle', 'getSelection', 'requestAnimationFrame',
            'cancelAnimationFrame', 'Node', 'Element', 'HTMLElement', 'DOMParser', 'MutationObserver'];
        const savedGlobals = Object.fromEntries(browserGlobals.map((key) => [key, global[key]]));
        browserGlobals.forEach((key) => {
            const value = dom.window[key];
            global[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
        });
        global.requestAnimationFrame = global.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
        global.cancelAnimationFrame = global.cancelAnimationFrame || clearTimeout;
        try {
            const { Editor } = require('@tiptap/core');
            const { EXTENSIONS } = require('../static-pages/components/AnnouncementEditor/RichTextEditor');
            const html = '<span>Data were <b>retracted</b>; see <a href="/retracted-files">the list</a>.</span><ul><li>One</li><li>Two</li></ul>';
            const converted = new Editor({ extensions: EXTENSIONS, content: html, contentType: 'html' });
            const markdown = converted.getMarkdown();
            expect(markdown).toContain('**retracted**');
            expect(markdown).toContain('[the list](/retracted-files)');
            expect(markdown).toMatch(/- One\n- Two/);
            converted.destroy();

            const reloaded = new Editor({ extensions: EXTENSIONS, content: markdown, contentType: 'markdown' });
            expect(reloaded.getMarkdown()).toBe(markdown);
            reloaded.destroy();

            const { AnnouncementCard } = require('../static-pages/HomePage/AnnouncementsSection');
            const rendered = renderToStaticMarkup(<AnnouncementCard announcement={{
                identifier: 'x', title: 'x', content: markdown, filetype: 'md' }} />);
            expect(rendered).toContain('<strong>retracted</strong>');
            expect(rendered).toContain('<a href="/retracted-files">the list</a>');
            expect(rendered).toContain('<li>Two</li>');
        } finally {
            Object.assign(global, savedGlobals);
            global.window = previous.window;
            global.document = previous.document;
            Object.defineProperty(global, 'navigator', { value: previous.navigator, configurable: true, writable: true });
        }
    });
});
