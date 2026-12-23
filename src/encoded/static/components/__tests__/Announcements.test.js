/* global jest, describe, it, expect */
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import Announcements from '../static-pages/components/Announcements';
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

describe('announcements JSX component', () => {
    it('loads as the visitor and clears previous data when the session changes', () => {
        const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/portal-announcements/' });
        const previous = { window: global.window, document: global.document,
            act: global.IS_REACT_ACT_ENVIRONMENT };
        global.window = dom.window;
        global.document = dom.window.document;
        global.IS_REACT_ACT_ENVIRONMENT = true;
        const { createRoot } = require('react-dom/client');
        const container = document.getElementById('root');
        const root = createRoot(container);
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
            act(() => root.unmount());
            dom.window.close();
            global.window = previous.window;
            global.document = previous.document;
            global.IS_REACT_ACT_ENVIRONMENT = previous.act;
        }
    });
});
