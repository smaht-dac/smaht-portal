'use strict';

import React, { useCallback, useMemo } from 'react';
import PropTypes from 'prop-types';
import _ from 'underscore';
import url from 'url';
import queryString from 'query-string';
import { get as getSchemas, Term } from './../../util/Schemas';
import { console } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { normalizeQueryValuesForStringify } from '@hms-dbmi-bgm/shared-portal-components/es/components/util/search-filters';
import { columnExtensionMap as columnExtensionMapSMaHT } from './../../browse/columnExtensionMap';
import { EmbeddedSearchView } from '@hms-dbmi-bgm/shared-portal-components/es/components/browse/EmbeddedSearchView';

export function EmbeddedItemSearchTable({
    columnExtensionMap = columnExtensionMapSMaHT,
    facets = undefined,
    ...props
}) {
    const {
        embeddedTableHeader: propEmbeddedTableHeader,
        embeddedTableFooter,
        /** @deprecated in favor of embeddedTableHeader */
        title,
        children,
        session,
        schemas: propSchemas,
        defaultOpenIndices,
        maxHeight,
        maxFacetsBodyHeight,
        maxResultsBodyHeight,
        columns,
        // May not be present which prevents VirtualHrefController from navigating upon mount. Useful if want to init with filterSet search or in other place.
        searchHref,
        aboveTableComponent,
        aboveFacetListComponent,
        filterFacetFxn,
        hideFacets,
        filterColumnFxn,
        hideColumns,
        renderDetailPane,
        onClearFiltersVirtual,
        isClearFiltersBtnVisible,
        onLoad,
        rowHeight = 31, // Keep in sync w CSS
        openRowHeight = 40,
        stickyFirstColumn = false,
        tableColumnClassName: propTableColumnClassName,
        facetColumnClassName: propFacetColumnClassName,
        // Used for FacetList / ExtendedDescriptionPopover:
        addToBodyClassList,
        removeFromBodyClassList,
        clearSelectedItemsOnFilter,
        selectedItems,
        onSelectItem,
        onResetSelectedItems,
        hideHeaderRow,
        hideFacetHeader,
        defaultClosedFacets,
        toggleIcons,
        renderResultRow,
        isOwnPage = false,
        // Sends searches as POST requests, which leaves the table's `href` null
        allowPostRequest = true,
        termTransformFxn = Term.toName,
        facetListSortFxns,
    } = props;

    const schemas = propSchemas || getSchemas() || null; // We might not have this e.g. in placeholders in StaticSections
    const embeddedTableHeader = propEmbeddedTableHeader || title; // Receives props from VirtualHrefController state

    // Unless otherwise defined, set defaults for these classNames (for CGAP) to be `col-auto` + `col`.
    // TODO: Move 'facets-column' and 'results-column' to always be added to these columns in SPC.
    const facetColumnClassName =
        facets === null
            ? null
            : propFacetColumnClassName || 'facets-column col-auto';

    const tableColumnClassName =
        facets === null
            ? undefined // undefined will be overriden by "col-12" or similar.
            : propTableColumnClassName || 'results-column col';

    const passProps = {
        facets,
        columns,
        columnExtensionMap,
        searchHref,
        session,
        schemas,
        renderDetailPane,
        defaultOpenIndices,
        maxHeight,
        maxFacetsBodyHeight,
        maxResultsBodyHeight,
        rowHeight,
        openRowHeight,
        stickyFirstColumn,
        onClearFiltersVirtual,
        isClearFiltersBtnVisible,
        aboveTableComponent,
        aboveFacetListComponent,
        embeddedTableHeader,
        embeddedTableFooter,
        addToBodyClassList,
        removeFromBodyClassList,
        // TODO: belowTableComponent, belowFacetListComponent,
        filterFacetFxn,
        hideFacets,
        filterColumnFxn,
        hideColumns,
        onLoad,
        facetColumnClassName,
        tableColumnClassName,
        termTransformFxn,
        facetListSortFxns,
        separateSingleTermFacets: false,
        allowPostRequest,
        defaultColAlignment: ' ',
        // Will only be present if wrapped in SelectedItemsController and passed in
        selectedItems,
        onSelectItem,
        onResetSelectedItems,
        // Should only be used if wrapped in SelectedItemsController
        clearSelectedItemsOnFilter,
        hideHeaderRow,
        hideFacetHeader,
        defaultClosedFacets,
        toggleIcons,
        renderResultRow,
        isOwnPage,
    };

    return (
        <div className="embedded-search-view-outer-container">
            <EmbeddedSearchView {...passProps} />
            {children}
        </div>
    );
}

/**
 * This is used as a placeholder for JSX static content, not used within broader UI.
 * @todo Eventually maybe add UI controls for selecting columns and other things into here.
 */
export const SearchTableTitle = React.memo(function (props) {
    const {
        totalCount,
        href: propHref,
        context: searchContext,
        externalSearchLinkVisible = true,
        title = 'Item',
        titleSuffix,
        headerElement = 'h3',
    } = props;

    const { '@id': contextAtID } = searchContext || {};

    let currentSearchHref = propHref || null;
    if (!currentSearchHref) {
        // Likely using compound_search endpoint, use context @id but clear out from&limit params.
        currentSearchHref = contextAtID || null;
        if (currentSearchHref) {
            const parts = url.parse(currentSearchHref, true);
            const normalizedQuery = normalizeQueryValuesForStringify(
                parts.query
            );
            parts.search =
                '?' +
                queryString.stringify(
                    _.omit(normalizedQuery, 'from', 'limit')
                );
            currentSearchHref = url.format(parts);
        }
    }

    return React.createElement(
        headerElement || 'h3',
        { className: 'tab-section-title' },
        <React.Fragment>
            <span>
                {typeof totalCount === 'number' ? (
                    <span className="text-500">{totalCount + ' '}</span>
                ) : null}
                {title +
                    (typeof totalCount === 'number' && totalCount !== 1
                        ? 's'
                        : '')}
                {titleSuffix &&
                typeof titleSuffix === 'string' &&
                titleSuffix.length > 0 ? (
                    <span className="text-500">{' - ' + titleSuffix}</span>
                    ) : null}
            </span>
            {externalSearchLinkVisible && currentSearchHref ? (
                <a
                    href={currentSearchHref}
                    className="btn btn-primary pull-right d-flex align-items-center"
                    data-tip="Run embedded search query in Browse/Search View">
                    <i className="icon icon-fw fas icon-external-link-alt me-08 align-baseline"></i>
                    <span>Open In Search View</span>
                </a>
            ) : null}
        </React.Fragment>
    );
});
SearchTableTitle.propTypes = {
    totalCount: PropTypes.number,
    href: PropTypes.string,
    externalSearchLinkVisible: PropTypes.bool,
    title: PropTypes.string,
    titleSuffix: PropTypes.string,
    headerElement: PropTypes.oneOf(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
        .isRequired,
    context: PropTypes.object,
};
