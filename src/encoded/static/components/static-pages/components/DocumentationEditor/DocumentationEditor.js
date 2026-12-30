import React, { useEffect, useRef, useState } from 'react';
import { useEditor, useEditorState, EditorContent, NodeViewWrapper, ReactNodeViewRenderer as reactNodeViewRenderer } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Fragment } from '@tiptap/pm/model';
import { htmlToJSX } from '@hms-dbmi-bgm/shared-portal-components/es/components/util/object';
import { ToolbarButton, editLink } from '../EditorToolbar';
import {
    ADMONITION_KINDS, DocumentImage, RawHtml, admonitionKind, buildExtensions, emptyTable, toEditor, toStored,
} from './documentModel';
import { IMAGE_TYPES } from './sectionData';

// Part of this lazily loaded module because it needs the editor's document model.
export { compareDocuments } from './compareDocuments';

const HEADING_LEVELS = [2, 3, 4, 5];

const BUTTONS = [
    { label: 'Bold', icon: 'bold', name: 'bold', run: (chain) => chain.toggleBold() },
    { label: 'Italic', icon: 'italic', name: 'italic', run: (chain) => chain.toggleItalic() },
    { label: 'Inline code', icon: 'code', name: 'code', run: (chain) => chain.toggleCode() },
    { label: 'Bulleted list', icon: 'list-ul', name: 'bulletList', run: (chain) => chain.toggleBulletList() },
    { label: 'Numbered list', icon: 'list-ol', name: 'orderedList', run: (chain) => chain.toggleOrderedList() },
    { label: 'Code block', icon: 'terminal', name: 'codeBlock', run: (chain) => chain.toggleCodeBlock() },
];
const TABLE_ACTIONS = [
    ['Add row', 'addRowAfter'], ['Add column', 'addColumnAfter'], ['Delete row', 'deleteRow'],
    ['Delete column', 'deleteColumn'], ['Delete table', 'deleteTable'],
];

// Typing in a block's own fields must not reach the editor around it.
const ownEvents = { stopEvent: ({ event }) => /^(INPUT|TEXTAREA|BUTTON|LABEL)$/.test(event.target.tagName) };

/** A block the editor cannot represent: shown as visitors see it, changed through its HTML. */
function RawHtmlView({ node, updateAttributes }) {
    const [draft, setDraft] = useState(null);
    const editing = draft !== null;
    const finish = () => {
        updateAttributes({ html: draft });
        setDraft(null);
    };
    return (
        <NodeViewWrapper className="documentation-html-block">
            <div className="documentation-block-bar" contentEditable={false}>
                <span>HTML block</span>
                {editing ? (
                    <>
                        <button type="button" className="btn btn-link btn-sm" onClick={() => setDraft(null)}>Cancel</button>
                        <button type="button" className="btn btn-link btn-sm" onClick={finish}>Apply</button>
                    </>
                ) : <button type="button" className="btn btn-link btn-sm" onClick={() => setDraft(node.attrs.html)}>Edit HTML</button>}
            </div>
            {editing ? (
                <textarea className="form-control font-monospace" rows={12} value={draft} aria-label="HTML"
                    onChange={(event) => setDraft(event.target.value)} />
            ) : <div contentEditable={false} onClickCapture={(event) => event.preventDefault()}>{htmlToJSX(node.attrs.html)}</div>}
        </NodeViewWrapper>
    );
}

function ImageView({ node, selected, updateAttributes }) {
    const { values } = node.attrs;
    const set = (changes) => updateAttributes({ values: { ...values, ...changes } });
    return (
        <NodeViewWrapper className={`documentation-image${selected ? ' is-selected' : ''}`}>
            <div className={values.wrap === 'figure' || values.caption ? 'figure' : ''} data-drag-handle contentEditable={false}>
                <img src={values.src} alt={values.alt} className={values.class || undefined}
                    width={values.width || undefined} height={values.height || undefined} />
                {values.caption ? <p className="caption">{values.caption}</p> : null}
            </div>
            <div className="documentation-image-fields" contentEditable={false}>
                <label>Description for screen readers
                    <input className="form-control form-control-sm" value={values.alt || ''} onChange={(event) => set({ alt: event.target.value })} />
                </label>
                <label>Caption
                    <input className="form-control form-control-sm" value={values.caption || ''}
                        onChange={(event) => set({ caption: event.target.value, ...(event.target.value ? { wrap: 'figure' } : {}) })} />
                </label>
                <label>Link
                    <input className="form-control form-control-sm" value={values.link || ''} onChange={(event) => set({ link: event.target.value })} />
                </label>
            </div>
        </NodeViewWrapper>
    );
}

export const EXTENSIONS = buildExtensions({
    rawHtml: RawHtml.extend({ addNodeView() { return reactNodeViewRenderer(RawHtmlView, ownEvents); } }),
    documentImage: DocumentImage.extend({ addNodeView() { return reactNodeViewRenderer(ImageView, ownEvents); } }),
});

function findAdmonition(state) {
    const { $from } = state.selection;
    for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type.name === 'admonition') return { node: $from.node(depth), position: $from.before(depth) };
    }
    return null;
}

/** Changes the admonition at the cursor, wraps the selected blocks in a new one, or (kind '') removes it. */
export function setAdmonition(editor, kind) {
    const { state, view } = editor;
    const { admonition, admonitionTitle } = state.schema.nodes;
    const label = (value) => ADMONITION_KINDS.find(([name]) => name === value)?.[1] || '';
    const title = (value) => admonitionTitle.create(null, state.schema.text(label(value)));
    const current = findAdmonition(state);
    const transaction = state.tr;
    if (current) {
        const { node, position } = current;
        const from = admonitionKind(node.attrs.class);
        let content = node.content.cut(node.firstChild.nodeSize);
        if (kind) {
            const untouched = node.firstChild.textContent === label(from);
            content = Fragment.from(untouched ? title(kind) : node.firstChild).append(content);
            const className = [...node.attrs.class.split(' ').filter((name) => name !== from), kind].join(' ');
            transaction.replaceWith(position, position + node.nodeSize, admonition.create({ ...node.attrs, class: className }, content));
            transaction.setSelection(TextSelection.near(transaction.doc.resolve(Math.min(state.selection.from, transaction.doc.content.size))));
        } else {
            transaction.replaceWith(position, position + node.nodeSize, content);
        }
    } else {
        if (!kind) return false;
        const { $from, $to } = state.selection;
        const range = $from.blockRange($to);
        if (!range) return false;
        const blocks = [];
        range.parent.forEach((child, _, index) => { if (index >= range.startIndex && index < range.endIndex) blocks.push(child); });
        const content = Fragment.from([title(kind), ...blocks]);
        // E.g. headings, which the table of contents only finds outside admonitions.
        if (!admonition.validContent(content)
            || !range.parent.canReplaceWith(range.startIndex, range.endIndex, admonition)) return false;
        transaction.replaceWith(range.start, range.end, admonition.create({ class: `admonition ${kind}` }, content));
        const inside = range.start + 1 + content.firstChild.nodeSize;
        transaction.setSelection(TextSelection.near(transaction.doc.resolve(inside)));
    }
    view.dispatch(transaction.scrollIntoView());
    view.focus();
    return true;
}

/** WYSIWYG editor for documentation HTML; `onChange` receives HTML in the form it is stored. */
export default function DocumentationEditor({ html, onReady, onChange, onUpload, onError }) {
    const [source] = useState(() => toEditor(html));
    const [uploading, setUploading] = useState(false);
    const fileInput = useRef(null);
    const insertImages = useRef(null);
    const stored = (editorHtml) => toStored(editorHtml, source.className);

    const editor = useEditor({
        extensions: EXTENSIONS,
        content: source.html,
        immediatelyRender: false,
        editorProps: {
            attributes: {
                class: `${source.className || 'md-container'} documentation-editor-text`,
                role: 'textbox',
                'aria-multiline': 'true',
                'aria-labelledby': 'documentation-text-label',
            },
            handlePaste: (view, event) => insertImages.current(event.clipboardData?.files),
            handleDrop: (view, event, slice, moved) => !moved && insertImages.current(event.dataTransfer?.files),
        },
        onUpdate: ({ editor: current }) => onChange(stored(current.getHTML())),
    });

    // Saving is offered once the text differs from this.
    useEffect(() => { onReady(stored(source.html)); }, []);

    insertImages.current = (files) => {
        const images = Array.from(files || []).filter((file) => file.type.startsWith('image/'));
        if (!images.length || !editor) return false;
        setUploading(true);
        (async () => {
            try {
                for (const file of images) {
                    // One at a time, so the images keep their order.
                    // eslint-disable-next-line no-await-in-loop
                    const src = await onUpload(file);
                    if (editor.isDestroyed) return;
                    editor.chain().focus().insertContent({ type: 'documentImage', attrs: { values: { src, alt: '' } } }).run();
                }
            } catch (error) {
                onError(error);
            }
            setUploading(false);
        })();
        return true;
    };

    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => {
            if (!current) return null;
            const admonition = findAdmonition(current.state);
            return {
                active: BUTTONS.map(({ name }) => current.isActive(name)),
                link: current.isActive('link'),
                level: current.isActive('heading') ? String(current.getAttributes('heading').level) : '',
                kind: admonition ? admonitionKind(admonition.node.attrs.class) : '',
                table: current.isActive('table'),
            };
        },
    });
    const run = (command) => command(editor.chain().focus()).run();
    const levels = state?.level && !HEADING_LEVELS.includes(Number(state.level))
        ? [Number(state.level), ...HEADING_LEVELS] : HEADING_LEVELS;

    return (
        <div className="announcement-rich-text documentation-editor">
            <div className="announcement-rich-text-toolbar" role="toolbar" aria-label="Formatting">
                <select className="form-select form-select-sm" aria-label="Text style" value={state?.level || ''} disabled={!editor}
                    onChange={({ target: { value } }) => run((chain) => (value ? chain.setNode('heading', { level: Number(value) }) : chain.setParagraph()))}>
                    <option value="">Text</option>
                    {levels.map((level) => <option key={level} value={level}>Heading {level}</option>)}
                </select>
                {BUTTONS.map((button, index) => (
                    <ToolbarButton key={button.label} label={button.label} icon={button.icon} active={state?.active[index]}
                        disabled={!editor} onClick={() => run(button.run)} />
                ))}
                <ToolbarButton label="Link" icon="link" active={state?.link} disabled={!editor} onClick={() => editLink(editor)} />
                <ToolbarButton label="Image" icon="image" disabled={!editor || uploading} onClick={() => fileInput.current.click()} />
                <ToolbarButton label="Table" icon="table" active={state?.table} disabled={!editor || state?.table}
                    onClick={() => run((chain) => chain.insertContent(emptyTable()))} />
                <select className="form-select form-select-sm" aria-label="Admonition" value={state?.kind || ''} disabled={!editor}
                    onChange={({ target: { value } }) => {
                        if (!setAdmonition(editor, value)) onError(new Error('An admonition can hold text, lists, code and images, but not headings.'));
                    }}>
                    <option value="">{state?.kind ? 'Remove admonition' : 'Admonition'}</option>
                    {ADMONITION_KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
                </select>
                {uploading ? <span role="status">Uploading image...</span> : null}
                <input ref={fileInput} type="file" className="d-none" accept={Object.keys(IMAGE_TYPES).join(',')} aria-label="Choose an image"
                    onChange={({ target }) => { insertImages.current(target.files); target.value = ''; }} />
            </div>
            {state?.table ? (
                <div className="announcement-rich-text-toolbar" role="toolbar" aria-label="Table">
                    {TABLE_ACTIONS.map(([label, command]) => (
                        <button key={label} type="button" className="btn btn-sm" onClick={() => run((chain) => chain[command]())}>{label}</button>
                    ))}
                </div>
            ) : null}
            <EditorContent editor={editor} className="static-section-entry" />
        </div>
    );
}
