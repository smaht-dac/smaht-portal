'use strict';

import React from 'react';
import _ from 'underscore';

import {
    basicColumnExtensionMap, DisplayTitleColumnWrapper, DisplayTitleColumnDefault,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/browse/components/table-commons';
import { JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

export const DEFAULT_WIDTH_MAP = { lg: 200, md: 180, sm: 120, xs: 120 };

// Item types whose search rows link straight to their edit form.
const EDITABLE_IN_SEARCH = ['Announcement'];

/**
 * Search results carry no per-row actions, but they do carry the item's edit
 * principals. Matching them against the visitor's groups decides whether to
 * offer the link; the server still enforces permissions on save.
 */
export function canEditResult(result) {
    const editors = result?.principals_allowed?.edit || [];
    const groups = JWT.getUserInfo?.()?.details?.groups || [];
    return groups.some((group) => editors.includes(`group.${group}`));
}

/** Receives `link`, `onClick` and `result` from DisplayTitleColumnWrapper, like the default title. */
const TitleWithEditLink = React.memo(function TitleWithEditLink({ result, link, onClick }) {
    return (
        <div className="search-result-title-with-edit">
            <DisplayTitleColumnDefault {...{ result, link, onClick }} />
            <a href={`${result['@id']}?currentAction=edit`} className="search-result-edit-link"
                aria-label={`Edit ${result.display_title || 'item'}`}>Edit
            </a>
        </div>
    );
});

const baseDisplayTitle = basicColumnExtensionMap.display_title;

export const columnExtensionMap = {
    ...basicColumnExtensionMap,
    // Extend as needed for smaht search tables (note, changes made here apply to all search tables across the board)
    display_title: {
        ...baseDisplayTitle,
        render: function (result, parentProps) {
            const types = result['@type'] || [];
            if (!EDITABLE_IN_SEARCH.some((type) => types.includes(type)) || !canEditResult(result)) {
                return baseDisplayTitle.render(result, parentProps);
            }
            // Same wrapper as the default cell, so the row's detail toggle and click tracking are unchanged.
            const { href, context, rowNumber, detailOpen, toggleDetailOpen } = parentProps;
            return (
                <DisplayTitleColumnWrapper {...{ result, href, context, rowNumber, detailOpen, toggleDetailOpen }}>
                    <TitleWithEditLink />
                </DisplayTitleColumnWrapper>
            );
        },
    },
};
