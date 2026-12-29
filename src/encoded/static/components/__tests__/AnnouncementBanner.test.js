/* global jest, describe, it, expect */
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { SiteAnnouncementBanner, bannerKey, refreshBannerAfterSave } from '../static-pages/components/AnnouncementBanner';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    ajax: { load: jest.fn() },
}));

function setup(url = 'http://localhost/browse/') {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url });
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
    return { root, container, dom, cleanup: () => {
        act(() => root.unmount());
        dom.window.close();
        global.window = previous.window;
        global.document = previous.document;
        Object.defineProperty(global, 'navigator', { value: previous.navigator, configurable: true, writable: true });
        global.IS_REACT_ACT_ENVIRONMENT = previous.act;
    } };
}

const banner = {
    uuid: 'b1', identifier: 'home.announcement.maintenance', title: 'Maintenance', summary: 'Down on Friday.',
    announcement_type: 'warning', last_modified: { date_modified: '2026-12-20T10:00:00Z' },
};

describe('site announcement banner', () => {
    it('shows the banner, links to its permalink, and stays dismissed until the announcement is edited', () => {
        const { root, container, cleanup } = setup();
        ajax.load.mockImplementation((url, success) => success({ banner }));
        try {
            act(() => root.render(<SiteAnnouncementBanner session={false} href="http://localhost/browse/" />));
            expect(ajax.load.mock.calls[0][0]).toBe('/announcement-data/?placement=banner&format=json');
            expect(container.querySelector('.announcement-banner.warning').textContent).toContain('MaintenanceDown on Friday.');
            expect(container.querySelector('a').getAttribute('href')).toBe('/portal-announcements#maintenance');
            act(() => container.querySelector('[aria-label="Dismiss announcement"]').click());
            expect(container.querySelector('.announcement-banner')).toBeNull();
            expect(window.localStorage.getItem('smaht-dismissed-announcement-banner')).toBe(bannerKey(banner));

            // Cached for the session: a remount does not refetch and remains dismissed.
            act(() => root.render(null));
            act(() => root.render(<SiteAnnouncementBanner session={false} href="http://localhost/browse/" />));
            expect(ajax.load).toHaveBeenCalledTimes(1);
            expect(container.querySelector('.announcement-banner')).toBeNull();

            // An edit changes the key, so the banner returns.
            window.sessionStorage.clear();
            ajax.load.mockImplementation((url, success) => success({
                banner: { ...banner, last_modified: { date_modified: '2026-12-21T10:00:00Z' } },
            }));
            act(() => root.render(null));
            act(() => root.render(<SiteAnnouncementBanner session={false} href="http://localhost/browse/" />));
            expect(container.querySelector('.announcement-banner')).not.toBeNull();
        } finally {
            cleanup();
        }
    });

    it('refetches when the visitor logs in, and reports whether it is visible on every page', () => {
        const { root, container, cleanup } = setup();
        ajax.load.mockImplementation((url, success) => success({ banner: null }));
        try {
            act(() => root.render(<SiteAnnouncementBanner session={false} href="/browse/" />));
            expect(container.innerHTML).toBe('');
            ajax.load.mockImplementation((url, success) => success({ banner }));
            const onVisibilityChange = jest.fn();
            const visit = (href) => act(() => root.render(
                <SiteAnnouncementBanner session href={href} onVisibilityChange={onVisibilityChange} />
            ));
            visit('/browse/');
            expect(ajax.load).toHaveBeenCalledTimes(2);
            expect(container.querySelector('.announcement-banner')).not.toBeNull();
            expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
            visit('http://localhost/portal-announcements?q=x');
            expect(container.querySelector('.announcement-banner')).not.toBeNull();
            act(() => container.querySelector('[aria-label="Dismiss announcement"]').click());
            expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
        } finally {
            cleanup();
        }
    });

    it('reuses an answer between pages for ten minutes, but not after an announcement is saved', () => {
        const { root, container, cleanup } = setup();
        const minute = 60 * 1000;
        let now = Date.parse('2026-12-29T12:00:00Z');
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        const visit = (href) => act(() => root.render(<SiteAnnouncementBanner session href={href} />));
        ajax.load.mockImplementation((url, success) => success({ banner: null }));
        try {
            visit('/browse/');
            now += 9 * minute;
            visit('/docs/');
            expect(ajax.load).toHaveBeenCalledTimes(1);
            now += 2 * minute;
            visit('/about/');
            expect(ajax.load).toHaveBeenCalledTimes(2);

            // The index still has the old state right after the save, so that answer is not kept.
            refreshBannerAfterSave();
            visit('/browse/');
            expect(ajax.load).toHaveBeenCalledTimes(3);
            expect(container.querySelector('.announcement-banner')).toBeNull();
            ajax.load.mockImplementation((url, success) => success({ banner }));
            now += minute;
            visit('/docs/');
            expect(container.querySelector('.announcement-banner')).not.toBeNull();
            now += 2 * minute;
            visit('/about/');
            visit('/browse/');
            expect(ajax.load).toHaveBeenCalledTimes(5);
        } finally {
            clock.mockRestore();
            cleanup();
        }
    });

    it('shows a banner saved on the same page once it is indexed', () => {
        jest.useFakeTimers();
        const { root, container, cleanup } = setup();
        ajax.load.mockImplementation((url, success) => success({ banner: null }));
        try {
            act(() => root.render(<SiteAnnouncementBanner session href="/portal-announcements" />));
            act(() => refreshBannerAfterSave());
            act(() => jest.advanceTimersByTime(5000));
            expect(container.querySelector('.announcement-banner')).toBeNull();
            ajax.load.mockImplementation((url, success) => success({ banner }));
            act(() => jest.advanceTimersByTime(10000));
            expect(container.querySelector('.announcement-banner')).not.toBeNull();
        } finally {
            cleanup();
            jest.useRealTimers();
        }
    });

    it('removes a banner for network members as soon as they log out', () => {
        const { root, container, cleanup } = setup();
        ajax.load.mockImplementation((url, success) => success({ banner }));
        try {
            act(() => root.render(<SiteAnnouncementBanner session href="/browse/" />));
            expect(container.querySelector('.announcement-banner')).not.toBeNull();
            // Gone even before the server answers, or if it never does.
            ajax.load.mockImplementation(() => {});
            act(() => root.render(<SiteAnnouncementBanner session={false} href="/browse/" />));
            expect(ajax.load).toHaveBeenCalledTimes(2);
            expect(container.querySelector('.announcement-banner')).toBeNull();
        } finally {
            cleanup();
        }
    });
});
