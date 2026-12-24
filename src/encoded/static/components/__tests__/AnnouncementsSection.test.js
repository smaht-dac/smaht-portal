/* global jest, describe, it, expect, beforeEach */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnnouncementsSection } from '../static-pages/HomePage/AnnouncementsSection';
import { CurrentUserProfileLink } from '../static-pages/components/CurrentUserProfileLink';
import { AnnouncementsList } from '../static-pages/components/Announcements';
import { JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import inserts from '../../../tests/data/master-inserts/announcement.json';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    JWT: { getUserInfo: jest.fn() },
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
    it('marks pinned cards in both the homepage and announcement list', () => {
        const announcements = [{ ...seededAnnouncements[0], pinned: true }];
        for (const element of [<AnnouncementsSection announcements={announcements} />,
            <AnnouncementsList announcements={announcements} />]) {
            expect(renderToStaticMarkup(element)).toContain('aria-label="Pinned announcement"');
        }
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
});
