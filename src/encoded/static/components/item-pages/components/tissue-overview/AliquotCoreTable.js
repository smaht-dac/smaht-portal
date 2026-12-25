'use strict';

import React, { useState } from 'react';

// "UWSC GCC" -> "UWSC" -- every real submission center name ends in its
// role suffix (see helpers.js's isTpcSubmissionCenter), which is just noise
// in a column already titled "Data Gen.".
export const formatCenterName = (center) => (center ? center.replace(/\s*GCC$/, '') : center);

// The Core / Data / Data Gen. table shared by the Frozen solid-tissue popover
// (FrozenAliquotPopoverBody.js) and the non-solid one
// (NonSolidAliquotVisualization.js) -- in both, one row is one real
// TissueSample. `rowLabel` names the first column: "Core ID" for solid tissue
// (a physical core at a plate position), "Sample" for non-solid, where a row
// is a share of one tube's material sent to a GCC, not a core.
//
// Each row: { key, coreLabel, coreColor?, coreHref?, coreTitle?, sizeLabel?,
// dataLabels[], centerLabel, centerHref?, centerTitle?, centerIsEmpty? } --
// the "Size" column (the core's `core_size`) always renders when `showSize`
// is on (falling back to "N/A" per row, same as the "Data" column already
// did), even for a table where every row happens to be missing it, so the
// column set stays consistent across every aliquot instead of shifting
// depending on which happen to have that data yet. Non-solid samples have no
// core size, so that popover passes `showSize={false}`. `hoverKey`
// (defaults to `key`) is what onHoverKey reports for the two-way hover with
// the plate dots in the Frozen popover.
export default function AliquotCoreTable({
    rows,
    hoveredKey = null,
    onHoverKey = null,
    emptyMessage = null,
    rowLabel = 'Core ID',
    showSize = true,
}) {
    // The last row clicked keeps its hover colors (design review 2026-12),
    // so it stays clear which core's files were just opened.
    const [selectedKey, setSelectedKey] = useState(null);
    return (
        <div className="aliquot-detail-table-scroll">
            <table className="aliquot-detail-table is-frozen">
                <thead>
                    <tr>
                        <th>{rowLabel}</th>
                        {showSize ? <th>Size</th> : null}
                        <th>Data</th>
                        <th>Data Gen.</th>
                        <th className="aliquot-detail-arrow-cell" aria-hidden="true" />
                    </tr>
                </thead>
                <tbody>
                    {emptyMessage ? (
                        <tr>
                            <td className="aliquot-detail-table-empty" colSpan={showSize ? 5 : 4}>
                                {emptyMessage}
                            </td>
                        </tr>
                    ) : null}
                    {rows.map((row) => {
                        const hoverKey = row.hoverKey || row.key;
                        const coreStyle = row.coreColor ? { color: row.coreColor } : undefined;
                        // The row's own primary destination -- same
                        // core-files link its own coreLabel cell already
                        // links to. Clicking anywhere else in the row (not
                        // inside the Data Gen. cell's own, different link)
                        // opens it too, per explicit request -- the row
                        // already looks/feels clickable (hover highlight,
                        // pointer cursor via is-clickable below), and only
                        // the small label text actually being clickable
                        // read as misleading.
                        const handleRowClick = row.coreHref
                            ? (event) => {
                                setSelectedKey(row.key);
                                if (event.target.closest('a')) return;
                                window.open(row.coreHref, '_blank', 'noopener,noreferrer');
                            }
                            : undefined;
                        return (
                            <tr
                                key={row.key}
                                className={
                                    (hoverKey === hoveredKey ? 'is-hovered' : '') +
                                    (row.key === selectedKey ? ' is-selected' : '') +
                                    (row.coreHref ? ' is-clickable' : '')
                                }
                                onClick={handleRowClick}
                                // eslint-disable-next-line react/jsx-no-bind
                                onMouseEnter={onHoverKey ? () => onHoverKey(hoverKey) : undefined}
                                // eslint-disable-next-line react/jsx-no-bind
                                onMouseLeave={onHoverKey ? () => onHoverKey(null) : undefined}>
                                <td className="aliquot-detail-core-cell" style={coreStyle}>
                                    {row.coreHref ? (
                                        <a
                                            href={row.coreHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title={row.coreTitle}
                                            style={coreStyle}>
                                            {row.coreLabel}
                                        </a>
                                    ) : (
                                        <span title={row.coreTitle}>{row.coreLabel}</span>
                                    )}
                                </td>
                                {showSize ? (
                                    <td className="aliquot-detail-size-cell">
                                        {row.sizeLabel || <span className="aliquot-detail-na">N/A</span>}
                                    </td>
                                ) : null}
                                <td>
                                    {row.dataLabels.length > 0 ? (
                                        row.dataLabels.join(', ')
                                    ) : (
                                        <span className="aliquot-detail-na">N/A</span>
                                    )}
                                </td>
                                <td>
                                    {row.centerHref ? (
                                        <a
                                            href={row.centerHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title={row.centerTitle}>
                                            {row.centerLabel}
                                        </a>
                                    ) : row.centerIsEmpty ? (
                                        <span className="aliquot-detail-na">{row.centerLabel}</span>
                                    ) : (
                                        row.centerLabel
                                    )}
                                </td>
                                {/* Shown on hover: the row leads to its files. */}
                                <td className="aliquot-detail-arrow-cell" aria-hidden="true">
                                    {row.coreHref ? (
                                        <span className="aliquot-detail-arrow-label">
                                            View files <i className="icon icon-arrow-right fas" />
                                        </span>
                                    ) : null}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
