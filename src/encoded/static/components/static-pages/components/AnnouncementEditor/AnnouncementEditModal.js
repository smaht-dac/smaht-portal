import React, { useEffect, useState } from 'react';
import Modal from 'react-bootstrap/esm/Modal';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { AnnouncementForm, draftFromItem, emptyDraft } from './index';

/**
 * Edits one announcement on top of the announcements page, or creates one when
 * `announcement` is null.
 * `onSaved` receives the stored item with its rendered content, or null when it
 * was saved but could not be read back. Search results lag behind a save by the
 * indexing time, so the item is read from the database.
 */
export default function AnnouncementEditModal({ announcement, session, onSaved, onClose }) {
    const uuid = announcement?.uuid;
    const title = uuid ? 'Edit announcement' : 'New announcement';
    const [initial, setInitial] = useState(uuid ? null : emptyDraft);
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        if (!uuid) return undefined;
        let cancelled = false;
        ajax.load(`/${uuid}/?frame=object&datastore=database&format=json`, (stored) => {
            if (!cancelled) setInitial(draftFromItem(stored));
        }, 'GET', () => { if (!cancelled) setLoadError(true); });
        return () => { cancelled = true; };
    }, [uuid]);

    const readBack = (saved) => {
        ajax.load(`/${saved.uuid || uuid}/?datastore=database&format=json`, onSaved, 'GET', () => onSaved(null));
    };

    // A click outside must not discard unsaved text.
    return (
        <Modal show onHide={onClose} size="xl" scrollable backdrop="static" keyboard={false}
            className="announcement-edit-modal" aria-labelledby="announcement-edit-modal-title">
            <Modal.Header closeButton>
                <Modal.Title id="announcement-edit-modal-title">{title}</Modal.Title>
            </Modal.Header>
            <Modal.Body className="announcement-editor">
                {loadError ? <p role="alert">Unable to open this announcement.</p>
                    : !initial ? <p role="status">Loading announcement...</p> : (
                        <AnnouncementForm initial={initial} original={announcement} session={session}
                            onCancel={onClose} onSaved={readBack} />
                    )}
            </Modal.Body>
        </Modal>
    );
}
