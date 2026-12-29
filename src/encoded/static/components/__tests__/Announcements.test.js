/* global jest, describe, it, expect */
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import Announcements from '../static-pages/components/Announcements';
import { ReleaseBucket } from '../static-pages/components/ReleaseBucket';
import { ReleaseCalendar } from '../static-pages/components/ReleaseCalendar';
import { Alerts } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts';
import { ajax, JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    ajax: { load: jest.fn() },
    JWT: { getUserInfo: jest.fn() },
}));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts', () => ({
    Alerts: { queue: jest.fn(), deQueue: jest.fn() },
}));
// The real dialog and form are covered by the editor tests; this one only saves.
jest.mock('../static-pages/components/AnnouncementEditor/AnnouncementEditModal', () => {return {
    __esModule: true,
    default: ({ announcement, onSaved, onClose }) => (
        <div role="dialog">
            <button type="button" id="save-newest" onClick={() => onSaved({ ...announcement, title: 'Edited', pinned: true, status: 'draft' })} />
            <button type="button" id="save-scheduled" onClick={() => onSaved({ ...announcement, publish_at: '2999-01-01' })} />
            <button type="button" id="save-new" onClick={() => onSaved({ uuid: '3', identifier: 'home.announcement.brand-new',
                title: announcement === null ? 'Brand new' : 'Not empty', announcement_date: '2026-03-01', content: 'c', filetype: 'html', status: 'public' })} />
            <button type="button" id="save-unread" onClick={() => onSaved(null)} />
            <button type="button" id="close" onClick={onClose} />
        </div>
    ),
};});
jest.mock('../static-pages/placeholders', () => ({ replaceString: (content) => content }));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime', () => ({
    LocalizedTime: ({ timestamp }) => <time>{timestamp}</time>,
}));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util/object', () => ({
    htmlToJSX: require('html-react-parser').default || require('html-react-parser'),
}));

function createTestRoot(url = 'http://localhost/portal-announcements/') {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url });
    const previous = { window: global.window, document: global.document, navigator: global.navigator,
        act: global.IS_REACT_ACT_ENVIRONMENT };
    global.window = dom.window;
    global.document = dom.window.document;
    // Node 20 has no global navigator; react-dom reads it when it loads.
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

describe('announcements JSX component', () => {
    it('preserves the separate checkbox and row actions used by Recent Releases', () => {
        const { root, container, cleanup } = createTestRoot();
        const select = jest.fn();
        const toggle = jest.fn();
        try {
            act(() => root.render(<ReleaseBucket label="August 2026" count={12}
                isSelected isChecking onSelect={select} onToggle={toggle} />));
            const checkbox = container.querySelector('input[type="checkbox"]');
            expect(checkbox.checked).toBe(true);
            act(() => checkbox.click());
            expect(toggle).toHaveBeenCalledTimes(1);
            expect(select).not.toHaveBeenCalled();
            act(() => container.querySelector('.release-bucket-btn').click());
            expect(select).toHaveBeenCalledTimes(1);
        } finally {
            cleanup();
        }
    });

    it('loads as the visitor and clears previous data when the session changes', () => {
        const { root, container, cleanup } = createTestRoot();
        const requests = [];
        ajax.load.mockImplementation((url, success, method, error) => {
            requests.push({ url, success, method, error });
        });
        try {
            act(() => root.render(<Announcements session />));
            expect(container.textContent).toContain('Loading announcements');
            expect(requests[0].url).toBe('/announcement-data/?format=json');
            act(() => requests[0].success({ announcements: [{
                uuid: 'private', title: 'Member notice', content: 'Member content', filetype: 'html',
            }] }));
            expect(container.textContent).toContain('Member notice');
            act(() => root.render(<Announcements session={false} />));
            expect(container.textContent).not.toContain('Member notice');
            expect(container.textContent).toContain('Loading announcements');
            // A late response from the previous session must not restore its cards.
            act(() => requests[0].success({ announcements: [{ title: 'Stale private notice' }] }));
            expect(container.textContent).not.toContain('Stale private notice');
            act(() => requests[1].error(new Error('unavailable')));
            expect(container.querySelector('[role="alert"]').textContent).toContain('Unable to load');
            expect(container.textContent).not.toContain('No announcements have been published yet');
        } finally {
            cleanup();
        }
    });

    it('groups current and past announcements by year and filters by search, category and year', () => {
        const { root, container, cleanup } = createTestRoot();
        let complete;
        ajax.load.mockImplementation((url, success) => { complete = success; });
        const notice = (title, properties) => ({ title, uuid: title, identifier: `home.announcement.${title}`,
            content: `${title} body`, filetype: 'html', ...properties });
        const titles = () => [...container.querySelectorAll('.announcement-container .header')]
            .map((node) => node.firstChild.textContent);
        const groups = () => [...container.querySelectorAll('.announcement-group-title')].map((node) => node.textContent);
        const change = (element, value) => act(() => {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
            setter.call(element, value);
            element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        });
        try {
            act(() => root.render(<Announcements session={false} />));
            act(() => complete({ announcements: [
                notice('live-policy', { announcement_date: '2026-11-01', category: 'Policy' }),
                notice('retraction-2025', { announcement_date: '2025-12-11', category: 'Data Retraction', expire_at: '2026-01-01' }),
                notice('release-2024', { announcement_date: '2024-03-01', category: 'Data Release', expire_at: '2024-06-01T00:00:00Z',
                    content: '<span>Unaligned <b>BAM</b> files</span>' }),
                notice('undated-old', { expire_at: '2025-01-23T11:22:02-05:00' }),
            ] }));
            expect(groups()).toEqual(['Current', '2025', '2024', 'Earlier']);
            expect(titles()).toEqual(['live-policy', 'retraction-2025', 'release-2024', 'undated-old']);
            expect(container.querySelector('.announcements-count').textContent).toBe('');
            // Only categories in use are offered.
            const [category, year] = container.querySelectorAll('.announcements-filter select');
            expect([...category.options].map((option) => option.value)).toEqual(['', 'Data Release', 'Data Retraction', 'Policy']);
            expect([...year.options].map((option) => option.value)).toEqual(['', '2026', '2025', '2024']);

            change(container.querySelector('#announcement-search'), 'unaligned bam');
            expect(titles()).toEqual(['release-2024']);
            expect(container.querySelector('.announcements-count').textContent).toBe('1 announcement of 4');
            expect(window.location.search).toBe('?q=unaligned+bam');
            act(() => container.querySelector('.announcements-clear').click());
            expect(titles()).toHaveLength(4);
            expect(window.location.search).toBe('');

            change(category, 'Data Retraction');
            expect(titles()).toEqual(['retraction-2025']);
            change(category, '');
            change(year, '2026');
            expect(groups()).toEqual(['Current']);
            change(container.querySelector('#announcement-search'), 'nothing like this');
            expect(container.textContent).toContain('No announcements match these filters.');
        } finally {
            cleanup();
        }
    });

    it('lists pinned announcements once, in their own group, even when expired', () => {
        const { root, container, cleanup } = createTestRoot();
        const notice = (title, properties) => ({ title, uuid: title, identifier: `home.announcement.${title}`,
            content: 'x', filetype: 'html', ...properties });
        ajax.load.mockImplementation((url, success) => success({ announcements: [
            notice('pinned-old', { pinned: true, announcement_date: '2025-07-23', expire_at: '2026-01-01' }),
            notice('live', { announcement_date: '2026-08-27' }),
            notice('past', { announcement_date: '2025-12-11', expire_at: '2026-01-01' }),
        ] }));
        try {
            act(() => root.render(<Announcements session={false} />));
            const groups = [...container.querySelectorAll('.announcement-group')].map((group) => [
                group.querySelector('.announcement-group-title').textContent,
                [...group.querySelectorAll('.announcement-container')].map((node) => node.id),
            ]);
            expect(groups).toEqual([['Pinned', ['pinned-old']], ['Current', ['live']], ['2025', ['past']]]);
            expect(container.querySelector('.icon-thumbtack')).toBeNull();
        } finally {
            cleanup();
        }
    });

    it('keeps drafts and scheduled announcements in the same groups as published ones, with a label', () => {
        const { root, container, cleanup } = createTestRoot();
        const notice = (title, properties) => ({ title, uuid: title, identifier: `home.announcement.${title}`,
            content: 'x', filetype: 'html', status: 'public', ...properties });
        ajax.load.mockImplementation((url, success) => success({ announcements: [
            notice('pinned-draft', { pinned: true, status: 'draft' }),
            notice('new-draft', { status: 'draft', announcement_date: '2026-12-29' }),
            notice('scheduled', { announcement_date: '2026-12-20', publish_at: '2999-01-01' }),
            notice('live', { announcement_date: '2026-08-27' }),
            notice('expired-draft', { status: 'draft', announcement_date: '2019-12-01', expire_at: '2020-01-01' }),
        ] }));
        JWT.getUserInfo.mockReturnValue({ details: { groups: ['admin'] } });
        try {
            act(() => root.render(<Announcements session />));
            const groups = [...container.querySelectorAll('.announcement-group')].map((group) => [
                group.querySelector('.announcement-group-title').textContent,
                [...group.querySelectorAll('.announcement-container')].map((node) => node.id),
            ]);
            expect(groups).toEqual([
                ['Pinned', ['pinned-draft']],
                ['Current', ['new-draft', 'scheduled', 'live']],
                ['2019', ['expired-draft']],
            ]);
            expect([...container.querySelectorAll('.announcement-draft')]).toHaveLength(3);
            expect(container.querySelector('#scheduled .announcement-start').textContent).toBe('Starts 2999-01-01');
        } finally {
            JWT.getUserInfo.mockReset();
            cleanup();
        }
    });

    it('restores filters from the URL, but a permalink starts unfiltered and highlights its card', () => {
        const items = [
            { title: 'First', uuid: '1', identifier: 'home.announcement.first', content: 'a', filetype: 'html', category: 'Policy' },
            { title: 'Second', uuid: '2', identifier: 'home.announcement.second', content: 'b', filetype: 'html', category: 'Feature' },
        ];
        for (const [url, expected] of [
            ['http://localhost/portal-announcements/?category=Feature', ['Second']],
            ['http://localhost/portal-announcements/?category=Feature#first', ['First', 'Second']],
        ]) {
            const { root, container, cleanup } = createTestRoot(url);
            ajax.load.mockImplementation((requested, success) => success({ announcements: items }));
            try {
                act(() => root.render(<Announcements session={false} />));
                const titles = [...container.querySelectorAll('.announcement-container .header')].map((node) => node.firstChild.textContent);
                expect(titles).toEqual(expected);
                const first = container.querySelector('#first');
                expect(first?.classList.contains('highlighted') || false).toBe(url.endsWith('#first'));
                expect(container.querySelector('#second').classList.contains('highlighted')).toBe(false);
            } finally {
                cleanup();
            }
        }
    });

    it('lets admins edit a row in place, without reloading the search-backed list', async () => {
        const items = [
            { title: 'Newer', uuid: '1', identifier: 'home.announcement.newer', announcement_date: '2026-02-01', content: 'a', filetype: 'html' },
            { title: 'Older', uuid: '2', identifier: 'home.announcement.older', announcement_date: '2026-01-01', content: 'b', filetype: 'html' },
        ];
        const { root, container, cleanup } = createTestRoot();
        ajax.load.mockImplementation((url, success) => success({ announcements: items }));
        const titles = () => [...container.querySelectorAll('.announcement-container .header')].map((node) => node.firstChild.textContent);
        const click = (selector) => act(async () => container.querySelector(selector).click());
        const edit = '[aria-label="Edit Older"]';
        try {
            JWT.getUserInfo.mockReturnValue({ details: { groups: ['submitter'] } });
            await act(async () => root.render(<Announcements session key="visitor" />));
            expect(container.querySelector('.announcement-edit')).toBeNull();
            expect(container.querySelector('[aria-label="New announcement"]')).toBeNull();

            JWT.getUserInfo.mockReturnValue({ details: { groups: ['admin'] } });
            await act(async () => root.render(<Announcements session key="admin" />));
            const loads = ajax.load.mock.calls.length;
            await click(edit);
            await click('#close');
            expect(container.querySelector('[role="dialog"]')).toBeNull();
            expect(titles()).toEqual(['Newer', 'Older']);

            await click(edit);
            await click('#save-unread');
            expect(Alerts.queue.mock.lastCall[0]).toMatchObject({ style: 'warning', message: expect.stringContaining('Reload the page') });

            await click(edit);
            await click('#save-newest');
            // Pinned moves it first; a draft stays listed for admins, marked as such.
            expect(titles()).toEqual(['Edited', 'Newer']);
            expect(container.querySelector('#older .announcement-draft')).not.toBeNull();
            expect(Alerts.queue.mock.lastCall[0]).toMatchObject({ style: 'success', message: expect.stringContaining('is a draft') });

            // A new announcement joins the list the same way.
            await click('[aria-label="New announcement"]');
            await click('#save-new');
            expect(titles()).toEqual(['Edited', 'Brand new', 'Newer']);

            await click('[aria-label="Edit Edited"]');
            await click('#save-scheduled');
            expect(titles()).toEqual(['Edited', 'Brand new', 'Newer']);
            expect(container.querySelector('#older .announcement-start')).not.toBeNull();
            expect(ajax.load.mock.calls).toHaveLength(loads);
        } finally {
            JWT.getUserInfo.mockReset();
            cleanup();
        }
    });

    it('shares the daily calendar with Recent Releases, including leap days and selection callbacks', () => {
        const { root, container, cleanup } = createTestRoot();
        const select = jest.fn();
        const day = { key: '2024-02-29', count: 1200, browseQuery: '/search/?date=2024-02-29' };
        try {
            act(() => root.render(<ReleaseCalendar month="2024-02" days={[day]}
                selectedDates={['2024-02-29']} onSelect={select} formatCount={() => '1.2K'} />));
            expect(container.querySelectorAll('.release-day-btn')).toHaveLength(29);
            expect(container.querySelector('.release-calendar-grid').children).toHaveLength(35);
            const leapDay = container.querySelector('[aria-label="February 29, 2024, 1200 files"]');
            expect(leapDay.getAttribute('aria-pressed')).toBe('true');
            expect(leapDay.querySelector('.day-count').textContent).toBe('1.2K');
            expect(container.querySelector('[aria-label="February 28, 2024, 0 files"]').disabled).toBe(true);
            act(() => leapDay.click());
            expect(select).toHaveBeenCalledWith(day);
        } finally {
            cleanup();
        }
    });

});
