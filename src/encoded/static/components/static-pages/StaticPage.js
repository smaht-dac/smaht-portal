'use strict';

import React, { Suspense, lazy, useEffect } from 'react';
import PropTypes from 'prop-types';
import _ from 'underscore';
import memoize from 'memoize-one';
import { compiler } from 'markdown-to-jsx';
import {
    MarkdownHeading,
    TableOfContents,
    NextPreviousPageSection,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/TableOfContents';
import {
    console,
    JWT,
    object,
    memoizedUrlParse,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { StaticPageBase } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/StaticPageBase';
import { Alerts } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts';
import { replaceString as replacePlaceholderString } from './placeholders';
import { draftLabel, isEditableSection, loadDrafts } from './components/DocumentationEditor/sectionData';

const DocumentationEditModal = lazy(() => import('./components/DocumentationEditor/DocumentationEditModal'));

/** Text of a parsed HTML node, including text inside nested tags such as `<pre><code>`. */
const textOfNodes = (nodes) =>
    (nodes || []).map((node) => (node.type === 'text' ? node.data : textOfNodes(node.children))).join('');

/** NOT SHARED */

/**
 * Converts context.content into different format if necessary and returns copy of context with updated 'content'.
 * Currently only converts Markdown content (if a context.content[] item has 'filetype' === 'md'). Others may follow.
 *
 * @param {Object} context - Context provided from back-end, including all properties.
 */
export const parseSectionsContent = memoize(function (context) {
    const { content: contextContent = [] } = context;

    const markdownCompilerOptions = {
        // Override basic header elements with MarkdownHeading to allow it to be picked up by TableOfContents
        overrides: _.object(
            _.map(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], function (type) {
                // => { type : { component, props } }
                return [
                    type,
                    {
                        component: MarkdownHeading,
                        props: { type: type },
                    },
                ];
            })
        ),
    };

    const jsxCompilerOptions = {
        replace: (domNode) => {
            if (
                ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].indexOf(domNode.name) >= 0
            ) {
                const children = _.pluck(domNode.children, 'data');
                const title =
                    TableOfContents.textFromReactChildren(children) || '';
                if (title.replace('-', '').trim().length === 0) {
                    return domNode;
                }
                const props = object.attributesToProps(domNode.attribs);
                return (
                    <MarkdownHeading {...props} type={domNode.name}>
                        {children}
                    </MarkdownHeading>
                );
            } else if (domNode.type === 'tag' && domNode.name === 'pre') {
                const children = textOfNodes(domNode.children);
                const className = domNode.attribs.class;
                return (
                    <div style={{ position: 'relative' }}>
                        <object.CopyWrapper
                            value={children}
                            className={(className || '') + ' mt-2'}
                            wrapperElement="pre"
                            whitespace={false}>
                            {children}
                        </object.CopyWrapper>
                    </div>
                );
            }
        },
    };

    function parse(section) {
        if (
            Array.isArray(section['@type']) &&
            section['@type'].some((type) => type === 'StaticSection' || type === 'Announcement')
        ) {
            // StaticSection Parsing
            if (
                section.filetype === 'md' &&
                typeof section.content === 'string' &&
                !section.content_as_html
            ) {
                section = _.extend({}, section, {
                    content: compiler(section.content, markdownCompilerOptions),
                });
            } else if (
                (section.filetype === 'html' ||
                    section.filetype === 'rst' ||
                    section.filetype === 'md') &&
                (typeof section.content_as_html === 'string' ||
                    typeof section.content === 'string')
            ) {
                const contentStr =
                    section.filetype === 'md'
                        ? section.content_as_html
                        : section.content_as_html || section.content;
                section = _.extend({}, section, {
                    content: object.htmlToJSX(contentStr, jsxCompilerOptions),
                });
            } // else: retain plaintext or HTML representation
        } else if (
            Array.isArray(section['@type']) &&
            section['@type'].indexOf('JupyterNotebook') > -1
        ) {
            // TODO
        }

        return section;
    }

    if (contextContent.length === 0) {
        throw new Error(
            'No content sections defined for this page, check "content" field.'
        );
    }

    return {
        ...context,
        content: contextContent
            .filter(function (section) {
                const { content, viewconfig, error } = section || {};
                return (content || viewconfig) && !error;
            })
            .map(parse),
    };
});

export const StaticEntryContent = React.memo(function StaticEntryContent(
    props
) {
    const { section, className, onEditSection, drafts } = props;
    const {
        content = null,
        content_as_html = null,
        options = {},
        filetype = null,
    } = section;
    let renderedContent;

    if (!content) return null;

    // Handle JSX
    if (typeof content === 'string' && filetype === 'jsx') {
        renderedContent = replacePlaceholderString(
            content.trim(),
            _.omit(props, 'className', 'section', 'content')
        );
    } else if (
        typeof content === 'string' &&
        filetype === 'txt' &&
        content.slice(0, 12) === 'placeholder:'
    ) {
        // Deprecated older method - to be removed once data.4dn uses filetype=jsx everywhere w/ placeholder
        renderedContent = replacePlaceholderString(
            content.slice(12).trim(),
            _.omit(props, 'className', 'section', 'content')
        );
    } else {
        renderedContent = content;
    }

    const cls =
        'section-content clearfix ' + (className ? ' ' + className : '');

    return (
        <div className={cls}>
            {onEditSection && isEditableSection(section) ? (
                <div className="documentation-edit-bar">
                    {drafts && drafts[section.uuid] ? <span>{draftLabel(drafts[section.uuid])}</span> : null}
                    <button
                        type="button"
                        className="btn btn-link btn-sm documentation-edit"
                        aria-label={`Edit text${section.title ? ` of ${section.title}` : ''}`}
                        onClick={() => onEditSection(section)}>
                        Edit text
                    </button>
                </div>
            ) : null}
            {renderedContent}
        </div>
    );
});

const modifiedOf = (section) => (section && section.last_modified && section.last_modified.date_modified) || '';

/** The page with sections saved since it was loaded; its own copy is used again once that is newer. */
export const withEditedSections = memoize(function (context, edited) {
    if (!context || !Array.isArray(context.content) || !Object.keys(edited).length) return context;
    return {
        ...context,
        content: context.content.map((section) => {
            const saved = section && edited[section.uuid];
            return saved && modifiedOf(saved) >= modifiedOf(section) ? saved : section;
        }),
    };
});

// Intercept clicks on top nav links and scroll to section
export const scrollToAnchor = (e, props) => {
    const linkEl = e.target.closest('a.nav-link');
    if (!linkEl) return;

    const href = linkEl.getAttribute('href');
    if (!href) return;

    // Only intercept in-page anchors
    if (!href.startsWith('#')) return;

    e.preventDefault();

    const id = href.slice(1);

    TableOfContents.scrollToLink(id, 75, props.navigate);
};

const CustomWrapper = React.memo(function CustomWrapper({
    tableOfContents = false,
    tocListStyles = ['decimal', 'lower-alpha', 'lower-roman'],
    ...props
}) {
    const { children, title, context, windowWidth, href } = props;
    const toc =
        (context && context['table-of-contents']) ||
        (tableOfContents && typeof tableOfContents === 'object'
            ? tableOfContents
            : null);
    const pageTitle = title || (context && context.title) || null;
    const tocExists = toc && toc.enabled !== false;
    const parsedHrefPathname =
        typeof href === 'string' ? memoizedUrlParse(href).pathname : null;
    // Keep wide-layout pages without affecting other static pages.
    const isWideLayoutPage = parsedHrefPathname === '/data-matrix'
        || parsedHrefPathname === '/recent-releases'
        || parsedHrefPathname === '/retracted-files';
    const wrapperClassName = isWideLayoutPage ? 'container-wide' : 'container';

    // Prepare event listeners for top nav links to scroll to section
    useEffect(() => {
        const container = document.querySelector(
            '.static-page-top-navigation-container'
        );
        if (!container) return;

        // Intercept clicks on top nav links and scroll to section
        const handler = (e) => scrollToAnchor(e, props);

        container.addEventListener('click', handler);

        return () => {
            container.removeEventListener('click', handler);
        };
    }, [props.navigate]);

    return (
        <div className={wrapperClassName} id="content">
            <div className="static-page row" key="wrapper">
                {tocExists ? (
                    <div
                        key="toc-wrapper"
                        className="col-12 col-xl-3 order-1 order-xl-3">
                        <TableOfContents
                            // Does not redraw when headings change, so start over after an edit.
                            key={context.content.map(({ revision }) => revision || '').join()}
                            pageTitle={pageTitle}
                            fixedGridWidth={3}
                            maxHeaderDepth={toc['header-depth'] || 6}
                            defaultExpanded={true}
                            {..._.pick(
                                props,
                                'navigate',
                                'windowWidth',
                                'windowHeight',
                                'context',
                                'href',
                                'registerWindowOnScrollHandler',
                                'fixedPositionBreakpoint'
                            )}
                            // skipDepth={1} includeTop={toc['include-top-link']} listStyleTypes={['none'].concat((toc && toc['list-styles']) || this.props.tocListStyles)}
                        />
                    </div>
                ) : null}
                <div
                    key="main-column"
                    className={
                        'order-2 col-12 col-xl-' + (tocExists ? '9' : '12')
                    }>
                    {children}
                </div>
                {tocExists ? (
                    <div
                        key="footer-next-prev"
                        className="col-12 d-lg-none order-last">
                        <NextPreviousPageSection
                            context={context}
                            windowInnerWidth={windowWidth}
                        />
                    </div>
                ) : null}
            </div>
        </div>
    );
});

// One title, so that each save replaces the previous message.
const SAVED_TITLE = 'Section published';

/**
 * This component shows an alert on mount if have been redirected from a different page, and
 * then renders out a list of StaticEntry components within a Wrapper in its render() method.
 * May be used by extending and then overriding the render() method.
 */
export default class StaticPage extends React.PureComponent {
    static Wrapper = CustomWrapper;

    constructor(props) {
        super(props);
        this.startEditing = this.startEditing.bind(this);
        this.finishEditing = this.finishEditing.bind(this);
        this.stopEditing = this.stopEditing.bind(this);
        this.updateDraft = this.updateDraft.bind(this);
        // canEdit is resolved after mount so the server render and hydration match.
        this.state = { canEdit: false, editing: null, edited: {}, drafts: {} };
    }

    componentDidMount() {
        this.updateCanEdit();
    }

    componentDidUpdate(pastProps, pastState) {
        if (pastProps.session !== this.props.session) this.updateCanEdit();
        const pageChanged = pastProps.context?.uuid !== this.props.context?.uuid;
        if (this.state.canEdit && (pageChanged || !pastState.canEdit)) this.updateDrafts();
    }

    /** Drafts are not part of the page, which visitors can read. */
    updateDrafts() {
        const { uuid } = this.props.context || {};
        if (!uuid) return;
        loadDrafts(uuid).then(
            (drafts) => { if (this.props.context?.uuid === uuid) this.setState({ drafts }); },
            () => {} // Only the notes are missing; the editor loads the draft itself.
        );
    }

    updateDraft(draft) {
        this.setState(({ editing, drafts }) => (editing ? { drafts: { ...drafts, [editing.uuid]: draft } } : null));
    }

    updateCanEdit() {
        const groups = this.props.session && JWT.getUserInfo()?.details?.groups;
        this.setState({ canEdit: Boolean(groups && groups.includes('admin')) });
    }

    startEditing(section) {
        Alerts.deQueue({ title: SAVED_TITLE });
        this.setState({ editing: section });
    }

    stopEditing() {
        this.setState({ editing: null });
    }

    finishEditing(section) {
        this.setState(({ edited }) => {return {
            editing: null,
            edited: section ? { ...edited, [section.uuid]: { ...section, revision: Date.now() } } : edited,
        };});
        Alerts.queue(
            section
                ? { title: SAVED_TITLE, message: 'The change is live. It can take a few minutes until every visitor sees it.', style: 'success' }
                : { title: SAVED_TITLE, message: 'The page could not be refreshed. Reload it to see the change.', style: 'warning' }
        );
    }

    render() {
        const { canEdit, editing, edited, drafts } = this.state;
        return (
            <React.Fragment>
                <StaticPageBase
                    {...this.props}
                    context={withEditedSections(this.props.context, edited)}
                    onEditSection={canEdit ? this.startEditing : null}
                    drafts={drafts}
                    childComponent={StaticEntryContent}
                    contentParseFxn={parseSectionsContent}
                    fixedPositionBreakpoint={1500}
                    CustomWrapper={CustomWrapper}
                />
                {editing ? (
                    <Suspense fallback={null}>
                        <DocumentationEditModal
                            section={editing}
                            onDraftChange={this.updateDraft}
                            onSaved={this.finishEditing}
                            onClose={this.stopEditing}
                        />
                    </Suspense>
                ) : null}
            </React.Fragment>
        );
    }
}
