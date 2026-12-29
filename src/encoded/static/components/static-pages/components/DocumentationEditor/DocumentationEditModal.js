import React, { useEffect, useState } from 'react';
import Modal from 'react-bootstrap/esm/Modal';
import { BasicStaticSectionBody } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/BasicStaticSectionBody';
import { errorMessage, loadSection, restoreSection, saveSection, uploadImage } from './sectionData';

const formatDate = (value) => (value ? new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** Loaded on demand so the editor library stays out of the main bundle; null when it could not be loaded. */
function useDocumentationEditor() {
    const [component, setComponent] = useState(undefined);
    useEffect(() => {
        let cancelled = false;
        import(/* webpackChunkName: "documentation-editor" */ 'documentation-editor')
            .then((module) => { if (!cancelled) setComponent(() => module.default); })
            .catch(() => { if (!cancelled) setComponent(() => null); });
        return () => { cancelled = true; };
    }, []);
    return component;
}

function SectionPreview({ title, html }) {
    return (
        <div className="static-section-entry documentation-preview">
            {title ? <h2 className="section-title">{title}</h2> : null}
            <BasicStaticSectionBody content={html} content_as_html={html} filetype="html" />
        </div>
    );
}

/**
 * Edits one documentation section on top of its page. `onSaved` receives the
 * saved item, or null when it was saved but could not be read back.
 */
export default function DocumentationEditModal({ section, onSaved, onClose }) {
    const { uuid } = section;
    const Editor = useDocumentationEditor();
    const [stored, setStored] = useState(null);
    const [title, setTitle] = useState('');
    // The text before any change, and as it is now, both in the form that is saved.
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
            setTitle(loaded.title);
        }, () => { if (!cancelled) setLoadError(true); });
        return () => { cancelled = true; };
    }, [uuid]);

    const changed = Boolean(stored) && original !== null && (title.trim() !== stored.title || html !== original);
    const previous = stored?.previous;

    const submit = (action) => {
        setBusy(true);
        setError(null);
        action().then(onSaved, (reason) => {
            setBusy(false);
            setError(errorMessage(reason));
        });
    };
    const close = () => {
        if (busy || (changed && !window.confirm('Discard your changes?'))) return;
        onClose();
    };

    let body;
    if (loadError) body = <p role="alert">Unable to open this section.</p>;
    else if (Editor === null) body = <p role="alert">The text editor could not be loaded. Reload the page and try again.</p>;
    else if (!stored || !Editor) body = <p role="status">Loading section...</p>;
    else {
        body = (
            <div className="announcement-editor-form">
                <div className="announcement-editor-header">
                    <div className="btn-group btn-group-sm" role="group" aria-label="View">
                        {[['edit', 'Edit'], ['preview', 'Preview'], ...(previous ? [['previous', 'Previous version']] : [])].map(([value, label]) => (
                            <button key={value} type="button" aria-pressed={view === value}
                                className={`btn ${view === value ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setView(value)}>{label}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="announcement-editor-scroll">
                    {error ? <div className="alert alert-danger" role="alert">{error}</div> : null}
                    {/* Stays mounted in the other views, so the text editor keeps its state. */}
                    <div className={view === 'edit' ? '' : 'd-none'}>
                        <div className="announcement-editor-field">
                            <label htmlFor="documentation-title" className="form-label">Section title (optional)</label>
                            <input id="documentation-title" className="form-control" value={title} onChange={(event) => setTitle(event.target.value)} />
                        </div>
                        <div className="announcement-editor-field">
                            <label id="documentation-text-label" className="form-label">Text</label>
                            <Editor html={stored.html} onChange={setHtml}
                                onReady={(initial) => { setOriginal(initial); setHtml(initial); }}
                                onUpload={(file) => { setError(null); return uploadImage(uuid, file); }}
                                onError={(reason) => setError(errorMessage(reason))} />
                        </div>
                    </div>
                    {view === 'preview' ? <SectionPreview title={title.trim()} html={html || ''} /> : null}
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
                    <span className="form-text m-0">{view === 'previous' ? 'Restoring replaces the live text.' : 'Changes are live as soon as you save.'}</span>
                    {busy ? <span role="status">Saving...</span> : null}
                    <button type="button" className="btn btn-link announcement-editor-cancel" disabled={busy} onClick={close}>Cancel</button>
                    {view === 'previous' ? (
                        <button type="button" className="btn btn-primary" disabled={busy}
                            onClick={() => submit(() => restoreSection(uuid, stored.version, previous))}>Restore this version
                        </button>
                    ) : (
                        <button type="button" className="btn btn-primary" disabled={busy || !changed}
                            onClick={() => submit(() => saveSection(uuid, stored.version, { title, html }))}>Save
                        </button>
                    )}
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
