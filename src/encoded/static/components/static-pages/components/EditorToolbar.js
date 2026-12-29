import React from 'react';

export function ToolbarButton({ label, icon, active = false, disabled = false, onClick }) {
    return (
        <button type="button" className={`btn btn-sm${active ? ' active' : ''}`} title={label} aria-label={label}
            aria-pressed={!!active} disabled={disabled} onClick={onClick}>
            <i className={`icon icon-fw icon-${icon} fas`} aria-hidden="true" />
        </button>
    );
}

export function editLink(editor) {
    const previous = editor.getAttributes('link').href || '';
    const href = window.prompt('Link URL (a portal path such as /browse, or https://...)', previous);
    if (href === null) return;
    const chain = editor.chain().focus().extendMarkRange('link');
    if (!href.trim()) chain.unsetLink().run();
    else chain.setLink({ href: href.trim() }).run();
}
