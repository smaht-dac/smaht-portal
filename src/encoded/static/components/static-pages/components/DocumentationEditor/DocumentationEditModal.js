import React, { useEffect, useState } from 'react';
import Modal from 'react-bootstrap/esm/Modal';
import ChangesView from './ChangesView';
import { SectionPreview } from './SectionPreview';
import { discardDraft, draftLabel, errorMessage, formatDate, loadSection, publishSection, restoreSection, saveDraft, uploadImage } from './sectionData';

/** Loaded on demand so the editor library stays out of the main bundle; null when it could not be loaded. */
function useDocumentationEditor() {
    const [loaded, setLoaded] = useState(undefined);
    useEffect(() => {
        let cancelled = false;
        import(/* webpackChunkName: "documentation-editor" */ 'documentation-editor')
            .then((module) => { if (!cancelled) setLoaded(module); })
            .catch(() => { if (!cancelled) setLoaded(null); });
        return () => { cancelled = true; };
    }, []);
    return loaded;
}

/**
 * Edits one documentation section on top of its page. Admins share one draft per
 * section, which `onDraftChange` receives (null once there is none). `onSaved`
 * receives the published item, or null when it could not be read back.
 */
export default function DocumentationEditModal({ section, onDraftChange, onSaved, onClose }) {
    const { uuid } = section;
    const editorModule = useDocumentationEditor();
    const Editor = editorModule && editorModule.default;
    const [stored, setStored] = useState(null);
    // Fixed once loaded: the text editor starts from it.
    const [initialHtml, setInitialHtml] = useState('');
    const [title, setTitle] = useState('');
    // The text last saved, and as it is now, both in the form that is saved.
    const [savedTitle, setSavedTitle] = useState('');
    const [original, setOriginal] = useState(null);
    const [html, setHtml] = useState(null);
    const [view, setView] = useState('edit');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        let cancelled = false;
        loadSection(uuid).then((loaded) => {
            if (cancelled) return;
            setStored(loaded);
            setInitialHtml(loaded.draft ? loaded.draft.body : loaded.html);
            setTitle((loaded.draft || loaded).title);
            setSavedTitle((loaded.draft || loaded).title);
        }, () => { if (!cancelled) setLoadError(true); });
        return () => { cancelled = true; };
    }, [uuid]);

    const changed = Boolean(stored) && original !== null && (title.trim() !== savedTitle || html !== original);
    const previous = stored?.previous;
    const draft = stored?.draft;
    const isEditing = ['edit', 'preview', 'changes'].includes(view);

    const submit = (action) => {
        setBusy(true);
        setError(null);
        action().then(() => setBusy(false), (reason) => {
            setBusy(false);
            setError(errorMessage(reason));
        });
    };
    const storeDraft = async () => {
        const saved = await saveDraft(uuid, stored, { title, html });
        setStored((current) => {return { ...current, draft: saved };});
        setSavedTitle(saved.title);
        setOriginal(saved.body);
        onDraftChange(saved);
    };
    // Goes through the draft, so the text is kept if publishing fails and a newer draft is not skipped.
    const publish = async () => {
        await storeDraft();
        const item = await publishSection(uuid, stored.version, { title, html });
        onDraftChange(null);
        onSaved(item);
    };
    const restore = async () => onSaved(await restoreSection(uuid, stored.version, previous));
    const discard = () => {
        if (!window.confirm('Discard this draft for everyone? The live version stays as it is.')) return;
        submit(async () => {
            await discardDraft(uuid, draft);
            onDraftChange(null);
            onClose();
        });
    };
    const close = () => {
        if (busy || (changed && !window.confirm('Discard your changes?'))) return;
        onClose();
    };

    let footnote = 'Visitors see your changes when you publish them.';
    if (view === 'previous') footnote = 'Restoring replaces the live version.';
    else if (view === 'live') footnote = 'This is what visitors see now.';
    else if (draft) footnote = `${draftLabel(draft)}. Visitors still see the live version.`;

    let body;
    if (loadError) body = <p role="alert">Unable to open this section.</p>;
    else if (Editor === null) body = <p role="alert">The text editor could not be loaded. Reload the page and try again.</p>;
    else if (!stored || !Editor) body = <p role="status">Loading section...</p>;
    else {
        body = (
            <div className="announcement-editor-form">
                <div className="announcement-editor-header">
                    <div className="btn-group btn-group-sm" role="group" aria-label="View">
                        {[['edit', 'Edit'], ['preview', 'Preview'], ...(draft || changed ? [['changes', 'Changes']] : []), ...(draft ? [['live', 'Live version']] : []), ...(previous ? [['previous', 'Previous version']] : [])].map(([value, label]) => (
                            <button key={value} type="button" aria-pressed={view === value}
                                className={`btn ${view === value ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setView(value)}>{label}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="announcement-editor-scroll">
                    {error ? <div className="alert alert-danger" role="alert">{error}</div> : null}
                    {draft?.live_changed ? (
                        <div className="alert alert-warning" role="alert">
                            The live version changed after this draft was started. Publishing the draft replaces it.
                        </div>
                    ) : null}
                    {/* Stays mounted in the other views, so the text editor keeps its state. */}
                    <div className={view === 'edit' ? '' : 'd-none'}>
                        <div className="announcement-editor-field">
                            <label htmlFor="documentation-title" className="form-label">Section title (optional)</label>
                            <input id="documentation-title" className="form-control" value={title} onChange={(event) => setTitle(event.target.value)} />
                        </div>
                        <div className="announcement-editor-field">
                            <label id="documentation-text-label" className="form-label">Text</label>
                            <Editor html={initialHtml} onChange={setHtml}
                                onReady={(initial) => { setOriginal(initial); setHtml(initial); }}
                                onUpload={(file) => { setError(null); return uploadImage(uuid, file); }}
                                onError={(reason) => setError(errorMessage(reason))} />
                        </div>
                    </div>
                    {view === 'preview' ? <SectionPreview title={title.trim()} html={html || ''} /> : null}
                    {view === 'changes' ? <ChangesView compare={editorModule.compareDocuments} live={stored} current={{ title, html: html || '' }} /> : null}
                    {view === 'live' ? <SectionPreview title={stored.title} html={stored.html} /> : null}
                    {view === 'previous' ? (
                        <>
                            <p className="text-muted">
                                The section before its last change{previous.last_modified?.date_modified ? `, saved ${formatDate(previous.last_modified.date_modified)}` : ''}.
                            </p>
                            <SectionPreview title={previous.title} html={previous.content_as_html || previous.content || ''} />
                        </>
                    ) : null}
                </div>
                <div className="announcement-editor-actions">
                    <span className="form-text m-0">{footnote}</span>
                    {busy ? <span role="status">Saving...</span> : null}
                    <button type="button" className="btn btn-link announcement-editor-cancel" disabled={busy} onClick={close}>{changed ? 'Cancel' : 'Close'}</button>
                    {view === 'previous' ? (
                        <button type="button" className="btn btn-primary" disabled={busy}
                            onClick={() => submit(restore)}>Restore this version
                        </button>
                    ) : null}
                    {isEditing ? (
                        <>
                            {draft ? <button type="button" className="btn btn-link" disabled={busy} onClick={discard}>Discard draft</button> : null}
                            <button type="button" className="btn btn-outline-primary" disabled={busy || !changed}
                                onClick={() => submit(storeDraft)}>Save draft
                            </button>
                            <button type="button" className="btn btn-primary" disabled={busy || original === null || !(changed || draft)}
                                onClick={() => submit(publish)}>Publish
                            </button>
                        </>
                    ) : null}
                </div>
            </div>
        );
    }

    // A click outside must not discard unsaved text.
    return (
        <Modal show onHide={close} size="xl" scrollable backdrop="static" keyboard={false} enforceFocus={false}
            className="announcement-edit-modal documentation-edit-modal" aria-labelledby="documentation-edit-title">
            <Modal.Header closeButton>
                <Modal.Title id="documentation-edit-title">Edit section</Modal.Title>
            </Modal.Header>
            <Modal.Body className="announcement-editor">{body}</Modal.Body>
        </Modal>
    );
}
