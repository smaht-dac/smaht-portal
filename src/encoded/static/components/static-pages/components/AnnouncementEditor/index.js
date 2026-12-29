import React, { useEffect, useState } from 'react';
import ReactTooltip from 'react-tooltip';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { BasicStaticSectionBody } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/BasicStaticSectionBody';
import { navigate } from '../../../util';
import SMaHTSubmissionView from '../../../forms/SMaHTSubmissionView';
import { AnnouncementCard, AnnouncementsSection } from '../../HomePage/AnnouncementsSection';
import { AnnouncementBanner, refreshBannerAfterSave } from '../AnnouncementBanner';
import { replaceString } from '../../placeholders';
import {
    CATEGORIES, IDENTIFIER_PREFIX, audienceOf, isScheduled, slugify, statusForAudience,
} from '../announcementUtils';

// SMaHT consortium (master-inserts/consortium.json); attribution for new announcements.
export const SMAHT_CONSORTIUM = '358aed10-9b9d-4e26-ab84-4bd162da182b';
export const SUMMARY_LIMIT = 200;
const AUDIENCES = [['everyone', 'Everyone'], ['network', 'Network members']];
const SEVERITIES = [['info', 'Information'], ['feature', 'New feature'], ['warning', 'Important']];

// Fields the form edits; anything left empty is removed from the item on save.
export const EDITABLE_FIELDS = [
    'title', 'category', 'announcement_type', 'announcement_date', 'summary', 'body', 'cta_label', 'cta_url',
    'featured', 'pinned', 'show_as_banner', 'publish_at', 'expire_at',
];
const BOOLEAN_FIELDS = ['featured', 'pinned', 'show_as_banner'];
// Optional fields that may be cleared; identifier/title/body are required by the form instead.
const CLEARABLE_FIELDS = ['category', 'announcement_type', 'announcement_date', 'summary', 'cta_label', 'cta_url',
    'publish_at', 'expire_at'];

const today = () => new Date().toISOString().slice(0, 10);

export function emptyDraft() {
    return {
        title: '', category: '', announcement_type: 'info', announcement_date: today(), summary: '', body: '',
        cta_label: '', cta_url: '', featured: true, pinned: false, show_as_banner: false,
        publish_at: '', expire_at: '', identifier: '', filetype: 'md', status: 'draft',
        audience: 'everyone',
    };
}

/** Item (frame=object) → form state. */
export function draftFromItem(item) {
    const draft = emptyDraft();
    EDITABLE_FIELDS.forEach((field) => {
        if (item[field] === undefined) {
            if (BOOLEAN_FIELDS.includes(field)) draft[field] = false;
            else if (field !== 'announcement_type') draft[field] = '';
            return;
        }
        draft[field] = item[field];
    });
    return {
        ...draft,
        uuid: item.uuid,
        identifier: item.identifier || '',
        status: item.status,
        // A stored draft does not record its audience, so publishing it asks again.
        audience: audienceOf(item.status),
        filetype: item.options?.filetype || (item.file ? 'file' : 'html'),
        options: item.options || {},
        hasFile: Boolean(item.file),
    };
}

export function generatedIdentifier(draft) {
    const slug = slugify(draft.title) || 'announcement';
    return `${IDENTIFIER_PREFIX}${slug}${draft.announcement_date ? `-${draft.announcement_date}` : ''}`;
}

/** Form state → { body: properties to send, deleteFields: optional fields to clear }. */
export function payloadFromDraft(draft, status) {
    const body = {};
    const deleteFields = [];
    EDITABLE_FIELDS.forEach((field) => {
        let value = draft[field];
        if (BOOLEAN_FIELDS.includes(field)) {
            body[field] = Boolean(value);
            return;
        }
        if (typeof value === 'string') value = value.trim();
        if (value === '' || value === undefined || value === null) {
            if (draft.uuid && CLEARABLE_FIELDS.includes(field)) deleteFields.push(field);
            return;
        }
        body[field] = value;
    });
    if (draft.filetype === 'md') body.options = { ...(draft.options || {}), filetype: 'md' };
    if (draft.filetype === 'jsx' || draft.filetype === 'html' || draft.filetype === 'file') delete body.body;
    body.status = status;
    if (!draft.uuid) {
        body.identifier = draft.identifier.trim() || generatedIdentifier(draft);
        body.section_type = 'Announcement';
        body.consortia = [SMAHT_CONSORTIUM];
    } else if (draft.identifier.trim()) {
        body.identifier = draft.identifier.trim();
    }
    return { body, deleteFields };
}

/** Client-side checks that match the schema, so authors see problems before saving. */
export function validateDraft(draft, publishing = false) {
    const errors = {};
    if (publishing && !draft.audience) errors.audience = 'Choose who can see it.';
    if (!draft.title.trim()) errors.title = 'Add a title.';
    if (draft.filetype === 'md' && !draft.body.trim()) errors.body = 'Write the announcement text.';
    if (draft.summary.length > SUMMARY_LIMIT) errors.summary = `Keep the summary under ${SUMMARY_LIMIT} characters.`;
    if (Boolean(draft.cta_label.trim()) !== Boolean(draft.cta_url.trim())) {
        errors[draft.cta_label.trim() ? 'cta_url' : 'cta_label'] = 'A link needs both a label and a URL.';
    } else if (draft.cta_url.trim() && !/^(\/|https?:\/\/)/.test(draft.cta_url.trim())) {
        errors.cta_url = 'Use a portal path starting with / or a full https:// address.';
    }
    if (draft.show_as_banner && !draft.expire_at) errors.expire_at = 'A site banner needs an end date.';
    if (draft.publish_at && draft.expire_at && draft.expire_at < draft.publish_at) {
        errors.expire_at = 'The end date must be on or after the start date.';
    }
    return errors;
}

/** Snovault validation errors → { field: message }. */
export function serverErrors(response) {
    const errors = {};
    (response?.errors || []).forEach((error) => {
        const name = Array.isArray(error.name) ? error.name[0] : error.name;
        const description = error.description || 'Invalid value.';
        const field = EDITABLE_FIELDS.includes(name) || name === 'identifier' ? name
            : EDITABLE_FIELDS.find((candidate) => description.includes(candidate)) || 'form';
        errors[field] = errors[field] ? `${errors[field]} ${description}` : description;
    });
    if (!Object.keys(errors).length) errors.form = response?.description || 'The announcement could not be saved.';
    return errors;
}

function previewAnnouncement(draft, original) {
    const markdown = draft.filetype === 'md';
    return {
        ...draft,
        identifier: draft.identifier || generatedIdentifier(draft),
        title: draft.title || 'Untitled announcement',
        status: statusForAudience(draft.audience, draft.status),
        content: markdown ? draft.body : original?.content || draft.body,
        content_as_html: markdown ? undefined : original?.content_as_html,
        filetype: markdown ? 'md' : draft.filetype,
    };
}

function placementSummary(draft) {
    const where = ['on the Announcements page'];
    if (draft.featured) where.unshift('on the homepage');
    if (draft.show_as_banner) where.unshift('in a banner at the top of every page');
    const places = where.length > 1 ? `${where.slice(0, -1).join(', ')} and ${where[where.length - 1]}` : where[0];
    const from = isScheduled(draft) ? `from ${draft.publish_at}` : 'now';
    const until = draft.expire_at ? ` End date: ${draft.expire_at}.` : '';
    return `It will appear ${places} ${from}.${until}`;
}

function Field({ id, label, hint, error, children }) {
    return (
        <div className={`announcement-editor-field${error ? ' has-error' : ''}`}>
            <label htmlFor={id} id={`${id}-label`} className="form-label">{label}</label>
            {children}
            {hint && !error ? <div className="form-text" id={`${id}-hint`}>{hint}</div> : null}
            {error ? <div className="invalid-feedback d-block" id={`${id}-error`}>{error}</div> : null}
        </div>
    );
}

/**
 * Loaded on demand so the editor library stays out of the main bundle.
 * Returns undefined while loading and null when it could not be loaded.
 */
function useRichTextEditor() {
    const [component, setComponent] = useState(undefined);
    useEffect(() => {
        let cancelled = false;
        import(/* webpackChunkName: "announcement-rich-text-editor" */ 'announcement-rich-text-editor')
            .then((module) => { if (!cancelled) setComponent(() => module.default); })
            .catch(() => { if (!cancelled) setComponent(() => null); });
        return () => { cancelled = true; };
    }, []);
    return component;
}

export function AnnouncementForm({ initial, original = null, session, onSaved, onCancel, save = saveAnnouncement }) {
    const [draft, setDraft] = useState(initial);
    const [errors, setErrors] = useState({});
    const [saving, setSaving] = useState(false);
    const [previewing, setPreviewing] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [bodySource, setBodySource] = useState('markdown');
    const [editorKey, setEditorKey] = useState(0);
    const RichTextEditor = useRichTextEditor();
    const set = (field) => (event) => {
        const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
        setDraft((current) => {return { ...current, [field]: value };});
    };
    const isLegacy = draft.filetype !== 'md';
    const convertible = draft.filetype === 'html' && !draft.hasFile && !/<[A-Z]/.test(draft.body || '');
    const announcement = previewAnnouncement(draft, original);

    const submit = (status) => {
        const found = validateDraft(draft, status !== 'draft');
        setErrors(found);
        setConfirming(false);
        if (Object.keys(found).length) {
            setPreviewing(false);
            return;
        }
        setSaving(true);
        save(draft, status, (item) => {
            setSaving(false);
            onSaved(item, status);
        }, (response) => {
            setSaving(false);
            setErrors(serverErrors(response));
            setPreviewing(false);
        });
    };

    const convert = () => {
        setDraft((current) => {return { ...current, filetype: 'md' };});
        setBodySource('html');
        setEditorKey((key) => key + 1);
    };

    const errorProps = (field) => (errors[field] ? { 'aria-invalid': true, 'aria-describedby': `ae-${field}-error` } : {});

    // Updating a published item needs no second step, unless more people will see it.
    const publishedTo = draft.uuid ? audienceOf(draft.status) : '';
    const publishStatus = statusForAudience(draft.audience, draft.status);
    const widening = publishedTo === 'network' && draft.audience === 'everyone';
    const statusTip = (status) => `Saves with status “${status}”`;
    const publishTip = publishStatus ? statusTip(publishStatus) : 'Choose who can see it first';
    // The buttons swap when confirming: register the new ones and drop a tooltip left open.
    useEffect(() => {
        ReactTooltip.hide();
        ReactTooltip.rebuild();
    }, [confirming]);
    const publish = () => {
        if (publishedTo && !widening) {
            submit(publishStatus);
            return;
        }
        const found = validateDraft(draft, true);
        setErrors(found);
        if (Object.keys(found).length) setPreviewing(false);
        else setConfirming(true);
    };

    return (
        <div className="announcement-editor-form">
            <div className="announcement-editor-header">
                <h3>{draft.uuid ? 'Edit announcement' : 'New announcement'}</h3>
                <div className="btn-group btn-group-sm" role="group" aria-label="View">
                    {[[false, 'Edit'], [true, 'Preview']].map(([value, label]) => (
                        <button key={label} type="button" aria-pressed={previewing === value}
                            className={`btn ${previewing === value ? 'btn-primary' : 'btn-outline-primary'}`}
                            onClick={() => setPreviewing(value)}>{label}
                        </button>
                    ))}
                </div>
            </div>
            <div className="announcement-editor-scroll">
                {errors.form ? <div className="alert alert-danger" role="alert">{errors.form}</div> : null}
                {/* Stays mounted while previewing, so the text editor keeps its state. */}
                <div className={`announcement-editor-columns${previewing ? ' d-none' : ''}`}>
                    <div className="announcement-editor-content">
                        <Field id="ae-title" label="Title" error={errors.title}>
                            <input id="ae-title" className="form-control" value={draft.title} onChange={set('title')} {...errorProps('title')} />
                        </Field>
                        <Field id="ae-body" label="Text" error={errors.body}>
                            {isLegacy ? (
                                <div className="announcement-editor-legacy">
                                    <div className="announcement-editor-legacy-text">
                                        <BasicStaticSectionBody content={announcement.content || ''}
                                            content_as_html={announcement.content_as_html} filetype={announcement.filetype}
                                            placeholderReplacementFxn={replaceString} session={session} />
                                    </div>
                                    <div className="announcement-editor-legacy-action">
                                        <span>
                                            {convertible ? (RichTextEditor === null
                                                ? 'The text editor could not be loaded. Reload the page to edit this text.'
                                                : 'Written as HTML. Convert it to edit it here, then check the preview.')
                                                : 'Uses portal components, so only the advanced editor can change this text.'}
                                        </span>
                                        {convertible ? (
                                            // The rich text editor does the conversion; without it raw HTML would be saved.
                                            <button type="button" className="btn btn-sm btn-outline-primary"
                                                disabled={!RichTextEditor} onClick={convert}>Convert to editable text
                                            </button>
                                        ) : draft.uuid ? (
                                            <a className="btn btn-sm btn-outline-primary" href={`/${draft.uuid}/?currentAction=edit&advanced=true`}>Open advanced editor</a>
                                        ) : null}
                                    </div>
                                </div>
                            ) : RichTextEditor ? (
                                <RichTextEditor key={editorKey} id="ae-body" value={draft.body} sourceFormat={bodySource}
                                    invalid={Boolean(errors.body)}
                                    onChange={(markdown) => setDraft((current) => {return { ...current, body: markdown };})} />
                            ) : (
                                <textarea id="ae-body" className="form-control" rows={8} value={draft.body}
                                    onChange={set('body')} {...errorProps('body')} aria-label="Text (Markdown)" />
                            )}
                        </Field>
                        <Field id="ae-summary" label="Summary (optional)"
                            hint={`Replaces the text on the homepage and in the banner. ${draft.summary.length}/${SUMMARY_LIMIT}`}
                            error={errors.summary}>
                            <input id="ae-summary" className="form-control" value={draft.summary} onChange={set('summary')}
                                maxLength={SUMMARY_LIMIT + 50} {...errorProps('summary')} />
                        </Field>
                        <div className="announcement-editor-row">
                            <Field id="ae-cta-label" label="Link label (optional)" error={errors.cta_label}>
                                <input id="ae-cta-label" className="form-control" value={draft.cta_label} onChange={set('cta_label')}
                                    placeholder="See Full List" {...errorProps('cta_label')} />
                            </Field>
                            <Field id="ae-cta-url" label="Link URL" error={errors.cta_url}>
                                <input id="ae-cta-url" className="form-control" value={draft.cta_url} onChange={set('cta_url')}
                                    placeholder="/retracted-files or https://..." {...errorProps('cta_url')} />
                            </Field>
                        </div>
                    </div>
                    <div className="announcement-editor-settings">
                        <Field id="ae-audience" label="Who can see it" error={errors.audience}>
                            <select id="ae-audience" className="form-select" value={draft.audience} onChange={set('audience')}
                                data-tip={publishTip}
                                {...errorProps('audience')}>
                                {!draft.audience ? <option value="">Choose...</option> : null}
                                {AUDIENCES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                        </Field>
                        <div className="announcement-editor-row">
                            <Field id="ae-category" label="Category" error={errors.category}>
                                <select id="ae-category" className="form-select" value={draft.category} onChange={set('category')}>
                                    <option value="">No category</option>
                                    {CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                                </select>
                            </Field>
                            <Field id="ae-type" label="Style" error={errors.announcement_type}>
                                <select id="ae-type" className="form-select" value={draft.announcement_type} onChange={set('announcement_type')}>
                                    {SEVERITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                </select>
                            </Field>
                        </div>
                        <Field id="ae-date" label="Date shown" error={errors.announcement_date}>
                            <input id="ae-date" type="date" className="form-control" value={draft.announcement_date}
                                onChange={set('announcement_date')} />
                        </Field>
                        <fieldset className="announcement-editor-placement">
                            <legend className="form-label">Where it appears</legend>
                            {[['featured', 'Homepage', 'Among the first three'],
                                ['pinned', 'Pin to top', 'Listed before all others'],
                                ['show_as_banner', 'Site banner', 'On every page; needs an end date']]
                                .map(([field, label, hint]) => (
                                    <div className="form-check" key={field}>
                                        <input id={`ae-${field}`} type="checkbox" className="form-check-input" checked={!!draft[field]}
                                            onChange={set(field)} aria-describedby={`ae-${field}-hint`} />
                                        <label htmlFor={`ae-${field}`} className="form-check-label">{label}</label>
                                        <div className="form-text mt-0" id={`ae-${field}-hint`}>{hint}</div>
                                        {errors[field] ? <div className="invalid-feedback d-block">{errors[field]}</div> : null}
                                    </div>
                                ))}
                        </fieldset>
                        <div className="announcement-editor-row announcement-editor-dates">
                            <Field id="ae-publish" label="Start date" hint="Empty: right away" error={errors.publish_at}>
                                <input id="ae-publish" type="date" className="form-control" value={draft.publish_at} onChange={set('publish_at')} />
                            </Field>
                            <Field id="ae-expire" label="End date" hint="Last day as current" error={errors.expire_at}>
                                <input id="ae-expire" type="date" className="form-control" value={draft.expire_at} onChange={set('expire_at')}
                                    {...errorProps('expire_at')} />
                            </Field>
                        </div>
                        <details className="announcement-editor-advanced">
                            <summary>Advanced</summary>
                            <Field id="ae-identifier" label="Identifier" hint={draft.uuid ? 'Changing it breaks existing links.'
                                : `Leave empty to use ${generatedIdentifier(draft)}`} error={errors.identifier}>
                                <input id="ae-identifier" className="form-control" value={draft.identifier}
                                    placeholder={generatedIdentifier(draft)} onChange={set('identifier')} />
                            </Field>
                        </details>
                    </div>
                </div>
                {previewing ? <AnnouncementPreview announcement={announcement} draft={draft} session={session} /> : null}
            </div>
            <div className="announcement-editor-actions">
                {confirming ? (
                    <div className="announcement-editor-confirm" role="alertdialog" aria-labelledby="ae-confirm-text">
                        <div id="ae-confirm-text" className="alert alert-warning py-2 mb-0">
                            <strong className="d-block">
                                Publish “{announcement.title}” to {draft.audience === 'network' ? 'network members only' : 'everyone, including visitors who are not logged in'}?
                            </strong>
                            {placementSummary(draft)}
                        </div>
                        <button type="button" className="btn btn-outline-secondary" onClick={() => setConfirming(false)}>Cancel</button>
                        <button type="button" className="btn btn-primary" disabled={saving} data-tip={publishTip}
                            onClick={() => submit(publishStatus)}>Publish
                        </button>
                    </div>
                ) : (
                    <>
                        <button type="button" className="btn btn-outline-secondary" disabled={saving} data-tip={statusTip('draft')}
                            onClick={() => submit('draft')}>
                            {draft.uuid && draft.status !== 'draft' ? 'Unpublish (save as draft)' : 'Save draft'}
                        </button>
                        {saving ? <span role="status">Saving...</span> : null}
                        <button type="button" className="btn btn-link announcement-editor-cancel" onClick={onCancel}>Cancel</button>
                        <button type="button" className="btn btn-primary" disabled={saving} data-tip={publishTip} onClick={publish}>
                            {publishedTo ? 'Update' : 'Publish'}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

/** Every place the announcement appears, at the size visitors see it. */
function AnnouncementPreview({ announcement, draft, session }) {
    const off = (option) => <p className="text-muted mb-0">Not shown here. Turn on “{option}” to use it.</p>;
    return (
        <div className="announcement-editor-preview">
            <section>
                <h4>Announcements page</h4>
                <div className="announcements-archive announcement-preview-archive">
                    <AnnouncementCard announcement={announcement} session={session} />
                </div>
            </section>
            <section>
                <h4>Homepage</h4>
                {draft.featured ? (
                    <div className="homepage-wrapper announcement-preview-homepage">
                        <div className="homepage-contents">
                            <div className="container">
                                <div className="notifications-panel">
                                    <AnnouncementsSection announcements={[announcement]} session={session} />
                                </div>
                            </div>
                        </div>
                    </div>
                ) : off('Homepage')}
            </section>
            <section>
                <h4>Site banner</h4>
                {draft.show_as_banner ? <AnnouncementBanner announcement={announcement} /> : off('Site banner')}
            </section>
        </div>
    );
}

/** POST a new announcement or PATCH an existing one; empty optional fields are deleted. */
export function saveAnnouncement(draft, status, onSuccess, onError) {
    const { body, deleteFields } = payloadFromDraft(draft, status);
    const url = draft.uuid
        ? `/${draft.uuid}/${deleteFields.length ? `?delete_fields=${deleteFields.join(',')}` : ''}`
        : '/announcements/';
    ajax.load(url, (response) => {
        refreshBannerAfterSave();
        onSuccess(response['@graph']?.[0] || response);
    }, draft.uuid ? 'PATCH' : 'POST', onError, JSON.stringify(body));
}

export const LIST_PATH = '/search/?type=Announcement';

/**
 * Create/edit view for announcements, used in place of SubmissionView for the
 * search page's "Create New" (`currentAction=add`) and the item's Edit action.
 * The list itself is the standard search page. `&advanced=true` keeps the
 * generic SubmissionView available, e.g. for JSX bodies.
 */
export default function AnnouncementEditView(props) {
    const { context, currentAction } = props;
    // Navigating between announcements reuses this view; start each one fresh.
    return <AnnouncementEditViewBody key={`${currentAction}:${context?.uuid || ''}`} {...props} />;
}

function AnnouncementEditViewBody(props) {
    const { context, currentAction, href, session } = props;
    const adding = currentAction === 'add';
    const advanced = !adding && /[?&]advanced=true(&|$)/.test(href || '');
    const [editing, setEditing] = useState(adding ? { initial: emptyDraft(), original: null } : null);
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        if (adding || advanced || !context?.uuid) return undefined;
        let cancelled = false;
        // The page frame has calculated content; the form edits the stored properties.
        ajax.load(`/${context.uuid}/?frame=object&datastore=database&format=json`, (stored) => {
            if (!cancelled) setEditing({ initial: draftFromItem(stored), original: context });
        }, 'GET', () => { if (!cancelled) setLoadError(true); });
        return () => { cancelled = true; };
    }, [adding, advanced, context?.uuid]);

    if (advanced) return <SMaHTSubmissionView {...props} />;
    const back = () => navigate(adding ? LIST_PATH : context['@id']);
    return (
        <div className="container-wide announcement-editor">
            {loadError ? <p role="alert">Unable to open this announcement.</p>
                : !editing ? <p role="status">Loading announcement...</p> : (
                    <AnnouncementForm initial={editing.initial} original={editing.original} session={session}
                        onCancel={back} onSaved={(item) => navigate(item['@id'] || `/${item.uuid}/`)} />
                )}
        </div>
    );
}
