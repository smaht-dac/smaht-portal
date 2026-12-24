/* global jest, describe, it, expect */
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import Announcements from '../static-pages/components/Announcements';
import { ReleaseBucket } from '../static-pages/components/ReleaseBucket';
import { ReleaseCalendar } from '../static-pages/components/ReleaseCalendar';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    ajax: { load: jest.fn() },
    JWT: { getUserInfo: jest.fn() },
}));
jest.mock('../static-pages/placeholders', () => ({ replaceString: (content) => content }));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime', () => ({
    LocalizedTime: ({ timestamp }) => <time>{timestamp}</time>,
}));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util/object', () => ({
    htmlToJSX: require('html-react-parser').default || require('html-react-parser'),
}));

function createTestRoot() {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/portal-announcements/' });
    const previous = { window: global.window, document: global.document,
        act: global.IS_REACT_ACT_ENVIRONMENT };
    global.window = dom.window;
    global.document = dom.window.document;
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

    it('filters the monthly timeline, pages through older months, and keeps legacy and undated announcements accessible', () => {
        const { root, container, cleanup } = createTestRoot();
        let complete;
        ajax.load.mockImplementation((url, success) => { complete = success; });
        const announcement = (uuid, dates) => ({ uuid, title: uuid, content: uuid, filetype: 'html', ...dates });
        const titles = () => [...container.querySelectorAll('.announcement-container .header')].map((node) => node.firstChild.textContent);
        const click = (button) => act(() => button.click());
        const monthButton = (label) => container.querySelector(`[aria-label^="${label}"]`);
        const option = (label) => [...container.querySelectorAll('.release-bucket-btn')]
            .find((button) => button.textContent.includes(label));
        try {
            act(() => root.render(<Announcements session={false} />));
            act(() => complete({ announcements: [
                announcement('August first', { announcement_date: '2026-08-01' }),
                announcement('August second', { announcement_date: '2026-08-27' }),
                announcement('UTC January', { publish_at: '2025-12-31T23:30:00-02:00' }),
                announcement('December notice', { announcement_date: '2025-12-11' }),
                announcement('Legacy September', { publish_at: '2024-09-27T15:57:30-04:00' }),
                announcement('Undated notice', {}),
            ] }));
            expect(titles()).toHaveLength(6);
            expect(container.querySelector('.announcement-date-scope').textContent).toBe('All dates · 6 announcements');
            expect(container.querySelector('.announcement-reset-date')).toBeNull();
            expect(container.querySelector('.recent-releases-matrix-header h3').textContent).toBe('All announcements');
            expect(container.querySelector('.recent-releases-matrix-header .recent-releases-subtitle').textContent).toBe('6 announcements');
            click(monthButton('August 2026, 2 announcements'));
            expect(titles()).toEqual(['August first', 'August second']);
            expect(container.querySelector('.recent-releases-matrix-header h3').textContent).toBe('Announcements: August 2026');
            expect(container.querySelector('.recent-releases-matrix-header .recent-releases-subtitle').textContent).toBe('2 announcements');
            expect(monthButton('August 2026').getAttribute('aria-pressed')).toBe('true');
            const navigation = (label) => [...container.querySelectorAll('.release-month-nav button')]
                .find((button) => button.textContent === label);
            expect(navigation('Newer').disabled).toBe(true);
            click(navigation('Older'));
            click(monthButton('January 2026, 1 announcement'));
            expect(titles()).toEqual(['UTC January']);
            click(monthButton('December 2025, 1 announcement'));
            expect(titles()).toEqual(['December notice']);
            expect(container.querySelector('.recent-releases-matrix-header .recent-releases-subtitle').textContent).toBe('1 announcement');
            click(navigation('Newer'));
            expect(monthButton('August 2026')).not.toBeNull();
            click(navigation('Older'));
            click(navigation('Older'));
            click(navigation('Older'));
            expect(navigation('Older').disabled).toBe(true);
            expect(monthButton('January 2025').disabled).toBe(true);
            click(monthButton('September 2024, 1 announcement'));
            expect(titles()).toEqual(['Legacy September']);
            click(option('Without a date'));
            expect(titles()).toEqual(['Undated notice']);
            expect(container.querySelector('.announcement-reset-date').textContent).toContain('View all announcements');
            click(container.querySelector('.announcement-reset-date'));
            expect(titles()).toHaveLength(6);
            expect(container.querySelector('.announcement-reset-date')).toBeNull();
            expect(monthButton('August 2026')).not.toBeNull();
        } finally {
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

    it('switches between daily and monthly announcement filters without losing date context', () => {
        const { root, container, cleanup } = createTestRoot();
        let complete;
        ajax.load.mockImplementation((url, success) => { complete = success; });
        const notice = (title, dates) => ({ title, uuid: title, content: title, filetype: 'html', ...dates });
        const titles = () => [...container.querySelectorAll('.announcement-container .header')].map((node) => node.firstChild.textContent);
        const click = (button) => act(() => button.click());
        const view = (label) => [...container.querySelectorAll('[aria-label="Announcement date view"] button')]
            .find((button) => button.textContent === label);
        try {
            act(() => root.render(<Announcements session={false} />));
            act(() => complete({ announcements: [
                notice('February first', { announcement_date: '2024-02-01' }),
                notice('Leap day first', { announcement_date: '2024-02-29' }),
                notice('Leap day second', { announcement_date: '2024-02-29' }),
                notice('March first', { announcement_date: '2024-03-01' }),
                notice('UTC March', { publish_at: '2024-02-29T23:30:00-02:00' }),
            ] }));
            click(view('Daily'));
            expect(view('Daily').getAttribute('aria-pressed')).toBe('true');
            expect(container.querySelectorAll('.release-calendar-grid')).toHaveLength(2);
            expect(container.querySelector('[aria-label="February 28, 2024, 0 announcements"]').disabled).toBe(true);
            click(container.querySelector('[aria-label="February 29, 2024, 2 announcements"]'));
            expect(titles()).toEqual(['Leap day first', 'Leap day second']);
            expect(container.querySelector('.recent-releases-matrix-header h3').textContent).toBe('Announcements: February 29, 2024');
            click(view('Monthly'));
            expect(titles()).toEqual(['February first', 'Leap day first', 'Leap day second']);
            expect(container.querySelector('.recent-releases-matrix-header h3').textContent).toBe('Announcements: February 2024');
            click(view('Daily'));
            expect(titles()).toEqual(['Leap day first', 'Leap day second']);
            click(container.querySelector('[aria-label="March 1, 2024, 2 announcements"]'));
            expect(titles()).toEqual(['March first', 'UTC March']);
            click(container.querySelector('[aria-label="Show announcements from February 2024"]'));
            expect(view('Monthly').getAttribute('aria-pressed')).toBe('true');
            expect(titles()).toHaveLength(3);
        } finally {
            cleanup();
        }
    });
});
