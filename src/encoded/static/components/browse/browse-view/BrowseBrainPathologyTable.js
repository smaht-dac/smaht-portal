'use strict';

import React, { useMemo, useState } from 'react';
import {
    FixedScoreLegend,
    buildRangeScoreClassifier,
    useCellDetailPopover,
    portalCellDetailPopover,
    MetricDescriptionNote,
} from './BrowseTissueHeatmapTable';
import { Schemas } from '../../util';
import { parseOutcomeCriteria } from './brain-outcome-criteria';
import {
    DonorIdLink,
    buildDonorDemographics,
    DonorDemographicsHeaderCells,
    DonorDemographicsCells,
} from './heatmap-donor-links';

// Per explicit request -- every column header across these 3 tabs' tables
// gets an info icon whose tooltip is the underlying BrainPathologyReport
// schema property's own `description`, so a reader can see what a column
// actually means without leaving the table. `null` (no icon at all) if the
// schema doesn't have that property yet, or hasn't loaded (Schemas.get()
// is populated app-wide by app.js's loadSchemas by the time this renders,
// but stays defensive rather than assuming that timing).
function ColumnHeaderInfo({ field }) {
    const description = field
        ? Schemas.Field.getSchemaProperty(field, Schemas.get(), 'BrainPathologyReport')?.description
        : null;
    if (!description) return null;
    return (
        <i
            className="icon icon-fw icon-info-circle fas tissue-heatmap-column-header-info"
            data-tip={description}
        />
    );
}

// Mirrors item_utils/pathology_report.py::BRAIN_FINDING_CATEGORIES' own
// fixed display order/labels -- kept as a flat list of labels here since the
// frontend only ever needs the category name, not the backend's own
// present/description field-name pair (already resolved server-side into
// Tissue.pathology_summary.brain_findings, see types/tissue.py).
export const BRAIN_FINDING_CATEGORIES = [
    'Developmental',
    'Infectious',
    'Inflammatory',
    'Neoplastic',
    'TBI',
    'Vascular',
    'Neurodegenerative',
    'Metabolic',
    'Other',
    // Not a neuropathologic finding per se (a specimen/staining quality
    // flag, not a disease process) but reported via the exact same
    // present/description shape as every category above, and curators are
    // used to seeing it alongside them in the source spreadsheet -- see
    // item_utils/pathology_report.py::BRAIN_FINDING_CATEGORIES' own
    // matching comment.
    'Artifacts',
];

// BRAIN_FINDING_CATEGORIES' own plain labels ("TBI") don't match the
// schema's actual property names (schemas/brain_pathology_report.json's own
// "<category>_neuropathology_present"/"<category>_present" fields) --
// this is only ever used to look up each column's own info-icon
// description (ColumnHeaderInfo above), never for display.
const BRAIN_FINDING_SCHEMA_FIELDS = {
    Developmental: 'developmental_neuropathology_present',
    Infectious: 'infectious_neuropathology_present',
    Inflammatory: 'inflammatory_neuropathology_present',
    Neoplastic: 'neoplastic_neuropathology_present',
    TBI: 'tbi_neuropathology_present',
    Vascular: 'vascular_neuropathology_present',
    Neurodegenerative: 'neurodegenerative_neuropathology_present',
    Metabolic: 'metabolic_neuropathology_present',
    Other: 'other_pathology_present',
    Artifacts: 'artifacts_present',
};

// Mirrors item_utils/pathology_report.py::BRAIN_STAGING_FIELDS' own fixed
// display order/labels, plus `order` for the 3 ordinal (enum-string) fields
// (item_utils/pathology_report.py::BRAIN_STAGING_ORDINAL_ORDERS) -- every
// other field is a plain integer score, banded per-column the same way
// Ischemic Time bands its own values (buildRangeScoreClassifier), just
// scoped to one column's own values instead of the whole table's.
export const BRAIN_STAGING_FIELDS = [
    { key: 'abc_score_A', label: 'ABC-A' },
    { key: 'abc_score_B', label: 'ABC-B' },
    { key: 'abc_score_C', label: 'ABC-C' },
    { key: 'cerad_score', label: 'CERAD' },
    { key: 'ad_neuropathologic_change_level', label: 'AD Change', order: ['None', 'Low', 'Intermediate', 'High'] },
    { key: 'braak_pd', label: 'Braak PD' },
    { key: 'small_vessel_disease', label: 'SVD', order: ['None', 'Mild', 'Moderate', 'Severe'] },
    { key: 'braak_and_braak_ad', label: 'Braak & Braak AD', order: ['0', 'I', 'II', 'III', 'IV', 'V', 'VI'] },
    { key: 'thal', label: 'Thal' },
    { key: 'caa_vonsattel', label: 'CAA VonSattel' },
    { key: 'mckeith', label: 'McKeith' },
    { key: 'vonsattel_hd', label: 'VonSattel HD' },
];

// Pivots raw Tissue search results into one merged brain_findings map per
// donor (external_id -> Map(category -> {present, description})). A donor's
// brain pathology data can live on more than one of their Tissue records
// (the generic "Brain" tissue_type plus up to 5 region-specific ones --
// same BRAIN_REGION_INTERNAL_CODES BrowseTissueHeatmapTable.js's other tabs
// distribute a single whole-brain value across, see its own comment on
// distributeGenericBrainValue), but in practice only the record whose
// TissueSample the BrainPathologyReport actually links carries a non-null
// pathology_summary.brain_findings -- merging by donor (present OR'd,
// description first-non-empty, same convention
// item_utils/pathology_report.py::get_merged_brain_findings uses
// server-side across multiple reports) sidesteps having to know or care
// which one that is. Exported for unit testing.
export function buildDonorBrainFindings(tissueResults = []) {
    const byDonor = {};
    tissueResults.forEach((t) => {
        const donorId = t?.donor?.external_id;
        const findings = t?.pathology_summary?.brain_findings;
        if (!donorId || !findings) return;
        const byCategory = byDonor[donorId] || (byDonor[donorId] = new Map());
        findings.forEach((entry) => {
            const category = entry?.category;
            if (!category) return;
            const existing = byCategory.get(category);
            if (!existing) {
                byCategory.set(category, { present: !!entry.present, description: entry.description || null });
            } else {
                if (entry.present) existing.present = true;
                if (!existing.description && entry.description) existing.description = entry.description;
            }
        });
    });
    return byDonor;
}

// Same per-donor merge as buildDonorBrainFindings above, for
// pathology_summary.brain_staging instead -- a plain field -> value map, so
// merging 2 records for the same donor just keeps whichever value comes
// first (server-side aggregation across a donor's OWN pathology reports has
// already taken the max per field, see
// item_utils/pathology_report.py::get_max_brain_staging_scores; a 2nd
// non-null value for the same field on a different Tissue record of the
// same donor isn't expected in practice). Exported for unit testing.
export function buildDonorBrainStaging(tissueResults = []) {
    const byDonor = {};
    tissueResults.forEach((t) => {
        const donorId = t?.donor?.external_id;
        const staging = t?.pathology_summary?.brain_staging;
        if (!donorId || !staging) return;
        const existing = byDonor[donorId] || (byDonor[donorId] = {});
        Object.entries(staging).forEach(([field, value]) => {
            if (value === null || typeof value === 'undefined') return;
            if (existing[field] === undefined) existing[field] = value;
        });
    });
    return byDonor;
}

// Absent/Present read as the light/dark ends of the same shared score-0..4
// scale every other tab on this page uses (incl. any HeatmapColorPicker
// override, see BrowseTissueHeatmapTable.js) rather than inventing a new,
// one-off color pair just for this boolean -- score-0 for the "nothing to
// see" case, score-3 (not the darkest score-4) so a Present cell still
// reads as a clear flag without looking as severe as Autolysis Score's own
// top band.
function getBrainFindingScoreClass(value) {
    if (value === null || typeof value === 'undefined') return 'na';
    return value ? 'score-3' : 'score-0';
}

function formatBrainFinding(value) {
    if (value === null || typeof value === 'undefined') return 'n/a';
    return value ? 'Present' : 'Absent';
}

const BRAIN_FINDING_LEGEND_ENTRIES = [
    { className: 'score-0', label: 'Absent' },
    { className: 'score-3', label: 'Present' },
];

// Detail popover for a clicked Present finding cell (BrainFindingsTable) --
// the same card (.tissue-heatmap-cell-detail-popover) and positioning the
// other tabs' click-to-inspect cells use, so a finding's free-text
// description reads the same way any other cell's details do.
function renderFindingDetailPopover({ donor, category, description, style, isFlippedUp, isFlippedRight }, popoverRef) {
    return (
        <div
            ref={popoverRef}
            className={
                'tissue-heatmap-cell-detail-popover' +
                (isFlippedUp ? ' is-flipped-up' : '') +
                (isFlippedRight ? ' is-flipped-right' : '')
            }
            style={style}>
            <div className="inner">
                <div className="primary-row">
                    <div className="field">
                        <div className="label">Donor</div>
                        <div className="value">{donor}</div>
                    </div>
                    <div className="field">
                        <div className="label">Finding</div>
                        <div className="value">{category}</div>
                    </div>
                </div>
                <div className="secondary-row-heading">Description</div>
                <div className="secondary-row">
                    <div className="field">
                        <div className="value is-text">{description}</div>
                    </div>
                </div>
            </div>
        </div>
    );
}

const renderOutcomeBadge = (outcome) => (outcome ? (
    <span
        className={
            'tissue-heatmap-outcome-badge' +
            (outcome === 'Unacceptable' ? ' is-unacceptable' : ' is-acceptable')
        }>
        {outcome}
    </span>
) : 'n/a');

// Detail popover for a donor's brain pathology summary (DonorSummaryButton)
// -- the same outcome/final diagnosis/notes the Diagnosis Summary tab shows
// as a full table, in the same card the finding descriptions above use.
// Per design feedback, a donor's (usual, single) outcome sits in the top
// row, right-aligned across from Donor, with no "Pathology Summary"
// heading above the rest. A donor with several reports keeps each
// outcome next to its own diagnosis instead (1 outcome up top couldn't say
// which report it belonged to), under a plain "Report i of n" divider.
function renderDonorSummaryPopover({ donor, entries, style, isFlippedUp, isFlippedRight }, popoverRef) {
    const hasSingleEntry = entries.length === 1;
    return (
        <div
            ref={popoverRef}
            className={
                'tissue-heatmap-cell-detail-popover tissue-heatmap-donor-summary-popover' +
                (isFlippedUp ? ' is-flipped-up' : '') +
                (isFlippedRight ? ' is-flipped-right' : '')
            }
            style={style}>
            <div className="inner">
                <div className="primary-row">
                    <div className="field">
                        <div className="label">Donor</div>
                        <div className="value">{donor}</div>
                    </div>
                    {hasSingleEntry ? (
                        <div className="field is-outcome">
                            <div className="label">Outcome</div>
                            <div className="value">{renderOutcomeBadge(entries[0].outcome)}</div>
                        </div>
                    ) : null}
                </div>
                {entries.map((entry, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <React.Fragment key={i}>
                        {hasSingleEntry ? null : (
                            <>
                                <div className="secondary-row-heading">
                                    Report {i + 1} of {entries.length}
                                </div>
                                <div className="secondary-row">
                                    <div className="field">
                                        <div className="label">Outcome</div>
                                        <div className="value">{renderOutcomeBadge(entry.outcome)}</div>
                                    </div>
                                </div>
                            </>
                        )}
                        <div className="secondary-row">
                            <div className="field">
                                <div className="label">Final Neuropathological Diagnosis</div>
                                <div className="value is-text">{entry.final_neuropathological_diagnosis || 'n/a'}</div>
                            </div>
                        </div>
                        {entry.additional_notes || entry.unacceptable_description ? (
                            <div className="secondary-row">
                                <div className="field">
                                    <div className="label">Additional Notes</div>
                                    <div className="value is-text">
                                        {entry.additional_notes}
                                        {entry.unacceptable_description ? (
                                            <div className="tissue-heatmap-unacceptable-note">
                                                <strong>Unacceptable: </strong>
                                                {entry.unacceptable_description}
                                            </div>
                                        ) : null}
                                    </div>
                                </div>
                            </div>
                        ) : null}
                    </React.Fragment>
                ))}
            </div>
        </div>
    );
}

// Per explicit request, every brain table carries each donor's pathology
// summary (the Diagnosis Summary tab's content), hidden until clicked --
// same click-to-open card as a finding cell's description. Its own popover
// state per button, so it never interferes with the table's cell popover.
function DonorSummaryButton({ donorId, entries }) {
    const { selectedCell, selectCell, popoverRef, position } = useCellDetailPopover();
    if (!entries || entries.length === 0) return <span className="tissue-heatmap-donor-summary-empty">n/a</span>;
    return (
        <>
            <button
                type="button"
                className={'tissue-heatmap-donor-summary-button' + (selectedCell ? ' is-open' : '')}
                // eslint-disable-next-line react/jsx-no-bind
                onClick={(event) => selectCell(event.currentTarget, { rowIndex: 0, columnIndex: 0 })}
                aria-expanded={!!selectedCell}
                aria-label={`Show pathology summary for ${donorId}`}>
                <i className="icon icon-fw icon-clipboard-list fas" aria-hidden="true" />
                <span>Diagnosis</span>
                <i className="icon icon-fw icon-angle-down fas" aria-hidden="true" />
            </button>
            {selectedCell
                ? portalCellDetailPopover(
                    renderDonorSummaryPopover({
                        donor: donorId,
                        entries,
                        style: position.style,
                        isFlippedUp: position.isFlippedUp,
                        isFlippedRight: position.isFlippedRight,
                    }, popoverRef)
                )
                : null}
        </>
    );
}

const escapeHtml = (text) =>
    String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The Outcome column's info icon -- its tooltip lists the outcome criteria
// (parseOutcomeCriteria) as an opening sentence and numbered reasons, per
// design feedback. react-tooltip only takes a string, hence the (escaped)
// HTML via `data-html`.
function OutcomeHeaderInfo() {
    const description = Schemas.Field.getSchemaProperty('outcome', Schemas.get(), 'BrainPathologyReport')?.description;
    const criteria = parseOutcomeCriteria(description);
    if (!criteria) return null;
    const reasons = criteria.reasons.length > 0
        ? '<ol>' + criteria.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('') + '</ol>'
        : '';
    return (
        <i
            className="icon icon-fw icon-info-circle fas tissue-heatmap-column-header-info"
            data-tip={`<div>${escapeHtml(criteria.intro)}</div>${reasons}`}
            data-html="true"
            data-class="tissue-heatmap-outcome-tooltip"
        />
    );
}

// Optional note after a brain table's title -- the Tissue Overview page
// (TissueTypeView.js) uses it to say a brain region's tab shows whole-brain
// report data: 1 BrainPathologyReport covers the whole brain and is linked
// from every region's TissueSample, so these tabs read the same on all 5
// region pages.
function BrainTableScopeNote({ note }) {
    if (!note) return null;
    return (
        <span className="tissue-heatmap-metric-hint">
            <i className="icon icon-fw icon-brain fas" aria-hidden="true" />
            {note}
        </span>
    );
}

/** "Summary" header cell -- `rowSpan` matches the table's own header rows. */
export function DonorSummaryHeaderCell({ rowSpan }) {
    return (
        <th className="tissue-heatmap-demographic-header is-summary" rowSpan={rowSpan}>
            Summary
        </th>
    );
}

/** One donor row's Summary cell, see DonorSummaryButton. */
export function DonorSummaryCell({ donorId, donorDiagnosis }) {
    return (
        <td className="tissue-heatmap-demographic is-summary">
            <DonorSummaryButton donorId={donorId} entries={donorDiagnosis?.[donorId]} />
        </td>
    );
}

function BrainPathologyEmptyState() {
    return (
        <div className="tissue-heatmap-loading">
            No brain pathology report data found for the current population.
        </div>
    );
}

// Neuropathology Findings tab -- one column per finding category
// (BRAIN_FINDING_CATEGORIES), one row per donor with any brain pathology
// report data. Deliberately its own small table (not MetricHeatmapTable,
// which is built around a tissue_type column axis -- hrefs, germ-layer
// column grouping, brain-region merging/subtype padding, none of which
// apply here) reusing just the shared tissue-heatmap-card/-table/-cell CSS
// and FixedScoreLegend, so it still reads as the same visual family as the
// other 4 tabs.
export function BrainFindingsTable({ tissueResults = [], donorHrefs = null, scopeNote = null }) {
    const donorFindings = useMemo(() => buildDonorBrainFindings(tissueResults), [tissueResults]);
    const donorDemographics = useMemo(() => buildDonorDemographics(tissueResults), [tissueResults]);
    const donorDiagnosis = useMemo(() => buildDonorBrainDiagnosis(tissueResults), [tissueResults]);
    const donors = useMemo(() => Object.keys(donorFindings).sort(), [donorFindings]);
    // Same click-a-swatch-to-dim-non-matching-cells filter FixedScoreLegend
    // already supports for the other tabs (see BrowseTissueHeatmapTable.js's
    // activeScoreClass/onScoreClassClick wiring) -- reimplemented locally
    // here since this table isn't a MetricHeatmapTable instance.
    const [activeClass, setActiveClass] = useState(null);
    const handleEntryClick = (className) =>
        setActiveClass((prev) => (prev === className ? null : className));
    const { selectedCell, selectCell, closeCell, popoverRef, position } = useCellDetailPopover();
    // Expand All (design review 2026-12): every reported reason shown inside
    // its own cell at once (wider columns, taller rows) instead of one
    // popover at a time; Collapse All returns to the compact cells.
    const [isExpanded, setIsExpanded] = useState(false);
    const hasAnyDescription = useMemo(
        () => donors.some((donorId) =>
            Array.from(donorFindings[donorId].values()).some((e) => e?.present && e.description)
        ),
        [donors, donorFindings]
    );

    if (donors.length === 0) return <BrainPathologyEmptyState />;

    return (
        <div className="tissue-heatmap-metric">
            <div className="tissue-heatmap-metric-heading">
                <div className="tissue-heatmap-metric-heading-row">
                    <div className="tissue-heatmap-metric-title-group">
                        <h2 className="tissue-heatmap-metric-title">Neuropathology Findings</h2>
                        {/* Visible (not tooltip-only) hint that Present cells open
                            the reported reason -- the cell icon alone wasn't
                            read as clickable. Uses the same icon as the cells. */}
                        {isExpanded ? null : (
                            <span className="tissue-heatmap-metric-hint">
                                <i className="icon icon-fw icon-flag fas" aria-hidden="true" />
                                Click a Present cell to read the reported reason
                            </span>
                        )}
                        {hasAnyDescription ? (
                            <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary tissue-heatmap-expand-all"
                                aria-pressed={isExpanded}
                                // eslint-disable-next-line react/jsx-no-bind
                                onClick={() => {
                                    closeCell();
                                    setIsExpanded((prev) => !prev);
                                }}>
                                {isExpanded ? 'Collapse All' : 'Expand All'}
                            </button>
                        ) : null}
                        <BrainTableScopeNote note={scopeNote} />
                    </div>
                    <FixedScoreLegend
                        entries={BRAIN_FINDING_LEGEND_ENTRIES}
                        activeClassName={activeClass}
                        // eslint-disable-next-line react/jsx-no-bind
                        onEntryClick={handleEntryClick}
                    />
                </div>
                <MetricDescriptionNote>
                    Presence of each neuropathology finding category, aggregated across a donor&apos;s brain
                    pathology report(s).
                </MetricDescriptionNote>
            </div>
            <div className={'tissue-heatmap-table-wrap' + (selectedCell ? ' has-selected-cell' : '')}>
                <table
                    className={
                        'tissue-heatmap-table tissue-heatmap-metric-table' +
                        (isExpanded ? ' is-findings-expanded' : '')
                    }>
                    <thead>
                        <tr>
                            <th className="tissue-heatmap-metric-donor-header">Donor ID</th>
                            <DonorDemographicsHeaderCells />
                            <DonorSummaryHeaderCell />
                            {BRAIN_FINDING_CATEGORIES.map((category, columnIndex) => (
                                <th key={category} title={category}
                                    className={selectedCell?.columnIndex === columnIndex ? 'is-selected-column' : undefined}>
                                    {category}
                                    <ColumnHeaderInfo field={BRAIN_FINDING_SCHEMA_FIELDS[category]} />
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {donors.map((donorId, rowIndex) => {
                            const byCategory = donorFindings[donorId];
                            return (
                                <tr key={donorId}>
                                    <td className={
                                        'tissue-heatmap-metric-donor-id' +
                                        (selectedCell?.rowIndex === rowIndex ? ' is-selected-row' : '')
                                    }>
                                        <DonorIdLink donorId={donorId} donorHrefs={donorHrefs} />
                                    </td>
                                    <DonorDemographicsCells demographics={donorDemographics[donorId]} />
                                    <DonorSummaryCell donorId={donorId} donorDiagnosis={donorDiagnosis} />
                                    {BRAIN_FINDING_CATEGORIES.map((category, columnIndex) => {
                                        const entry = byCategory.get(category) || null;
                                        const value = entry ? entry.present : null;
                                        const scoreClass = getBrainFindingScoreClass(value);
                                        const isDimmed = activeClass && scoreClass !== activeClass;
                                        const hasDescription = !!(entry?.present && entry.description);
                                        const isClickable = hasDescription && !isExpanded;
                                        const isSelected =
                                            selectedCell?.rowIndex === rowIndex &&
                                            selectedCell?.columnIndex === columnIndex;
                                        return (
                                            <td
                                                key={category}
                                                className={
                                                    `tissue-heatmap-cell ${scoreClass}` +
                                                    (value === null ? ' is-empty' : '') +
                                                    (isDimmed ? ' is-band-dimmed' : '') +
                                                    (isClickable ? ' has-finding-description' : '') +
                                                    (hasDescription && isExpanded ? ' is-description-shown' : '') +
                                                    (isSelected ? ' is-selected' : '')
                                                }
                                                onClick={isClickable
                                                    ? (event) => selectCell(event.currentTarget, {
                                                        rowIndex, columnIndex,
                                                        donor: donorId, category, description: entry.description,
                                                    })
                                                    : undefined}>
                                                {/* Present reads as a flag, per design
                                                    feedback; the cells with a reported
                                                    description (the clickable ones) also get
                                                    a dropdown arrow for the reason they open,
                                                    flipped up while it's open. */}
                                                {value ? (
                                                    <i className="icon icon-fw icon-flag fas tissue-heatmap-finding-flag" aria-hidden="true" />
                                                ) : null}
                                                {formatBrainFinding(value)}
                                                {hasDescription && isExpanded ? (
                                                    <span className="tissue-heatmap-finding-description-text">
                                                        {entry.description}
                                                    </span>
                                                ) : null}
                                                {isClickable ? (
                                                    <i
                                                        className={
                                                            'icon icon-fw fas tissue-heatmap-finding-description-icon ' +
                                                            (isSelected ? 'icon-caret-up' : 'icon-caret-down')
                                                        }
                                                        aria-hidden="true"
                                                        title="Click to read why this finding is present"
                                                    />
                                                ) : null}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {selectedCell
                ? portalCellDetailPopover(
                    renderFindingDetailPopover({
                        donor: selectedCell.donor,
                        category: selectedCell.category,
                        description: selectedCell.description,
                        style: position.style,
                        isFlippedUp: position.isFlippedUp,
                        isFlippedRight: position.isFlippedRight,
                    }, popoverRef)
                )
                : null}
        </div>
    );
}

// Neuropathology Staging tab -- one column per staging/severity score
// (BRAIN_STAGING_FIELDS), one row per donor. Each score has its own scale
// (an integer 0-100 CERAD count alongside a 4-level ordinal AD Neuropathologic
// Change, say), so unlike every other tab on this page there's no single
// table-wide banding that would be meaningful -- each column instead gets
// its OWN classifier, banded off just that column's own values (numeric
// fields via buildRangeScoreClassifier, same quantile-banding Ischemic Time
// uses table-wide, just scoped to 1 column; the 3 ordinal fields via their
// own fixed enum position instead, evenly mapped onto the same 5-band
// score-0..4 scale).
export function BrainStagingTable({ tissueResults = [], donorHrefs = null, scopeNote = null }) {
    const donorStaging = useMemo(() => buildDonorBrainStaging(tissueResults), [tissueResults]);
    const donorDemographics = useMemo(() => buildDonorDemographics(tissueResults), [tissueResults]);
    const donorDiagnosis = useMemo(() => buildDonorBrainDiagnosis(tissueResults), [tissueResults]);
    const donors = useMemo(() => Object.keys(donorStaging).sort(), [donorStaging]);

    const classifiers = useMemo(() => {
        const result = {};
        BRAIN_STAGING_FIELDS.forEach((field) => {
            if (field.order) {
                const { order } = field;
                result[field.key] = (value) => {
                    const index = order.indexOf(value);
                    if (index === -1) return 'na';
                    return `score-${Math.round((index / (order.length - 1)) * 4)}`;
                };
            } else {
                const columnValues = donors
                    .map((donorId) => donorStaging[donorId][field.key])
                    .filter((value) => typeof value === 'number' && Number.isFinite(value));
                const { classify } = buildRangeScoreClassifier(columnValues, 5);
                result[field.key] = classify;
            }
        });
        return result;
    }, [donors, donorStaging]);

    if (donors.length === 0) return <BrainPathologyEmptyState />;

    return (
        <div className="tissue-heatmap-metric">
            <div className="tissue-heatmap-metric-heading">
                <div className="tissue-heatmap-metric-heading-row">
                    <div className="tissue-heatmap-metric-title-group">
                        <h2 className="tissue-heatmap-metric-title">Neuropathology Staging</h2>
                        <BrainTableScopeNote note={scopeNote} />
                    </div>
                </div>
                <MetricDescriptionNote>
                    Neurodegenerative disease staging/severity scores from brain pathology reports. Each score
                    has its own scale, so every column is colored relative to just its own values.
                </MetricDescriptionNote>
            </div>
            <div className="tissue-heatmap-table-wrap">
                <table className="tissue-heatmap-table tissue-heatmap-metric-table">
                    <thead>
                        <tr>
                            <th className="tissue-heatmap-metric-donor-header">Donor ID</th>
                            <DonorDemographicsHeaderCells />
                            <DonorSummaryHeaderCell />
                            {BRAIN_STAGING_FIELDS.map((field) => (
                                <th key={field.key} title={field.label}>
                                    {field.label}
                                    <ColumnHeaderInfo field={field.key} />
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {donors.map((donorId) => {
                            const staging = donorStaging[donorId];
                            return (
                                <tr key={donorId}>
                                    <td className="tissue-heatmap-metric-donor-id"><DonorIdLink donorId={donorId} donorHrefs={donorHrefs} /></td>
                                    <DonorDemographicsCells demographics={donorDemographics[donorId]} />
                                    <DonorSummaryCell donorId={donorId} donorDiagnosis={donorDiagnosis} />
                                    {BRAIN_STAGING_FIELDS.map((field) => {
                                        const value = staging[field.key];
                                        const hasValue = value !== null && typeof value !== 'undefined';
                                        const scoreClass = hasValue ? classifiers[field.key](value) : 'na';
                                        return (
                                            <td
                                                key={field.key}
                                                className={
                                                    `tissue-heatmap-cell ${scoreClass}` +
                                                    (!hasValue ? ' is-empty' : '')
                                                }>
                                                {hasValue ? value : 'n/a'}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}


// Pivots raw Tissue search results into one deduped list of
// pathology_summary.brain_diagnosis entries per donor -- a donor's brain
// pathology data can live on more than one of their Tissue records (same
// reasoning as buildDonorBrainFindings above), so the same underlying
// report's own outcome/diagnosis/notes can otherwise show up more than once
// per donor; deduped here by exact content (JSON.stringify) since these are
// plain, order-independent field triples with no natural merge the way a
// present/description pair or a numeric score has. Exported for unit
// testing.
export function buildDonorBrainDiagnosis(tissueResults = []) {
    const byDonor = {};
    tissueResults.forEach((t) => {
        const donorId = t?.donor?.external_id;
        const entries = t?.pathology_summary?.brain_diagnosis;
        if (!donorId || !entries) return;
        const seen = byDonor[donorId] || (byDonor[donorId] = new Map());
        entries.forEach((entry) => {
            const key = JSON.stringify(entry);
            if (!seen.has(key)) seen.set(key, entry);
        });
    });
    const result = {};
    Object.entries(byDonor).forEach(([donorId, seen]) => {
        result[donorId] = Array.from(seen.values());
    });
    return result;
}

// Diagnosis Summary tab -- one row per donor, showing the free-text review
// outcome/final diagnosis/notes from their brain pathology report(s)
// (Tissue.pathology_summary.brain_diagnosis). Unlike the other 2 tabs, this
// is prose, not a short banded value, so it deliberately does NOT reuse
// tissue-heatmap-table/tissue-heatmap-donor-id (its own
// tissue-heatmap-diagnosis-table/-donor classes instead) -- that shared
// table is styled (and its donor column positioned sticky) on the
// assumption of short, centered, nowrap heatmap values plus a leading
// order-label column this table has neither of; reusing it here left long
// diagnosis text overflowing its cell with nowrap+visible-overflow and
// visually overlapping the next column instead of wrapping.
export function BrainDiagnosisTable({ tissueResults = [], donorHrefs = null, scopeNote = null }) {
    const donorDiagnosis = useMemo(() => buildDonorBrainDiagnosis(tissueResults), [tissueResults]);
    const donors = useMemo(() => Object.keys(donorDiagnosis).sort(), [donorDiagnosis]);
    const donorDemographics = useMemo(() => buildDonorDemographics(tissueResults), [tissueResults]);

    if (donors.length === 0) return <BrainPathologyEmptyState />;

    return (
        <div className="tissue-heatmap-metric">
            <div className="tissue-heatmap-metric-heading">
                <div className="tissue-heatmap-metric-heading-row">
                    <div className="tissue-heatmap-metric-title-group">
                        <h2 className="tissue-heatmap-metric-title">Diagnosis Summary</h2>
                        <BrainTableScopeNote note={scopeNote} />
                    </div>
                </div>
                <MetricDescriptionNote>
                    Review outcome and free-text final diagnosis/notes from each donor&apos;s brain pathology
                    report(s).
                </MetricDescriptionNote>
            </div>
            <div className="tissue-heatmap-table-wrap">
                <table className="tissue-heatmap-diagnosis-table">
                    <thead>
                        <tr>
                            <th>Donor ID</th>
                            <th>Age</th>
                            <th>Sex</th>
                            <th>
                                Outcome
                                <OutcomeHeaderInfo />
                            </th>
                            <th>
                                Final Neuropathological Diagnosis
                                <ColumnHeaderInfo field="final_neuropathological_diagnosis" />
                            </th>
                            <th>
                                Additional Notes
                                <ColumnHeaderInfo field="additional_notes" />
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {donors.map((donorId, donorIndex) => {
                            const entries = donorDiagnosis[donorId];
                            return entries.map((entry, entryIndex) => (
                                // A 2nd+ distinct report for the same donor (rare) gets
                                // its own row rather than being silently dropped or
                                // squeezed into the same cell as the 1st. Striped
                                // per donor, so a donor's rows stay one band.
                                // eslint-disable-next-line react/no-array-index-key
                                <tr key={`${donorId}-${entryIndex}`} className={donorIndex % 2 === 1 ? 'is-striped' : undefined}>
                                    {entryIndex === 0 ? (
                                        <td className="tissue-heatmap-diagnosis-donor" rowSpan={entries.length}>
                                            <DonorIdLink donorId={donorId} donorHrefs={donorHrefs} />
                                        </td>
                                    ) : null}
                                    {entryIndex === 0 ? (
                                        <td className="tissue-heatmap-diagnosis-demographic" rowSpan={entries.length}>
                                            {donorDemographics[donorId]?.age === 89 ? '89+' : (donorDemographics[donorId]?.age ?? 'n/a')}
                                        </td>
                                    ) : null}
                                    {entryIndex === 0 ? (
                                        <td className="tissue-heatmap-diagnosis-demographic" rowSpan={entries.length}>
                                            {donorDemographics[donorId]?.sex || 'n/a'}
                                        </td>
                                    ) : null}
                                    <td>
                                        {entry.outcome ? (
                                            <span
                                                className={
                                                    'tissue-heatmap-outcome-badge' +
                                                    (entry.outcome === 'Unacceptable' ? ' is-unacceptable' : ' is-acceptable')
                                                }>
                                                {entry.outcome}
                                            </span>
                                        ) : 'n/a'}
                                    </td>
                                    <td>{entry.final_neuropathological_diagnosis || 'n/a'}</td>
                                    <td>
                                        {entry.additional_notes || (entry.unacceptable_description ? '' : 'n/a')}
                                        {/* unacceptable_description is only ever submitted
                                            alongside outcome: "Unacceptable" (see
                                            get_brain_diagnosis_summary's own docstring) --
                                            surfaced here rather than as its own column since
                                            it's rare and reads as a 2nd kind of note, not a
                                            fundamentally different field. */}
                                        {entry.unacceptable_description ? (
                                            <div className="tissue-heatmap-unacceptable-note">
                                                <strong>Unacceptable: </strong>
                                                {entry.unacceptable_description}
                                            </div>
                                        ) : null}
                                    </td>
                                </tr>
                            ));
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
