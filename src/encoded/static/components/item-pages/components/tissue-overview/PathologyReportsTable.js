'use strict';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { OverlayTrigger, Popover, PopoverBody, PopoverHeader } from 'react-bootstrap';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import {
    SortableHeaderLabel,
    compareSortValues,
} from '../../../browse/browse-view/BrowseTissueHeatmapTable';
import { formatDonorAge } from '../donor-overview/ProtectedDonorViewDataCards';
import {
    getDonorHref,
    getDisplayText,
    getAutolysisScoreCellClass,
    PathologyOutcomeBadge,
} from './helpers';

// Only the fields this table reads, off a NonBrainPathologyReport /search/
// result -- `field=` keeps each report's embedded tissue_samples/
// histology_images down to just what's listed instead of their full embeds.
export const PATHOLOGY_REPORT_SEARCH_FIELDS = [
    'accession',
    'outcome',
    'unacceptable_description',
    'tissue_autolysis_score',
    'target_tissues',
    'non_target_tissues',
    'pathologic_findings',
    'histology_images.@id',
    'tissue_samples.display_title',
    'tissue_samples.sample_sources.donor.uuid',
]
    .map((field) => `field=${encodeURIComponent(field)}`)
    .join('&');

// NonBrainPathologyReport.pathologic_findings[].finding_type values, in
// schema order -- one column each in the aliquot table.
const FINDING_TYPES = ['Inflammation', 'Metaplasia', 'Neoplasia/Tumor/Carcinoma', 'Necrosis', 'Other'];

// Same 0..3 scale as NonBrainPathologyReport.tissue_autolysis_score's own
// schema description.
const AUTOLYSIS_SCORE_LABELS = ['None', 'Mild', 'Moderate', 'Severe'];

// The order NON_TARGET_TISSUE_PERCENTAGE_ORDER (item_utils/pathology_report.py)
// ranks bands in -- used to sort the Non-Target Tissue % column.
const NON_TARGET_PERCENTAGE_ORDER = ['[0-10]', '[11-25]', '[26-49]', '[50-100]'];

// A report's donor(s) -- normally one, via its tissue samples' Tissue.
export const getReportDonorUuids = (report) => {
    const uuids = new Set();
    (report?.tissue_samples || []).forEach((sample) => {
        (sample?.sample_sources || []).forEach((source) => {
            if (source?.donor?.uuid) uuids.add(source.donor.uuid);
        });
    });
    return Array.from(uuids);
};

export const getLinkId = (item) => (typeof item === 'string' ? item : item?.['@id']) || null;

// "/non-brain-pathology-reports/<uuid>/" -> "<uuid>".
export const getUuidFromAtId = (atId) => {
    const [, , uuid] = String(atId || '').split('/');
    return uuid || null;
};

// "[50-100]" -> "50-100%", "0" -> "0%".
const formatPercentageBand = (band) => (band ? `${String(band).replace(/^\[|\]$/g, '')}%` : null);

const getAliquotIds = (report) =>
    (report?.tissue_samples || []).map((sample) => sample?.display_title).filter(Boolean);

// A report's present target tissue subtypes, in submitted order.
const getPresentTargetTissues = (report) =>
    (report?.target_tissues || []).filter(
        (entry) =>
            entry?.target_tissue_present === 'Yes' && (entry.target_tissue_subtype || entry.target_tissue_percentage)
    );

// One { percentage, subtype } line per present target tissue subtype, e.g.
// "50-100%" | "Lung" (see TissuePercentLines).
const getTargetTissueLines = (report) =>
    getPresentTargetTissues(report).map((entry) => {
        return {
            percentage: formatPercentageBand(entry.target_tissue_percentage),
            subtype: entry.target_tissue_subtype,
        };
    });

const formatNonTargetSubtype = (subtype, description = null) =>
    subtype === 'Other' && description ? `Other (${description})` : subtype;

// Same shape, one per present non-target tissue subtype.
const getNonTargetTissueLines = (report) =>
    (report?.non_target_tissues || [])
        .filter((entry) => entry?.non_target_tissue_present === 'Yes' && entry.non_target_tissue_subtype)
        .map((entry) => {
            return {
                percentage: formatPercentageBand(entry.non_target_tissue_percentage),
                subtype: formatNonTargetSubtype(entry.non_target_tissue_subtype, entry.non_target_tissue_description),
            };
        });

// A Tissue's pathology_summary.target_tissues / non_target_tissues entries
// ({ subtype, percentage }) -- the donor row's rolled-up lines.
const getSummaryTissueLines = (entries) =>
    (entries || [])
        .filter((entry) => entry?.subtype)
        .map((entry) => {
            return { percentage: formatPercentageBand(entry.percentage), subtype: entry.subtype };
        });

// Each present finding as its finding_type plus display text -- the
// description when given (e.g. "Edema"), else just "Present".
export const getPresentFindings = (report) =>
    (report?.pathologic_findings || [])
        .filter((entry) => entry?.finding_present === 'Yes' && entry.finding_type)
        .map((entry) => {
            const percentage = formatPercentageBand(entry.finding_percentage);
            const text = entry.finding_description || 'Present';
            return { type: entry.finding_type, text: percentage ? `${text} (${percentage})` : text };
        });

const getAliquotSortKey = (report) => getAliquotIds(report)[0] || '';

// Each present target tissue subtype's own autolysis score, in the same
// order as getTargetTissueLines -- null for a subtype with no score. The
// aliquot table gives each pair its own sub-row (score beside its subtype,
// divided from the next pair by a line). Empty unless the scores add
// something to the report-level score: more than one subtype, or a
// different score.
const getSubtypeAutolysisScores = (report) => {
    const entries = getPresentTargetTissues(report);
    const scores = entries.map((entry) =>
        typeof entry.target_tissue_autolysis_score === 'number' ? entry.target_tissue_autolysis_score : null
    );
    if (!scores.some((score) => score !== null)) return [];
    const differs = scores.some((score) => score !== null && score !== report?.tissue_autolysis_score);
    return entries.length > 1 || differs ? scores : [];
};

// Target / non-target tissue lines: one row per tissue, "<percentage>
// <subtype>" as a single line of text, with a horizontal divider between
// rows -- the same layout in the donor rows and the aliquot table (design
// feedback).
export const TissuePercentLines = ({ lines, emptyText = 'None' }) =>
    lines.length > 0 ? (
        <div className="tissue-percent-lines">
            {lines.map(({ percentage, subtype }, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <div className="tissue-percent-line" key={i}>
                    {percentage || '-'} {subtype}
                </div>
            ))}
        </div>
    ) : (
        <span className="text-muted-placeholder">{emptyText}</span>
    );

// Lines stacked one per row, or a muted placeholder when there are none.
export const StackedLines = ({ lines, emptyText = 'None' }) =>
    lines.length > 0 ? (
        lines.map((line, i) => <div key={i}>{line}</div>)
    ) : (
        <span className="text-muted-placeholder">{emptyText}</span>
    );

// Column-header info icon -- hover/focus opens the portal's standard
// definitions popover (header band + padded body).
const HeaderInfo = ({ id, title, className = '', children }) => (
    <OverlayTrigger
        trigger={['hover', 'focus']}
        placement="top"
        overlay={
            <Popover
                id={id}
                className={'description-definitions-popover pathology-header-info-popover ' + className}>
                <PopoverHeader>{title}</PopoverHeader>
                <PopoverBody className="p-3">{children}</PopoverBody>
            </Popover>
        }>
        <i className="icon icon-info-circle fas pathology-header-info-icon" tabIndex={0} />
    </OverlayTrigger>
);

// `forDonorRow`: the donor table rolls several reports into one row, so its
// popovers also say how; the per-aliquot table shows one report per row.
export const AutolysisHeaderInfo = ({ forDonorRow = true }) => (
    <HeaderInfo
        id="tissue-autolysis-legend-popover"
        title="Tissue Autolysis Score"
        className="tissue-autolysis-legend-popover">
        <p>
            How far the tissue has broken down after death, as graded by the pathologist.
            {forDonorRow
                ? " The donor row shows the highest score across that donor's reports."
                : ' When target tissues are scored separately, each score is shown beside its target tissue, in its own color.'}{' '}
            An overall score of 3 makes a sample unacceptable.
        </p>
        {AUTOLYSIS_SCORE_LABELS.map((label, score) => (
            <div className="tissue-autolysis-legend-row" key={score}>
                <span className={`tissue-autolysis-legend-swatch score-${score}`}>{score}</span>
                {label}
            </div>
        ))}
    </HeaderInfo>
);

const NonTargetHeaderInfo = ({ forDonorRow = true }) => (
    <HeaderInfo id="non-target-tissue-info-popover" title="Non-Target Tissue %">
        <p className="mb-0">
            Tissue in the sample other than the target tissue (e.g. fibroadipose or lymphoid), with the percentage
            range of the sample it makes up.
            {forDonorRow
                ? " The donor row shows the highest range reported for each non-target tissue across that donor's reports."
                : ''}
        </p>
    </HeaderInfo>
);

const TargetTissueHeaderInfo = ({ forDonorRow = false }) => (
    <HeaderInfo id="target-tissue-info-popover" title="Target Tissue %">
        <p className="mb-0">
            The tissue the sample was meant to contain, with the percentage range of the sample it makes up. A sample
            is unacceptable if target tissues make up less than 10% of the tissue on the slide.
            {forDonorRow
                ? " The donor row shows the highest range reported for each target tissue across that donor's reports."
                : ''}
        </p>
    </HeaderInfo>
);

const OutcomeHeaderInfo = () => (
    <HeaderInfo id="pathology-outcome-info-popover" title="Outcome">
        A sample is unacceptable if any of the following apply:
        <ol className="mt-2 mb-0 ps-3">
            <li>target tissues comprise &lt;10% of the tissue on the slide;</li>
            <li>the overall autolysis score is 3;</li>
            <li>a significant unexpected pathological finding is present.</li>
        </ol>
    </HeaderInfo>
);

export const FindingsHeaderInfo = ({ isBrain = false }) => (
    <HeaderInfo id="pathologic-finding-info-popover" title="Unexpected/Pathologic Finding">
        <p className="mb-0">
            {isBrain
                ? 'Whether the pathologist reported a neuropathologic finding (developmental, infectious, inflammatory, neoplastic, TBI, vascular, neurodegenerative, metabolic or other). Artifacts are a specimen quality issue and are not counted. '
                : 'Whether the pathologist reported an unexpected or pathologic finding in the sample (inflammation, metaplasia, neoplasia/tumor/carcinoma, necrosis or other). '}
            The count covers all of the donor&apos;s reports; click it to open them. A significant finding makes a
            sample unacceptable.
        </p>
    </HeaderInfo>
);

// "N Findings" chip -- clicking it opens the donor's full pathology
// report(s) in the table (its row expands), where each finding is listed.
export const FindingsChip = ({ count, onClick }) => (
    <button type="button" className="pathology-findings-chip" onClick={onClick}>
        <i className="icon icon-flag fas" />
        {count} {count === 1 ? 'Finding' : 'Findings'}
    </button>
);

// Image link: the image itself when there's just one, else the matching
// HistologyImage search.
export const HistologyImagesLink = ({ imageIds, searchHref, showCount }) => {
    if (imageIds.length === 0) return null;
    const href = imageIds.length === 1 ? imageIds[0] : searchHref;
    return (
        <a className="histology-images-link" href={href} target="_blank" rel="noopener noreferrer">
            {showCount ? imageIds.length : null}
            <i className="icon icon-image fas" />
        </a>
    );
};

// Clinical Info column: one icon per history the donor has ("Yes" only),
// each in a fixed slot so the same icon lines up from row to row; hovering
// one shows its details (exposure frequency/duration, cancer type...).
// These live on MedicalHistory, which only ProtectedDonor links to, so they
// are protected (dbGaP) data -- fetched, and the column shown, only for
// users with protected access; the server filters the search by ACL either
// way. Icons are Font Awesome stand-ins until design ones arrive.
const CLINICAL_INFO_ITEMS = [
    { field: 'tobacco_use', title: 'Tobacco use', icon: 'smoking', exposureCategory: 'Tobacco' },
    { field: 'alcohol_use', title: 'Alcohol use', icon: 'wine-glass', exposureCategory: 'Alcohol' },
    { field: 'cancer_history', title: 'Cancer history', icon: 'ribbon' },
];

const EXPOSURE_FIELDS = [
    'category',
    'substance',
    'quantity',
    'quantity_unit',
    'frequency_category',
    'duration',
    'cessation',
    'cessation_duration',
    'comments',
];
const CANCER_FIELDS = ['cancer_type', 'cancer_current', 'cancer_chemotherapy', 'cancer_radiation_therapy'];

const CLINICAL_INFO_SEARCH_HREF =
    '/search/?type=ProtectedDonor&limit=all&field=uuid&' +
    [
        ...CLINICAL_INFO_ITEMS.map(({ field }) => `medical_history.${field}`),
        ...CANCER_FIELDS.map((f) => `medical_history.${f}`),
        ...EXPOSURE_FIELDS.map((f) => `medical_history.exposures.${f}`),
    ]
        .map((f) => `field=${encodeURIComponent(f)}`)
        .join('&');

/**
 * Medical history per ProtectedDonor uuid -- `{ tobacco_use, ... }` -- or
 * null when the user has no protected access (column hidden) or while it
 * loads.
 */
export function useDonorClinicalInfo(hasProtectedAccess) {
    const [infoByProtectedDonorUuid, setInfo] = useState(null);
    useEffect(() => {
        if (!hasProtectedAccess) {
            setInfo(null);
            return;
        }
        const onResponse = (resp) => {
            const byUuid = {};
            (resp?.['@graph'] || []).forEach((item) => {
                if (item?.uuid) byUuid[item.uuid] = item.medical_history?.[0] || {};
            });
            setInfo(byUuid);
        };
        // A search with no results comes back as an error response.
        ajax.load(CLINICAL_INFO_SEARCH_HREF, onResponse, 'GET', onResponse);
    }, [hasProtectedAccess]);
    return infoByProtectedDonorUuid;
}

export const ClinicalInfoHeaderInfo = () => (
    <HeaderInfo id="clinical-info-info-popover" title="Clinical Info">
        <p>Shown when the donor has a history of:</p>
        {CLINICAL_INFO_ITEMS.map(({ title, icon }) => (
            <div className="clinical-info-legend-row" key={icon}>
                <i className={`icon icon-${icon} fas`} />
                {title}
            </div>
        ))}
    </HeaderInfo>
);

const pluralYears = (n) => `${n} ${n === 1 ? 'year' : 'years'}`;

// Label/value rows for one Exposure; empty fields are left out.
function exposureDetailRows(exposure) {
    const {
        quantity,
        quantity_unit,
        frequency_category,
        duration,
        cessation,
        cessation_duration,
        comments,
    } = exposure;
    const rows = [];
    if (quantity != null) rows.push(['Quantity', [quantity, quantity_unit].filter((v) => v != null).join(' ')]);
    if (frequency_category) rows.push(['Frequency', frequency_category]);
    if (duration != null) rows.push(['Duration', pluralYears(duration)]);
    if (cessation) {
        rows.push([
            'Ceased',
            cessation === 'Yes' && cessation_duration != null
                ? `Yes, ${pluralYears(cessation_duration)} before death`
                : cessation,
        ]);
    }
    if (comments) rows.push(['Comments', comments]);
    return rows;
}

function cancerDetailRows(info) {
    const rows = [];
    if (info.cancer_type?.length) rows.push(['Type', info.cancer_type.join(', ')]);
    if (info.cancer_current) rows.push(['Current', info.cancer_current]);
    if (info.cancer_chemotherapy) rows.push(['Chemotherapy', info.cancer_chemotherapy]);
    if (info.cancer_radiation_therapy) rows.push(['Radiation therapy', info.cancer_radiation_therapy]);
    return rows;
}

// One grid for all rows, so values line up under the longest label.
const ClinicalInfoDetailRows = ({ rows }) => (
    <div className="clinical-info-detail-grid">
        {rows.map(([label, value]) => (
            <React.Fragment key={label}>
                <span className="clinical-info-detail-label">{label}</span>
                <span>{value}</span>
            </React.Fragment>
        ))}
    </div>
);

// Popover body for one icon: an exposure category may have several
// Exposure items (e.g. cigarettes and cigars), each under its substance.
const ClinicalInfoDetails = ({ item, info }) => {
    if (!item.exposureCategory) {
        const rows = cancerDetailRows(info);
        return rows.length ? <ClinicalInfoDetailRows rows={rows} /> : <span>No further details</span>;
    }
    const exposures = (info.exposures || []).filter((e) => e?.category === item.exposureCategory);
    const blocks = exposures
        .map((e) => {
            return { substance: e.substance, rows: exposureDetailRows(e) };
        })
        .filter(({ rows }) => rows.length);
    if (!blocks.length) return <span>No further details</span>;
    const showSubstance = blocks.length > 1;
    return blocks.map(({ substance, rows }, i) => (
        <div className="clinical-info-detail-block" key={i}>
            {showSubstance && substance ? <div className="clinical-info-detail-substance">{substance}</div> : null}
            <ClinicalInfoDetailRows rows={rows} />
        </div>
    ));
};

// Every item keeps its slot, empty when the donor doesn't have it, so the
// same icon sits in the same place on every row.
export const ClinicalInfoIcons = ({ info }) => (
    <span className="clinical-info-icons">
        {CLINICAL_INFO_ITEMS.map((item) =>
            info?.[item.field] === 'Yes' ? (
                <OverlayTrigger
                    key={item.icon}
                    trigger={['hover', 'focus']}
                    placement="top"
                    overlay={
                        <Popover
                            id={`clinical-info-${item.icon}-popover`}
                            className="description-definitions-popover clinical-info-popover">
                            <PopoverHeader>{item.title}</PopoverHeader>
                            <PopoverBody className="p-3">
                                <ClinicalInfoDetails item={item} info={info} />
                            </PopoverBody>
                        </Popover>
                    }>
                    <span className="clinical-info-slot" tabIndex={0} aria-label={item.title}>
                        <i className={`icon icon-${item.icon} fas`} />
                    </span>
                </OverlayTrigger>
            ) : (
                <span key={item.icon} className="clinical-info-slot" />
            )
        )}
    </span>
);

/**
 * Drag-to-resize columns for a fixed-layout table, as on the portal's
 * search tables: `initialWidths` are percentages (one per column, summing
 * to 100); dragging the handle on a header's right edge moves width between
 * that column and the next one. Widths reset when the column set changes.
 */
export function useResizableColumns(initialWidths) {
    // initialWidths' contents, so a new (equal) array each render doesn't
    // reset a drag.
    const initialKey = initialWidths.join(',');
    const [widths, setWidths] = useState(initialWidths);
    useEffect(() => {
        setWidths(initialWidths);
    }, [initialKey]);

    const startResize = (index, event) => {
        event.preventDefault();
        event.stopPropagation();
        const table = event.currentTarget.closest('table');
        const tableWidth = table ? table.getBoundingClientRect().width : 0;
        if (!tableWidth) return;
        const startX = event.clientX;
        const start = widths.slice();
        const minWidth = 4;
        const onMove = (moveEvent) => {
            const delta = ((moveEvent.clientX - startX) / tableWidth) * 100;
            const clamped = Math.max(minWidth - start[index], Math.min(delta, start[index + 1] - minWidth));
            const next = start.slice();
            next[index] += clamped;
            next[index + 1] -= clamped;
            setWidths(next);
        };
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            document.body.classList.remove('is-resizing-columns');
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        document.body.classList.add('is-resizing-columns');
    };

    const colgroup = (
        <colgroup>
            {widths.map((width, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <col key={i} style={{ width: `${width}%` }} />
            ))}
        </colgroup>
    );
    // Every header but the last gets one.
    const renderResizeHandle = (index) =>
        index < widths.length - 1 ? (
            <span
                className="column-resize-handle"
                aria-hidden="true"
                // eslint-disable-next-line react/jsx-no-bind
                onMouseDown={(event) => startResize(index, event)}
                // eslint-disable-next-line react/jsx-no-bind
                onClick={(event) => event.stopPropagation()}
            />
        ) : null;
    return { colgroup, renderResizeHandle, widths };
}

// Every donor's reports, keyed by donor uuid -- null while `reports` loads.
export const groupReportsByDonorUuid = (reports) => {
    const byDonor = {};
    (reports || []).forEach((report) => {
        getReportDonorUuids(report).forEach((uuid) => {
            (byDonor[uuid] || (byDonor[uuid] = [])).push(report);
        });
    });
    return byDonor;
};

// HistologyImage search for one donor's images of this tissue_type -- what
// the donor row's image count links to when there's more than one.
export const getDonorHistologyImagesHref = (tissueTypeValue, donorLabel) =>
    '/search/?type=HistologyImage' +
    `&pathology_reports.tissue_samples.sample_sources.tissue_type=${encodeURIComponent(tissueTypeValue)}` +
    `&pathology_reports.tissue_samples.sample_sources.donor.display_title=${encodeURIComponent(donorLabel)}`;

/**
 * Click-to-sort for a donor table -- same asc/desc/none cycle as
 * BrowseTissueHeatmapTable.js's own tables. `sortValueGetters` maps a column
 * key to a row's sort value; a column without one isn't sortable.
 */
export function useSortableRows(rows, sortValueGetters) {
    const [sortState, setSortState] = useState(null);
    const sortedRows = useMemo(() => {
        const getSortValue = sortState ? sortValueGetters[sortState.key] : null;
        if (!getSortValue) return rows;
        return [...rows].sort((a, b) => compareSortValues(getSortValue(a), getSortValue(b), sortState.direction));
        // sortValueGetters only reads its arguments, so it isn't a dependency.
    }, [rows, sortState]);
    const renderSortableHeader = (key, label) => (
        <SortableHeaderLabel
            label={label}
            sortDirection={sortState?.key === key ? sortState.direction : null}
            // eslint-disable-next-line react/jsx-no-bind
            onClick={() => {
                setSortState((prev) => {
                    if (!prev || prev.key !== key) return { key, direction: 'asc' };
                    if (prev.direction === 'asc') return { key, direction: 'desc' };
                    return null;
                });
            }}
        />
    );
    return { sortedRows, renderSortableHeader };
}

// A donor row's findings state: true/false once it has reports, null
// without any (n/a) -- what the Findings filter matches on.
const getRowHasFindings = ({ donorReports, findings }) =>
    donorReports && donorReports.length > 0 ? findings.length > 0 : null;

// A connected button group with its name above it (design review 2026-12),
// same segmented look as the Cohort chart's Tissue Type filter. Single
// choice by default; `multiple` makes each button a toggle (`value` is then
// an array of the selected option values).
const FilterButtonGroup = ({ label, ariaLabel, options, value, onChange, multiple = false }) => (
    <div className="pathology-table-filter-group">
        <span className="pathology-table-filter-label">{label}</span>
        <div className="btn-group btn-group-sm" role="group" aria-label={ariaLabel}>
            {options.map(({ value: optionValue, title, icon }) => {
                const isActive = multiple ? value.includes(optionValue) : value === optionValue;
                const handleClick = () => {
                    if (!multiple) {
                        onChange(optionValue);
                        return;
                    }
                    onChange(isActive ? value.filter((v) => v !== optionValue) : [...value, optionValue]);
                };
                return (
                    <button
                        key={title}
                        type="button"
                        className={`btn ${isActive ? 'btn-secondary' : 'btn-outline-secondary'}`}
                        aria-pressed={multiple ? isActive : undefined}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={handleClick}>
                        {icon ? <i className={`icon icon-${icon} fas`} aria-hidden="true" /> : null}
                        {title}
                    </button>
                );
            })}
        </div>
    </div>
);

// Clinical Information filter: the Clinical Info column's own icons, labeled
// "Tobacco" (not "Smoking"). A toggle each; a donor matches when any selected
// history is "Yes" -- only offered with protected access, like the column.
const CLINICAL_FILTER_OPTIONS = [
    { value: 'tobacco_use', title: 'Tobacco', icon: 'smoking' },
    { value: 'alcohol_use', title: 'Alcohol', icon: 'wine-glass' },
    { value: 'cancer_history', title: 'Cancer History', icon: 'ribbon' },
];

const FINDINGS_FILTER_OPTIONS = [
    { value: null, title: 'All' },
    { value: true, title: 'Yes' },
    { value: false, title: 'No' },
];

/**
 * Client-side filters for a donor table -- every row is already loaded, so
 * nothing goes back to the server: a Donor ID text match, one of the
 * donors' own `donor_groups` (same All | ... button group as the Cohort
 * chart's Tissue Type filter), and whether the donor's reports have any
 * finding. Opening a report from outside (the aliquot diagram) clears them
 * so its donor row can't be hidden. Also carries the Open/Close All
 * Reports button (`expandedDonorUuids` + `onSetExpandedDonors(uuids)`),
 * which acts on the rows the filters leave.
 */
export function useDonorTableFilters(
    rows,
    highlightedReportId,
    { expandedDonorUuids, onSetExpandedDonors, clinicalInfo = null } = {}
) {
    const [query, setQuery] = useState('');
    const [donorGroup, setDonorGroup] = useState(null);
    const [hasFindings, setHasFindings] = useState(null);
    const [clinicalFields, setClinicalFields] = useState([]);

    useEffect(() => {
        if (!highlightedReportId) return;
        setQuery('');
        setDonorGroup(null);
        setHasFindings(null);
        setClinicalFields([]);
    }, [highlightedReportId]);

    const groups = useMemo(
        () => Array.from(new Set(rows.flatMap(({ donor: d }) => d?.donor_groups || []))).sort(),
        [rows]
    );

    const filteredRows = useMemo(() => {
        const text = query.trim().toLowerCase();
        return rows.filter(({ donor: d }) => {
            if (text && !getDisplayText(d).toLowerCase().includes(text)) return false;
            return !donorGroup || (d?.donor_groups || []).includes(donorGroup);
        }).filter((row) => hasFindings === null || getRowHasFindings(row) === hasFindings)
            .filter(({ donor: d }) => {
                if (!clinicalInfo || clinicalFields.length === 0) return true;
                const info = clinicalInfo[d?.protected_donor?.uuid] || {};
                return clinicalFields.some((field) => info[field] === 'Yes');
            });
    }, [rows, query, donorGroup, hasFindings, clinicalInfo, clinicalFields]);

    const isFiltered =
        !!query.trim() || !!donorGroup || hasFindings !== null || (!!clinicalInfo && clinicalFields.length > 0);

    // Rows with reports to open; "Close" once every one of them is open.
    const openableUuids = filteredRows
        .filter(({ donorReports }) => donorReports && donorReports.length > 0)
        .map(({ donor: d }) => d.uuid);
    const allOpen =
        openableUuids.length > 0 && openableUuids.every((uuid) => expandedDonorUuids?.has(uuid));

    const filterBar = (
        <div className="pathology-table-filters">
            <span className="pathology-table-search">
                <i className="icon icon-search fas" aria-hidden="true" />
                <input
                    type="search"
                    className="form-control form-control-sm"
                    placeholder="Search Donor ID"
                    aria-label="Search Donor ID"
                    value={query}
                    // eslint-disable-next-line react/jsx-no-bind
                    onChange={(e) => setQuery(e.target.value)}
                />
            </span>
            {groups.length > 0 ? (
                <FilterButtonGroup
                    label="Donor Group"
                    ariaLabel="Filter donors by donor group"
                    options={[null, ...groups].map((group) => {
                        return { value: group, title: group || 'All' };
                    })}
                    value={donorGroup}
                    onChange={setDonorGroup}
                />
            ) : null}
            <FilterButtonGroup
                label="Findings"
                ariaLabel="Filter donors by whether their reports have findings"
                options={FINDINGS_FILTER_OPTIONS}
                value={hasFindings}
                onChange={setHasFindings}
            />
            {clinicalInfo ? (
                <FilterButtonGroup
                    label="Clinical Information"
                    ariaLabel="Filter donors by clinical information"
                    options={CLINICAL_FILTER_OPTIONS}
                    value={clinicalFields}
                    onChange={setClinicalFields}
                    multiple
                />
            ) : null}
            <span className="pathology-table-filter-count text-muted small">
                {isFiltered
                    ? `${filteredRows.length} of ${rows.length} donors`
                    : `${rows.length} ${rows.length === 1 ? 'donor' : 'donors'}`}
            </span>
            {onSetExpandedDonors ? (
                <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    disabled={openableUuids.length === 0}
                    // eslint-disable-next-line react/jsx-no-bind
                    onClick={() => onSetExpandedDonors(allOpen ? [] : openableUuids)}>
                    {allOpen ? 'Close All Reports' : 'Open All Reports'}
                </button>
            ) : null}
        </div>
    );

    return { filteredRows, filterBar };
}

// Shown in place of the donor rows when the filters leave none.
export const NoMatchingDonorsRow = ({ colSpan }) => (
    <tbody>
        <tr>
            <td colSpan={colSpan} className="text-muted-placeholder">
                No donors match these filters.
            </td>
        </tr>
    </tbody>
);

// Opens the first donor row that has reports, once, as soon as reports load
// -- shows readers what an expanded report holds and that rows expand
// (design review 2026-12). Skipped if a row is already open (e.g. opened from
// the aliquot diagram first); collapsing it afterwards is left alone.
// Experimental, admin-only (same gating as BrowseTissueHeatmapTable's gear
// panel): lets the designer compare open-report treatments live (design
// review 2026-12 asked for options). The chosen key becomes a
// `pathology-open-style-<key>` class on the Pathology Reports card; see
// _item-pages.scss. In-memory only, resets on page load.
export const OPEN_REPORT_STYLE_OPTIONS = [
    { value: 'outline-wash', title: 'Outline + background' },
    { value: 'wash', title: 'Background only' },
    { value: 'bar', title: 'Left bar' },
    { value: 'none', title: 'None' },
];
export const DEFAULT_OPEN_REPORT_STYLE = 'wash';

export function OpenReportStyleSettings({ value, onChange }) {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef(null);

    useEffect(() => {
        if (!isOpen) return undefined;
        function handleOutsideEvent(event) {
            if (event.type === 'keydown' && event.key !== 'Escape') return;
            if (event.type === 'mousedown' && containerRef.current?.contains(event.target)) {
                return;
            }
            setIsOpen(false);
        }
        document.addEventListener('mousedown', handleOutsideEvent);
        document.addEventListener('keydown', handleOutsideEvent);
        return () => {
            document.removeEventListener('mousedown', handleOutsideEvent);
            document.removeEventListener('keydown', handleOutsideEvent);
        };
    }, [isOpen]);

    return (
        <div className="tissue-heatmap-admin-settings pathology-open-style-settings" ref={containerRef}>
            <button
                type="button"
                className="tissue-heatmap-admin-settings-toggle"
                // eslint-disable-next-line react/jsx-no-bind
                onClick={() => setIsOpen((prev) => !prev)}
                aria-expanded={isOpen}
                title="Admin display settings (this page view only)">
                <i className="icon icon-fw icon-gear fas" />
            </button>
            {isOpen ? (
                <div className="tissue-heatmap-admin-settings-panel">
                    <p className="tissue-heatmap-admin-settings-label">Open report style</p>
                    {OPEN_REPORT_STYLE_OPTIONS.map((option) => (
                        <label key={option.value} className="tissue-heatmap-admin-settings-checkbox-row">
                            <input
                                type="radio"
                                name="pathology-open-report-style"
                                checked={value === option.value}
                                // eslint-disable-next-line react/jsx-no-bind
                                onChange={() => onChange(option.value)}
                            />
                            {option.title}
                        </label>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

export function useOpenFirstReportOnce(sortedRows, expandedDonorUuids, onToggleDonor) {
    const hasOpened = useRef(false);
    useEffect(() => {
        if (hasOpened.current) return;
        if (expandedDonorUuids.size > 0) {
            hasOpened.current = true;
            return;
        }
        const firstWithReports = sortedRows.find(({ donorReports }) => donorReports && donorReports.length > 0);
        if (!firstWithReports) return;
        hasOpened.current = true;
        onToggleDonor(firstWithReports.donor.uuid);
    }, [sortedRows, expandedDonorUuids, onToggleDonor]);
}

// Brings a report opened from outside (the aliquot diagram) into view once
// its donor's row has expanded -- the report's element carries
// `id="pathology-report-<uuid>"`.
export function useScrollToHighlightedReport(highlightedReportId, expandedDonorUuids) {
    useEffect(() => {
        if (!highlightedReportId) return;
        const reportUuid = getUuidFromAtId(highlightedReportId);
        const element = reportUuid ? document.getElementById(`pathology-report-${reportUuid}`) : null;
        if (element) element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [highlightedReportId, expandedDonorUuids]);
}

// Every column but the finding types has a set width, so on a wider screen
// the extra room goes to the findings, which hold the longest text (design
// feedback).
// The aliquot table's column widths (%) from the donor table's current ones,
// so its Autolysis / Target / Non-Target columns sit exactly under the donor
// row's, at any window width and after a column drag (design review
// 2026-12): Aliquot ID under Donor ID, Outcome under Age + Sex, the finding
// columns sharing Findings (+ Clinical Info), Histology under Histology.
// `widths` is useResizableColumns' array for PathologyReportsTable's columns.
const getAliquotColumnWidths = (widths, showClinicalInfo) => {
    const [donor, age, sex, autolysis, target, nonTarget, findings, ...rest] = widths;
    const clinical = showClinicalInfo ? rest[0] : 0;
    const histology = rest[rest.length - 1];
    const finding = (findings + clinical) / FINDING_TYPES.length;
    return [donor, age + sex, autolysis, target, nonTarget, ...FINDING_TYPES.map(() => finding), histology];
};

const AliquotReportsTable = ({ reports, highlightedReportId, enableConditionalColor, columnWidths }) => (
    <div className="pathology-aliquot-table-scroll">
        <table className="pathology-aliquot-table has-report-subrows">
            <colgroup>
                {columnWidths.map((width, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <col key={i} style={{ width: `${width}%` }} />
                ))}
            </colgroup>
            <thead>
                <tr>
                    <th>Aliquot ID</th>
                    <th>
                        Outcome
                        <OutcomeHeaderInfo />
                    </th>
                    <th>
                        Autolysis
                        <AutolysisHeaderInfo forDonorRow={false} />
                    </th>
                    <th>
                        Target Tissue %
                        <TargetTissueHeaderInfo />
                    </th>
                    <th>
                        Non-Target Tissue %
                        <NonTargetHeaderInfo forDonorRow={false} />
                    </th>
                    {FINDING_TYPES.map((type) => (
                        // A line-break opportunity after each "/" -- "Neoplasia/Tumor/Carcinoma"
                        // is otherwise one unbreakable word in its narrow column.
                        <th key={type} className="pathology-finding-header">
                            {type.split('/').map((part, i, parts) => (
                                <React.Fragment key={i}>
                                    {part}
                                    {i < parts.length - 1 ? (
                                        <>
                                            /<wbr />
                                        </>
                                    ) : null}
                                </React.Fragment>
                            ))}
                        </th>
                    ))}
                    <th>Histology</th>
                </tr>
            </thead>
            <tbody>
                {reports.map((report, reportIndex) => {
                    const reportId = report['@id'];
                    const findings = getPresentFindings(report);
                    const imageIds = (report.histology_images || []).map(getLinkId).filter(Boolean);
                    const reportUuid = getUuidFromAtId(reportId);
                    const targetLines = getTargetTissueLines(report);
                    const subtypeScores = getSubtypeAutolysisScores(report);
                    // One sub-row per (autolysis score, target tissue) pair when the
                    // subtypes are scored separately; the other cells span them all.
                    let pairs = [{ score: report.tissue_autolysis_score, targetLines }];
                    if (subtypeScores.length > 0) {
                        pairs = subtypeScores.map((score, i) => {
                            return { score, targetLines: [targetLines[i]] };
                        });
                    }
                    const rowSpan = pairs.length;
                    const rowClassName =
                        [
                            reportIndex % 2 === 1 ? 'is-zebra' : null,
                            reportId === highlightedReportId ? 'is-highlighted' : null,
                        ]
                            .filter(Boolean)
                            .join(' ') || undefined;
                    const renderPairCells = ({ score, targetLines: lines }) => (
                        <>
                            <td className={enableConditionalColor ? getAutolysisScoreCellClass(score) : ''}>
                                {getDisplayText(score)}
                            </td>
                            <td className="tissue-lines-cell">
                                <TissuePercentLines lines={lines} />
                            </td>
                        </>
                    );
                    return (
                        <React.Fragment key={reportId}>
                            <tr id={reportUuid ? `pathology-report-${reportUuid}` : undefined} className={rowClassName}>
                                <td rowSpan={rowSpan}>
                                    <a href={reportId} target="_blank" rel="noopener noreferrer">
                                        <StackedLines lines={getAliquotIds(report)} emptyText={report.accession} />
                                    </a>
                                </td>
                                <td rowSpan={rowSpan}>
                                    <PathologyOutcomeBadge
                                        outcome={report.outcome}
                                        unacceptableDescription={report.unacceptable_description}
                                    />
                                </td>
                                {renderPairCells(pairs[0])}
                                <td rowSpan={rowSpan} className="tissue-lines-cell">
                                    <TissuePercentLines lines={getNonTargetTissueLines(report)} />
                                </td>
                                {FINDING_TYPES.map((type) => {
                                    const lines = findings.filter((f) => f.type === type).map((f) => f.text);
                                    return (
                                        <td
                                            key={type}
                                            rowSpan={rowSpan}
                                            className={lines.length > 0 ? 'is-finding-present is-finding-text' : undefined}>
                                            <StackedLines lines={lines} />
                                        </td>
                                    );
                                })}
                                <td rowSpan={rowSpan}>
                                    {imageIds.length > 0 ? (
                                        <HistologyImagesLink
                                            imageIds={imageIds}
                                            searchHref={`/search/?type=HistologyImage&pathology_reports.uuid=${reportUuid}`}
                                            showCount={imageIds.length > 1}
                                        />
                                    ) : (
                                        <span className="text-muted-placeholder">-</span>
                                    )}
                                </td>
                            </tr>
                            {pairs.slice(1).map((pair, i) => (
                                <tr key={i} className={['is-subrow', rowClassName].filter(Boolean).join(' ')}>
                                    {renderPairCells(pair)}
                                </tr>
                            ))}
                        </React.Fragment>
                    );
                })}
            </tbody>
        </table>
    </div>
);

/**
 * Donor rows for a non-brain tissue_type, each expandable into its aliquots'
 * own pathology reports. `donors` are TissueTypeView's {donor, tissue}
 * entries (one representative Tissue per donor); `reports` are every
 * NonBrainPathologyReport for this tissue_type, or null while loading.
 * Expanded rows are controlled by the caller so the aliquot diagram's report
 * links can open a donor's row.
 */
export default function PathologyReportsTable({
    donors,
    reports,
    tissueName,
    tissueTypeValue,
    tissueIconSrc,
    userDownloadAccess,
    enableConditionalColor = true,
    expandedDonorUuids,
    onToggleDonor,
    // (donorUuids) -> sets exactly these rows open -- Open/Close All Reports.
    onSetExpandedDonors = null,
    highlightedReportId = null,
}) {
    const clinicalInfo = useDonorClinicalInfo(!!userDownloadAccess?.protected);
    const showClinicalInfo = !!clinicalInfo;
    const reportsByDonorUuid = useMemo(() => {
        const byDonor = groupReportsByDonorUuid(reports);
        Object.values(byDonor).forEach((list) =>
            list.sort((a, b) =>
                getAliquotSortKey(a).localeCompare(getAliquotSortKey(b), undefined, { numeric: true })
            )
        );
        return byDonor;
    }, [reports]);

    const rows = useMemo(
        () =>
            donors.map(({ donor: d, tissue: t }) => {
                const donorReports = reports ? reportsByDonorUuid[d.uuid] || [] : null;
                const findings = (donorReports || []).flatMap((report) => {
                    const aliquotId = getAliquotIds(report).join(', ') || report.accession;
                    return getPresentFindings(report).map((finding) => {
                        return { aliquotId, ...finding };
                    });
                });
                const imageIds = Array.from(
                    new Set(
                        (donorReports || []).flatMap((report) =>
                            (report.histology_images || []).map(getLinkId).filter(Boolean)
                        )
                    )
                );
                const nonTargetTissues = t?.pathology_summary?.non_target_tissues || [];
                const targetTissues = t?.pathology_summary?.target_tissues || [];
                return { donor: d, tissue: t, donorReports, findings, imageIds, nonTargetTissues, targetTissues };
            }),
        [donors, reports, reportsByDonorUuid]
    );

    const { filteredRows, filterBar } = useDonorTableFilters(rows, highlightedReportId, {
        expandedDonorUuids,
        onSetExpandedDonors,
        clinicalInfo,
    });

    // Histology Images isn't sortable -- it's a link/count.
    const { sortedRows, renderSortableHeader } = useSortableRows(filteredRows, {
        donorId: ({ donor: d }) => getDisplayText(d),
        age: ({ donor: d }) => (typeof d?.age === 'number' ? d.age : null),
        sex: ({ donor: d }) => d?.sex ?? null,
        autolysisScore: ({ tissue: t }) => t?.pathology_summary?.autolysis_score ?? null,
        target: ({ targetTissues }) =>
            targetTissues.length > 0
                ? Math.max(...targetTissues.map((entry) => NON_TARGET_PERCENTAGE_ORDER.indexOf(entry.percentage)))
                : null,
        nonTarget: ({ nonTargetTissues }) =>
            nonTargetTissues.length > 0
                ? Math.max(...nonTargetTissues.map((entry) => NON_TARGET_PERCENTAGE_ORDER.indexOf(entry.percentage)))
                : null,
        findings: ({ donorReports, findings }) => (donorReports && donorReports.length > 0 ? findings.length : null),
    });

    useScrollToHighlightedReport(highlightedReportId, expandedDonorUuids);
    useOpenFirstReportOnce(sortedRows, expandedDonorUuids, onToggleDonor);

    // Donor ID, Age, Sex, Autolysis, Target %, Non-Target %, Findings,
    // [Clinical Info], Histology Images (Clinical Info after Findings, per
    // design review 2026-12).
    // Findings is the widest: its 5 finding columns sit under it (see
    // getAliquotColumnWidths).
    const { colgroup, renderResizeHandle, widths } = useResizableColumns(
        showClinicalInfo ? [10.5, 5.5, 5.5, 9.5, 13, 15, 21, 9.5, 10.5] : [11, 6, 6, 10, 14, 16, 26, 11]
    );
    const aliquotColumnWidths = getAliquotColumnWidths(widths, showClinicalInfo);
    const columnCount = showClinicalInfo ? 9 : 8;

    if (donors.length === 0) {
        return <div className="pathology-reports-empty">No donor data available for this tissue type.</div>;
    }

    const headers = [
        renderSortableHeader('donorId', 'Donor ID'),
        renderSortableHeader('age', 'Age'),
        renderSortableHeader('sex', 'Sex'),
        <>
            {renderSortableHeader('autolysisScore', 'Autolysis')}
            <AutolysisHeaderInfo />
        </>,
        <>
            {renderSortableHeader('target', 'Target Tissue %')}
            <TargetTissueHeaderInfo forDonorRow />
        </>,
        <>
            {renderSortableHeader('nonTarget', 'Non-Target Tissue %')}
            <NonTargetHeaderInfo />
        </>,
        <>
            {renderSortableHeader('findings', 'Unexpected/Pathologic Finding')}
            <FindingsHeaderInfo />
        </>,
        showClinicalInfo ? (
            <>
                Clinical Info
                <ClinicalInfoHeaderInfo />
            </>
        ) : null,
        'Histology Images',
    ].filter((header) => header !== null);

    const table = (
        <table className="tissue-donor-table pathology-reports-table table">
            {colgroup}
            <thead>
                <tr>
                    {headers.map((header, i) => (
                        // eslint-disable-next-line react/no-array-index-key
                        <th key={i}>
                            {header}
                            {renderResizeHandle(i)}
                        </th>
                    ))}
                </tr>
            </thead>
            {sortedRows.map(({ donor: d, tissue: t, donorReports, findings, imageIds, nonTargetTissues, targetTissues }) => {
                const donorHref = getDonorHref(d, userDownloadAccess);
                const pathologySummary = t?.pathology_summary || null;
                const isExpanded = expandedDonorUuids.has(d.uuid);
                const hasReports = !!donorReports && donorReports.length > 0;
                const donorLabel = getDisplayText(d);
                return (
                    // One <tbody> per donor so a donor row and its expanded
                    // aliquot row stay together (and share zebra striping).
                    <tbody key={d.uuid} className={isExpanded ? 'is-expanded' : undefined}>
                        <tr className="pathology-donor-row">
                            <td>
                                <button
                                    type="button"
                                    className="pathology-row-toggle"
                                    aria-expanded={isExpanded}
                                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${donorLabel} pathology reports`}
                                    // eslint-disable-next-line react/jsx-no-bind
                                    onClick={() => onToggleDonor(d.uuid)}>
                                    <i className={`icon ${isExpanded ? 'icon-circle-minus' : 'icon-circle-plus'}`} />
                                </button>
                                {donorHref ? <a href={donorHref}>{donorLabel}</a> : donorLabel}
                            </td>
                            <td>{getDisplayText(formatDonorAge(d.age))}</td>
                            <td>{getDisplayText(d.sex)}</td>
                            <td
                                className={
                                    enableConditionalColor
                                        ? getAutolysisScoreCellClass(pathologySummary?.autolysis_score)
                                        : ''
                                }>
                                {getDisplayText(pathologySummary?.autolysis_score)}
                            </td>
                            <td className="tissue-lines-cell">
                                {pathologySummary ? (
                                    <TissuePercentLines lines={getSummaryTissueLines(targetTissues)} />
                                ) : (
                                    <span className="text-muted-placeholder">n/a</span>
                                )}
                            </td>
                            <td className="tissue-lines-cell">
                                {pathologySummary ? (
                                    <TissuePercentLines lines={getSummaryTissueLines(nonTargetTissues)} />
                                ) : (
                                    <span className="text-muted-placeholder">n/a</span>
                                )}
                            </td>
                            <td>
                                {donorReports === null ? (
                                    <i className="icon icon-circle-notch icon-spin fas" />
                                ) : !hasReports ? (
                                    <span className="text-muted-placeholder">n/a</span>
                                ) : findings.length > 0 ? (
                                    <span className="pathology-findings-cell">
                                        Yes :
                                        <FindingsChip
                                            count={findings.length}
                                            // eslint-disable-next-line react/jsx-no-bind
                                            onClick={() => {
                                                if (!isExpanded) onToggleDonor(d.uuid);
                                            }}
                                        />
                                    </span>
                                ) : (
                                    <span className="text-muted-placeholder">No</span>
                                )}
                            </td>
                            {showClinicalInfo ? (
                                <td>
                                    <ClinicalInfoIcons info={clinicalInfo[d.protected_donor?.uuid]} />
                                </td>
                            ) : null}
                            <td>
                                {imageIds.length > 0 ? (
                                    <HistologyImagesLink
                                        imageIds={imageIds}
                                        searchHref={getDonorHistologyImagesHref(tissueTypeValue, donorLabel)}
                                        showCount
                                    />
                                ) : (
                                    <span className="text-muted-placeholder">n/a</span>
                                )}
                            </td>
                        </tr>
                        {isExpanded ? (
                            <tr className="pathology-aliquot-row">
                                <td colSpan={columnCount} className="is-column-aligned">
                                    <div className="pathology-aliquot-heading">
                                        {tissueIconSrc ? (
                                            <i
                                                className="tissue-icon-mask"
                                                style={{
                                                    WebkitMaskImage: `url(${tissueIconSrc})`,
                                                    maskImage: `url(${tissueIconSrc})`,
                                                }}
                                            />
                                        ) : null}
                                        {donorLabel} {tissueName} Aliquot - Pathology Reports
                                    </div>
                                    {donorReports === null ? (
                                        <i className="icon icon-circle-notch icon-spin fas" />
                                    ) : hasReports ? (
                                        <AliquotReportsTable
                                            columnWidths={aliquotColumnWidths}
                                            reports={donorReports}
                                            highlightedReportId={highlightedReportId}
                                            enableConditionalColor={enableConditionalColor}
                                        />
                                    ) : (
                                        <div className="pathology-reports-empty">
                                            No pathology reports for this donor yet.
                                        </div>
                                    )}
                                </td>
                            </tr>
                        ) : null}
                    </tbody>
                );
            })}
            {sortedRows.length === 0 ? <NoMatchingDonorsRow colSpan={columnCount} /> : null}
        </table>
    );

    return (
        <>
            {filterBar}
            {table}
        </>
    );
}
