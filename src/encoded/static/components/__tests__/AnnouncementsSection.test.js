/* global jest, describe, it, expect, beforeEach */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnnouncementCard, AnnouncementsSection } from '../static-pages/HomePage/AnnouncementsSection';
import { CurrentUserProfileLink } from '../static-pages/components/CurrentUserProfileLink';
import { AnnouncementsList } from '../static-pages/components/Announcements';
import { JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import inserts from '../../../tests/data/master-inserts/announcement.json';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    JWT: { getUserInfo: jest.fn() },
}));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts', () => ({
    Alerts: { queue: jest.fn(), deQueue: jest.fn() },
}));

jest.mock(
    '@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime',
    () => ({
        LocalizedTime: ({ timestamp }) => <time>{timestamp}</time>,
    })
);

// Keep the real StaticSection renderer, with a lightweight HTML parser in place
// of the shared utility bundle (which also imports unrelated browser UI).
jest.mock(
    '@hms-dbmi-bgm/shared-portal-components/es/components/util/object',
    () => ({ htmlToJSX: require('html-react-parser').default || require('html-react-parser') })
);

// The portal registry imports every visualization. Limit that registry here to
// the profile placeholder while exercising the real JSX parser and bindings.
jest.mock('../static-pages/placeholders', () => ({
    replaceString: (content, props) => {
        const JsxParser = require('react-jsx-parser').default;
        const { CurrentUserProfileLink } = require('../static-pages/components/CurrentUserProfileLink');
        return (
            <JsxParser
                jsx={content}
                bindings={props}
                components={{ CurrentUserProfileLink }}
                renderInWrapper={false}
            />
        );
    },
}));

const seededAnnouncements = inserts
    .filter((item) => item.section_type === 'Announcement' && !item.expire_at)
    .map((item) => ({ ...item, content: item.body, filetype: item.options.filetype }));

describe('homepage announcements', () => {
    it('marks pinned cards on the homepage and groups them in the announcement list', () => {
        const announcements = [{ ...seededAnnouncements[0], pinned: true }];
        expect(renderToStaticMarkup(<AnnouncementsSection announcements={announcements} />))
            .toContain('aria-label="Pinned announcement"');
        const archive = renderToStaticMarkup(<AnnouncementsList announcements={announcements} />);
        expect(archive).toContain('class="announcement-group-title">Pinned</h2>');
        expect(archive).not.toContain('aria-label="Pinned announcement"');
        expect(renderToStaticMarkup(<AnnouncementsSection announcements={seededAnnouncements} />))
            .not.toContain('aria-label="Pinned announcement"');
    });

    beforeEach(() => JWT.getUserInfo.mockReset());

    it('keeps the archive accessible when there are no active announcements', () => {
        const html = renderToStaticMarkup(<AnnouncementsSection />);
        expect(html).toContain('href="/portal-announcements"');
        expect(html).not.toContain('announcement-container');
    });

    it('preserves the two existing cards, styles, dates and rich content', () => {
        const html = renderToStaticMarkup(
            <AnnouncementsSection announcements={seededAnnouncements} session={false} />
        );
        expect(html).toContain('announcement-container feature');
        expect(html).toContain('announcement-container warning');
        expect(html).toContain('Data Release Mailing List');
        expect(html).toContain('New Access Regulation');
        expect(html).toContain('<time>2026-08-27</time>');
        expect(html).toContain('<time>2026-03-30</time>');
        expect(html).toContain('<b>monthly email notifications</b>');
        expect(html).toContain('<b>MUST</b>');
        expect(html).toContain('Profile page');
        expect(html).not.toContain('/users/');
    });

    it('resolves the profile link for the current session and removes it on logout', () => {
        JWT.getUserInfo.mockReturnValue({ details: { uuid: 'visitor-one' } });
        const render = (session) => renderToStaticMarkup(
            <AnnouncementsSection announcements={seededAnnouncements} session={session} />
        );
        expect(render(true)).toContain('<a href="/users/visitor-one/">Profile page</a>');
        JWT.getUserInfo.mockReturnValue({ details: { uuid: 'visitor-two' } });
        expect(render(true)).toContain('/users/visitor-two/');
        expect(render(false)).not.toContain('/users/');
    });

    it('defaults to info, omits missing dates and renders Markdown', () => {
        const html = renderToStaticMarkup(
            <AnnouncementsSection announcements={[
                { identifier: 'md', title: 'Markdown', content: '**Important**', filetype: 'md' },
            ]} />
        );
        expect(html).toContain('announcement-container info');
        expect(html).toContain('<strong>Important</strong>');
        expect(html).not.toContain('<time>');
    });

    it('uses converted RST content from the item', () => {
        const html = renderToStaticMarkup(
            <AnnouncementsSection announcements={[
                { identifier: 'rst', content: 'raw', content_as_html: '<strong>Converted</strong>', filetype: 'rst' },
            ]} />
        );
        expect(html).toContain('<strong>Converted</strong>');
    });

    it('uses plain text when the logged-in user details are unresolved', () => {
        expect(renderToStaticMarkup(<CurrentUserProfileLink session />)).toBe('Profile page');
    });

    it('shows an archive link once and renders the archive with the same cards', () => {
        const homepage = renderToStaticMarkup(<AnnouncementsSection announcements={seededAnnouncements} />);
        expect(homepage.match(/href="\/portal-announcements"/g)).toHaveLength(1);
        const archive = renderToStaticMarkup(<AnnouncementsList announcements={seededAnnouncements} />);
        expect(archive).toContain('Data Release Mailing List');
        expect(archive).toContain('New Access Regulation');
        expect(archive).not.toContain('Back to home');
        expect(archive).not.toContain('View all announcements');
    });

    it('renders a clear empty archive', () => {
        const html = renderToStaticMarkup(<AnnouncementsList announcements={[]} />);
        expect(html).toContain('No announcements have been published yet.');
    });

    it('shows at most three compact cards, using the summary with a permalink when there is one', () => {
        const items = ['one', 'two', 'three', 'four'].map((name, index) => ({
            identifier: `home.announcement.${name}`, uuid: name, title: name, content: `<b>${name} full text</b>`, filetype: 'html',
            ...(index === 0 ? { summary: 'Short one', category: 'Policy' } : {}),
        }));
        const html = renderToStaticMarkup(<AnnouncementsSection announcements={items} />);
        expect(html.match(/announcement-container/g)).toHaveLength(3);
        expect(html).not.toContain('four');
        expect(html).toContain('Short one');
        expect(html).not.toContain('one full text');
        expect(html).toContain('<b>two full text</b>');
        expect(html).toContain('<a href="/portal-announcements#one" class="announcement-read-more">Read more</a>');
        expect(html).not.toContain('<span class="announcement-meta"></span>');
        expect(html).not.toContain('#two');
        // Category is archive-only to keep the homepage panel short.
        expect(html).not.toContain('Policy');
    });

    it('renders the link button from the CTA fields, opening external links in a new tab', () => {
        const base = { identifier: 'home.announcement.cta', title: 'CTA', content: 'x', filetype: 'html' };
        const internal = renderToStaticMarkup(<AnnouncementCard announcement={{ ...base, cta_label: 'See Full List', cta_url: '/retracted-files' }} />);
        expect(internal).toContain('<a href="/retracted-files" class="announcement-cta">See Full List</a>');
        const external = renderToStaticMarkup(<AnnouncementCard announcement={{ ...base, cta_label: 'Docs', cta_url: 'https://smaht.org/' }} />);
        expect(external).toContain('target="_blank"');
        expect(renderToStaticMarkup(<AnnouncementCard announcement={{ ...base, cta_label: 'Half' }} />)).not.toContain('announcement-cta');
    });

    it('gives archive cards a permalink anchor and category', () => {
        const html = renderToStaticMarkup(<AnnouncementCard announcement={{
            identifier: 'home.announcement.data-retraction-2025-12-11', title: 'Data Retraction', category: 'Data Retraction',
            announcement_date: '2025-12-11', content: 'x', filetype: 'html',
        }} />);
        expect(html).toContain('id="data-retraction-2025-12-11"');
        expect(html).toContain('<span class="announcement-category" data-category="Data Retraction">Data Retraction</span>');
    });

    it('falls back to the publish date when an announcement has no announcement date', () => {
        const base = { identifier: 'home.announcement.legacy', title: 'Legacy', content: 'x', filetype: 'html' };
        expect(renderToStaticMarkup(<AnnouncementCard announcement={{ ...base, publish_at: '2024-09-27' }} />))
            .toContain('<time>2024-09-27</time>');
        expect(renderToStaticMarkup(<AnnouncementCard announcement={{ ...base, publish_at: '2024-09-27', announcement_date: '2024-10-01' }} />))
            .toContain('<time>2024-10-01</time>');
        expect(renderToStaticMarkup(<AnnouncementCard announcement={base} />)).not.toContain('<time>');
    });
});
