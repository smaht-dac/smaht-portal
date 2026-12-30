import React from 'react';
import { BasicStaticSectionBody } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/BasicStaticSectionBody';
import { htmlToJSX } from '@hms-dbmi-bgm/shared-portal-components/es/components/util/object';

/** A section as visitors see it. `titleHtml` is for a title with marks in it. */
export function SectionPreview({ title, titleHtml, html }) {
    return (
        <div className="static-section-entry documentation-preview">
            {title || titleHtml ? <h2 className="section-title">{titleHtml ? htmlToJSX(titleHtml) : title}</h2> : null}
            <BasicStaticSectionBody content={html} content_as_html={html} filetype="html" />
        </div>
    );
}
