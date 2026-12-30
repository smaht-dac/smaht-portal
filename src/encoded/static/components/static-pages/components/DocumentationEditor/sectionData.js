import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

/** Reading and writing the stored StaticSection. Always from the database: the index lags behind a save. */

const CONTENT_FIELDS = ['title', 'body', 'file', 'options'];
const EDITABLE_FILETYPES = ['rst', 'md', 'html'];
export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' };
export const MAX_IMAGE_MB = 5;
const DRAFT_IMAGE_STATUS = 'in review';

export const isEditableSection = (section) => Boolean(section?.uuid && Array.isArray(section['@type'])
    && section['@type'].includes('StaticSection') && EDITABLE_FILETYPES.includes(section.filetype));

export const formatDate = (value) => (value ? new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '');

export const draftLabel = ({ saved_by, date_saved }) => `Draft saved${saved_by ? ` by ${saved_by}` : ''}, ${formatDate(date_saved)}`;

function request(url, method = 'GET', data = null) {
    return new Promise((resolve, reject) => {
        ajax.load(url, resolve, method, reject, data ? JSON.stringify(data) : null);
    });
}

const loadStored = (uuid) => request(`/${uuid}/?frame=raw&datastore=database&format=json`);
export const loadRendered = (uuid) => request(`/${uuid}/?datastore=database&format=json`);

const versionOf = (stored) => stored.last_modified?.date_modified || stored.date_created || '';

/** → { title, html, version, previous, live, draft }; `previous` and `draft` are null when there is none. */
export async function loadSection(uuid) {
    const [stored, rendered, previous, { live, draft }] = await Promise.all([
        loadStored(uuid),
        loadRendered(uuid),
        request(`/${uuid}/@@previous-version?datastore=database&format=json`).catch(() => null),
        request(`/${uuid}/@@draft?datastore=database&format=json`),
    ]);
    return {
        title: stored.title || '',
        // An HTML body is edited as stored, without the link attributes added for display.
        html: rendered.filetype === 'html' && stored.body ? stored.body : rendered.content_as_html || '',
        version: versionOf(stored),
        previous,
        live,
        draft,
    };
}

export function errorMessage(response) {
    const details = (response?.errors || []).map((error) => error.description).filter(Boolean).join(' ');
    return details || response?.detail || response?.description || response?.message || 'The request failed.';
}

/** Resolves with the stored draft. `live` identifies the live text the first draft started from. */
export const saveDraft = (uuid, { live, draft }, { title, html }) => (
    request(`/${uuid}/@@draft`, 'PUT', { title: title.trim(), body: html, version: draft?.version || null, live })
        .then((state) => state.draft)
);

export const discardDraft = (uuid, draft) => request(`/${uuid}/@@draft?version=${draft.version}`, 'DELETE');

/** → { [section uuid]: { saved_by, date_saved } } for the sections of a page that have a draft. */
export const loadDrafts = (pageUuid) => request(`/${pageUuid}/@@section-drafts?datastore=database&format=json`)
    .then(({ drafts }) => drafts);

/** Images stay restricted while they are only in a draft. Whoever can read the section has to see them. */
async function publishImages(html, status) {
    const uuids = new Set(Array.from((html || '').matchAll(/\/images\/([0-9a-f-]{36})\//g), ([, uuid]) => uuid));
    await Promise.all(Array.from(uuids, async (uuid) => {
        const image = await loadStored(uuid).catch(() => null);
        if (image?.status === DRAFT_IMAGE_STATUS && status !== DRAFT_IMAGE_STATUS) await request(`/${uuid}/`, 'PATCH', { status });
    }));
}

/**
 * Replaces the section's content and resolves with the saved item as pages display it.
 * It is a PUT because a PATCH cannot swap `file` for `body`: the schema allows only
 * one of the two and is checked before `delete_fields` is applied.
 */
async function replaceContent(uuid, version, content) {
    const stored = await loadStored(uuid);
    if (versionOf(stored) !== version) {
        throw new Error('Someone else changed the live version after you opened this section. Close this window and edit again to compare.');
    }
    const kept = Object.fromEntries(Object.entries(stored).filter(([field]) => !CONTENT_FIELDS.includes(field)));
    const next = Object.fromEntries(Object.entries(content(stored)).filter(([, value]) => value));
    await publishImages(next.body, stored.status);
    await request(`/${uuid}/`, 'PUT', { ...kept, ...next });
    // Saved at this point; only the refreshed view can be missing.
    return loadRendered(uuid).catch(() => null);
}

/** The server removes the draft when its text goes live. */
export const publishSection = (uuid, version, { title, html }) => replaceContent(uuid, version, (stored) => {return {
    title: title.trim(), body: html, options: { ...stored.options, filetype: 'html' },
};});

export const restoreSection = (uuid, version, previous) => replaceContent(uuid, version, () => (
    Object.fromEntries(CONTENT_FIELDS.map((field) => [field, previous[field]]))
));

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(file);
});

/** Stores an image as an Image item (in S3 on deployed portals) and resolves with its URL. */
export async function uploadImage(uuid, file) {
    const extension = IMAGE_TYPES[file.type];
    if (!extension) throw new Error('Use a PNG, JPEG or GIF image.');
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`Use an image smaller than ${MAX_IMAGE_MB} MB.`);
    const [stored, href] = await Promise.all([loadStored(uuid), readAsDataUrl(file)]);
    const clean = (text) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    // File names of images have to be unique on the portal.
    const name = [clean(stored.identifier || 'section'), Date.now(), clean(file.name.replace(/\.[^.]*$/, ''))]
        .filter(Boolean).join('-');
    const attribution = ['consortia', 'submission_centers'].filter((field) => stored[field]);
    const response = await request('/images/', 'POST', {
        ...Object.fromEntries(attribution.map((field) => [field, stored[field]])),
        status: DRAFT_IMAGE_STATUS,
        attachment: { download: `${name}.${extension}`, href },
    });
    const image = response['@graph'][0];
    return `/images/${image.uuid}/@@download/attachment/${name}.${extension}`;
}
