import React, { useEffect } from 'react';
import { useEditor, useEditorState, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { ToolbarButton, editLink } from '../EditorToolbar';

/**
 * WYSIWYG editor whose output is always Markdown, the format the portal stores
 * and renders with markdown-to-jsx. Only formatting that round-trips through
 * Markdown is offered.
 */
export const EXTENSIONS = [
    StarterKit.configure({
        heading: { levels: [4] },
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        strike: false,
        underline: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    }),
    Markdown,
];

const TOOLBAR = [
    { label: 'Bold', icon: 'bold', run: (chain) => chain.toggleBold(), active: (editor) => editor.isActive('bold') },
    { label: 'Italic', icon: 'italic', run: (chain) => chain.toggleItalic(), active: (editor) => editor.isActive('italic') },
    { label: 'Heading', icon: 'heading', run: (chain) => chain.toggleHeading({ level: 4 }), active: (editor) => editor.isActive('heading') },
    { label: 'Bulleted list', icon: 'list-ul', run: (chain) => chain.toggleBulletList(), active: (editor) => editor.isActive('bulletList') },
    { label: 'Numbered list', icon: 'list-ol', run: (chain) => chain.toggleOrderedList(), active: (editor) => editor.isActive('orderedList') },
];

export default function RichTextEditor({ value = '', sourceFormat = 'markdown', onChange, id, invalid = false }) {
    const editor = useEditor({
        extensions: EXTENSIONS,
        content: value,
        contentType: sourceFormat,
        immediatelyRender: false,
        editorProps: {
            attributes: {
                class: 'announcement-rich-text-content form-control',
                role: 'textbox',
                'aria-multiline': 'true',
                ...(id ? { 'aria-labelledby': `${id}-label` } : {}),
                ...(invalid ? { 'aria-invalid': 'true' } : {}),
            },
        },
        onUpdate: ({ editor: current }) => onChange(current.getMarkdown()),
    });

    // Converting legacy HTML: report the Markdown equivalent once loaded.
    useEffect(() => {
        if (editor && sourceFormat === 'html') onChange(editor.getMarkdown());
    }, [editor, sourceFormat]);

    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => (current ? {
            active: TOOLBAR.map((button) => button.active(current)),
            link: current.isActive('link'),
        } : null),
    });

    return (
        <div className="announcement-rich-text">
            <div className="announcement-rich-text-toolbar" role="toolbar" aria-label="Formatting">
                {TOOLBAR.map((button, index) => (
                    <ToolbarButton key={button.label} label={button.label} icon={button.icon} active={state?.active[index]}
                        disabled={!editor} onClick={() => button.run(editor.chain().focus()).run()} />
                ))}
                <ToolbarButton label="Link" icon="link" active={state?.link} disabled={!editor} onClick={() => editLink(editor)} />
            </div>
            <EditorContent editor={editor} />
        </div>
    );
}
