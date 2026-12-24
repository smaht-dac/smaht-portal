/* global jest, describe, it, expect */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { columnExtensionMap, canEditResult } from '../browse/columnExtensionMap';

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    JWT: { getUserInfo: jest.fn() },
}));
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/browse/components/table-commons', () => ({
    basicColumnExtensionMap: {
        display_title: { title: 'Title', order: -100, render: (result) => <a href={result['@id']}>{result.display_title}</a> },
    },
    // The real wrapper adds the detail toggle and passes link/onClick to its children.
    DisplayTitleColumnWrapper: ({ children, result }) => (
        <>
            <div className="toggle-detail-button-container" />
            {require('react').Children.map(children, (child) => require('react').cloneElement(child, { result, link: result['@id'] }))}
        </>
    ),
    DisplayTitleColumnDefault: ({ result, link }) => <div className="title-block"><a href={link}>{result.display_title}</a></div>,
}));

const announcement = {
    '@id': '/announcements/u1/', '@type': ['Announcement', 'UserContent', 'Item'], display_title: 'Data Retraction',
    principals_allowed: { view: ['system.Everyone'], edit: ['group.admin'] },
};
const render = (result) => renderToStaticMarkup(columnExtensionMap.display_title.render(result, {}));

describe('search table edit link', () => {
    it('is offered on announcement rows only to users in an editing group', () => {
        JWT.getUserInfo.mockReturnValue({ details: { groups: ['admin'] } });
        expect(canEditResult(announcement)).toBe(true);
        const html = render(announcement);
        // The toggle stays a direct sibling of the title, as portal CSS expects.
        expect(html).toMatch(/^<div class="toggle-detail-button-container"><\/div><div class="search-result-title-with-edit">/);
        expect(html).toContain('<div class="title-block"><a href="/announcements/u1/">Data Retraction</a></div>');
        expect(html).toContain('<a href="/announcements/u1/?currentAction=edit" class="search-result-edit-link" aria-label="Edit Data Retraction">Edit</a>');

        // Other item types keep the standard title cell.
        expect(render({ ...announcement, '@type': ['File', 'Item'] })).toBe('<a href="/announcements/u1/">Data Retraction</a>');

        JWT.getUserInfo.mockReturnValue({ details: { groups: [] } });
        expect(render(announcement)).not.toContain('currentAction=edit');
        JWT.getUserInfo.mockReturnValue(null);
        expect(canEditResult(announcement)).toBe(false);
        expect(canEditResult({ '@type': ['Announcement'] })).toBe(false);
    });
});
