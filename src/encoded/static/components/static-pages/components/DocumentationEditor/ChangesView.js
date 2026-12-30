import React, { useMemo, useRef, useState } from 'react';
import { SectionPreview } from './SectionPreview';

/** The text as visitors would see it, with everything that differs from the live version marked. */
export default function ChangesView({ compare, live, current }) {
    const { title, html, count } = useMemo(
        () => compare(live, current), [compare, live.title, live.html, current.title, current.html]
    );
    const text = useRef(null);
    const [position, setPosition] = useState(0);

    const show = (next) => {
        const marks = (number) => Array.from(text.current.querySelectorAll(`[data-change="${number}"]`));
        marks(position).forEach((mark) => mark.classList.remove('is-current'));
        marks(next).forEach((mark) => mark.classList.add('is-current'));
        marks(next)[0]?.scrollIntoView({ block: 'center' });
        setPosition(next);
    };

    if (!count) return <p className="text-muted">This text is the same as the live version.</p>;
    return (
        <>
            <div className="documentation-changes-bar">
                <span role="status">{position ? `Change ${position} of ${count}` : `${count} change${count === 1 ? '' : 's'}`}</span>
                <button type="button" className="btn btn-link btn-sm" disabled={position <= 1} onClick={() => show(position - 1)}>Previous change</button>
                <button type="button" className="btn btn-link btn-sm" disabled={position >= count} onClick={() => show(position + 1)}>Next change</button>
                <span className="documentation-changes-legend">
                    <ins>Added</ins> <del>Removed</del> <span className="documentation-diff-format">Formatting changed</span>
                </span>
            </div>
            <div className="documentation-changes" ref={text}>
                <SectionPreview titleHtml={title} html={html} />
            </div>
        </>
    );
}
