'use strict';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import ReactTooltip from 'react-tooltip';
import { ajax, JWT, navigate } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import {
    DotRouter,
    DotRouterTab,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/DotRouter';
import { GERM_LAYER_COLORS } from '../../util/germ-layer-colors';
import { getTissueInternalCodeFromFacetTerm } from '../../util/data';
import { getTissueColorHex } from '../../item-pages/components/tissue-overview/helpers';
import {
    BrainFindingsTable,
    BrainStagingTable,
    BrainDiagnosisTable,
    buildDonorBrainDiagnosis,
    DonorSummaryHeaderCell,
    DonorSummaryCell,
} from './BrowseBrainPathologyTable';
import {
    buildDonorHrefs,
    buildDonorDemographics,
    DonorIdLink,
    DonorDemographicsHeaderCells,
    DonorDemographicsCells,
} from './heatmap-donor-links';
import { useUserDownloadAccess } from '../../util/hooks';
import {
    NON_BRAIN_REPORT_ALIQUOT_SEARCH_HREF,
    buildAliquotValuesIndex,
    getDifferingAliquotEntries,
} from './heatmap-aliquot-values';

// Ascending order of Tissue.pathology_summary.target_tissue_percentage bands,
// mirrored from item_utils/pathology_report.py::TARGET_TISSUE_PERCENTAGE_ORDER.
const TARGET_TISSUE_PERCENTAGE_ORDER = ['0', '[0-10]', '[11-25]', '[26-49]', '[50-100]'];

// Ascending order of Tissue.pathology_summary.non_target_tissue_percentage
// bands, mirrored from
// item_utils/pathology_report.py::NON_TARGET_TISSUE_PERCENTAGE_ORDER -- no
// "0" band, unlike TARGET_TISSUE_PERCENTAGE_ORDER above (a non_target_tissues
// entry is only ever reported when actually present).
const NON_TARGET_TISSUE_PERCENTAGE_ORDER = ['[0-10]', '[11-25]', '[26-49]', '[50-100]'];

// The 5 region-specific brain internal codes (see util/data.js's tissue-code
// table) -- a donor's brain Tissue record sometimes carries the generic
// "Brain" ontology term instead of one of these, with its own metric values
// (e.g. ischemic_time) and none on the region-specific columns. See
// buildTissueMetricMatrix below for how that generic value gets used.
const BRAIN_REGION_INTERNAL_CODES = ['BRCE', 'BRFL', 'BRHL', 'BRHR', 'BRTL'];

// Column group order, by the same `category` values item_utils/tissue.py's
// get_category() computes on each Tissue. Colors come from the shared
// GERM_LAYER_COLORS palette (also used by viz/Matrix/DataMatrix.js) so this
// table's germ-layer grouping reads as the same palette as that matrix.
const GERM_LAYER_GROUP_ORDER = ['Ectoderm', 'Mesoderm', 'Endoderm', 'Germ Cells', 'Clinically Accessible'];
const GERM_LAYER_GROUP_STYLES = GERM_LAYER_GROUP_ORDER.reduce((acc, category, order) => {
    acc[category] = { order, label: category, ...GERM_LAYER_COLORS[category] };
    return acc;
}, {});
const OTHER_GROUP_STYLE = { order: 99, label: 'Other', backgroundColor: '#E7EDF3', textColor: '#343741' };

// tissueTypes is already sorted into contiguous germ-layer runs by
// buildTissueMetricMatrix, so a single pass collapsing consecutive same-group
// columns is enough to get each group's span.
function buildColumnGroups(tissueTypes, tissueTypeCategories) {
    const groups = [];
    tissueTypes.forEach((tissueType) => {
        const style = GERM_LAYER_GROUP_STYLES[tissueTypeCategories[tissueType]] || OTHER_GROUP_STYLE;
        const lastGroup = groups[groups.length - 1];
        if (lastGroup && lastGroup.style === style) {
            lastGroup.span += 1;
        } else {
            groups.push({ style, span: 1 });
        }
    });
    return groups;
}

// Snovault's canonical_redirect (snovault/renderers.py) 302s a request
// whenever its query string doesn't literally match the search response's
// own recomputed '@id' query string -- which Python's urlencode renders
// with '+' for spaces (application/x-www-form-urlencoded), not
// encodeURIComponent's '%20'. tissue_type values contain spaces (e.g.
// "3M - Adrenal Gland, R"), so without this the heatmap's own link would
// always trigger a visible redirect on click. Mirrors urlencode's default
// quote_via=quote_plus encoding for exactly that one character class.
export const formUrlEncode = (value) => encodeURIComponent(value).replace(/%20/g, '+');

// A tissue_type maps back to a single anatomical location, but a donor
// commonly has *two* Tissue records there -- one Fixed, one Frozen/Snap
// Frozen, both sharing that same tissue_type (see get_tissue_type's own
// ontology-term-based resolution, which doesn't distinguish preservation
// type). Real production data confirms these two records' own ischemic_time
// values genuinely differ, and not just by noise: for a given donor, the
// Frozen value is typically identical across every one of that donor's
// organs (a single donor-level timestamp -- e.g. time to the start of the
// frozen-collection batch -- duplicated onto each Frozen record), while
// the Fixed value varies per organ (a real, organ-specific measurement).
// Fixed is therefore the more informative one to surface when both exist;
// only falls back to whichever record actually has a value when one
// doesn't. Exported for unit testing.
export function pickPrimaryTissueRecord(candidates, getValue) {
    const withValue = candidates.filter((t) => {
        const value = getValue(t);
        return value !== null && typeof value !== 'undefined';
    });
    const pool = withValue.length > 0 ? withValue : candidates;
    return pool.find((t) => t.preservation_type === 'Fixed') || pool[0];
}

// "Fixed" vs everything else ("Snap Frozen", "Fresh", ...) is the same
// two-way distinction AliquotVisualization.js's own slice coloring uses.
function formatPreservationTypeLabel(preservationType) {
    return preservationType === 'Fixed' ? 'Fixed' : 'Frozen';
}

// Exported for unit testing. Pivots raw Tissue search results into a
// donor (external_id) x tissue_type matrix of values (as picked by
// `getValue`), plus a tissue_type -> Tissue Overview page href map (see the
// inline comment at its own build site below for that part's own rationale).
//
// `distributeGenericBrainValue` -- the generic "Brain" column is always
// hidden, but copying its value into the region-specific columns first (and
// merging same-value region columns in the row) is set `true` on all three
// tabs:
// - Ischemic Time/Autolysis Score are collection-event-level measurements
//   (assessed once per whole brain at procurement, not independently per
//   dissected region), so the generic value is an equally valid stand-in
//   and same-value regions merge for real.
// - Target Tissue % has nothing to distribute (BrainPathologyReport has no
//   target_tissues field at all -- see get_target_tissue_percentage's own
//   docstring -- so every brain region, generic column included, is
//   unconditionally null), but `true` still collapses what would otherwise
//   be 5 repeated "n/a" cells into one.
// Derives each real tissue_type's own tissue-overview href and germ-layer
// category from a set of raw Tissue search results -- extracted out of
// buildTissueMetricMatrix (below) so it can also be called directly on the
// RAW, pre-subtype-expansion tissueResults by the Autolysis Score/Target
// Tissue % tabs (see expandTissueResultsBySubtype/buildSubtypeColumnPlan) --
// buildTissueMetricMatrix's own internal computation of these maps, when fed
// an *expanded* result set, would only ever see composite subtype column
// keys, never the real tissue_type itself, for any split tissue type.
export function buildTissueTypeHrefsAndCategories(tissueResults = []) {
    const tissueTypeHrefs = {};
    const tissueTypeCategories = {};
    tissueResults.forEach((t) => {
        const tissueType = t?.tissue_type;
        if (!tissueType) return;
        if (!tissueTypeHrefs[tissueType]) {
            // The stable 4-letter internal code (e.g. "HART") reads as a real
            // identifier and makes a much shorter URL than the full raw
            // "<TPC code> - <name>" string -- falls back to the raw value
            // when no code is known (e.g. the generic "Brain" placeholder),
            // which tissue_overview.py still resolves via the legacy exact
            // match on `tissue_type`.
            const urlCode = getTissueInternalCodeFromFacetTerm(tissueType) || tissueType;
            tissueTypeHrefs[tissueType] = `/tissue-overview/?tissue_type=${formUrlEncode(urlCode)}`;
        }
        if (!tissueTypeCategories[tissueType] && t.category) tissueTypeCategories[tissueType] = t.category;
    });
    return { tissueTypeHrefs, tissueTypeCategories };
}

export const buildTissueMetricMatrix = (tissueResults = [], getValue, distributeGenericBrainValue = false) => {
    const tissueTypes = [];
    const donors = [];
    const cellsByDonorAndTissue = {};
    // Every candidate Tissue record's own {value, label, isPrimary} for a
    // (donor, tissue_type) key with more than one record -- absent
    // entirely for the (typical) single-record case, so a cell only pays
    // for the multi-value indicator/popover (see renderRowCells) when
    // there's actually something to disambiguate.
    const cellEntriesByDonorAndTissue = {};
    // A fixed [Fixed entry | null, Frozen entry | null] pair per (donor,
    // tissue_type) key with at least 1 real value -- unlike cellEntries
    // above (only as many entries as there are real, distinct-or-not
    // values, used for the popover/'inline' display), this always has
    // exactly 2 slots so a split cell (renderRowCells, splitByPreservationType)
    // can show "Fixed" and "Frozen" in the same fixed position every time,
    // one side reading "n/a" rather than the whole cell silently reverting
    // to a single value whenever only 1 preservation_type is actually
    // represented -- per explicit request that Fixed/Frozen's own
    // positions stay visually stable whether or not both sides have data.
    const cellSlotsByDonorAndTissue = {};
    const tissuesByKey = {};
    const { tissueTypeHrefs, tissueTypeCategories } = buildTissueTypeHrefsAndCategories(tissueResults);

    tissueResults.forEach((t) => {
        const donorId = t?.donor?.external_id;
        const tissueType = t?.tissue_type;
        if (!donorId || !tissueType) return;
        if (!donors.includes(donorId)) donors.push(donorId);
        if (!tissueTypes.includes(tissueType)) tissueTypes.push(tissueType);

        const key = `${donorId} ${tissueType}`;
        (tissuesByKey[key] || (tissuesByKey[key] = [])).push(t);
    });

    Object.entries(tissuesByKey).forEach(([key, candidates]) => {
        const primary = pickPrimaryTissueRecord(candidates, getValue);
        cellsByDonorAndTissue[key] = getValue(primary) ?? null;
        // A record with no value for this metric isn't a real alternative
        // to disambiguate (just an empty record), so it's dropped here
        // rather than surfaced as "Frozen: n/a" noise -- but the single-
        // record case still gets an entry (shown on hover as a detail
        // popover, just without the corner flag, which is reserved for the
        // genuinely-competing-values case; see renderRowCells).
        const entriesWithValue = candidates
            .map((t) => {
                return {
                    value: getValue(t) ?? null,
                    label: formatPreservationTypeLabel(t.preservation_type),
                    isPrimary: t === primary,
                    externalId: t.external_id || null,
                };
            })
            .filter((entry) => entry.value !== null);
        if (entriesWithValue.length > 0) {
            // Primary listed first -- the popover otherwise reads in
            // whatever order these records happened to come back from the
            // search, not necessarily matching the cell's own shown value.
            cellEntriesByDonorAndTissue[key] = entriesWithValue.sort(
                (a, b) => (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0)
            );
            cellSlotsByDonorAndTissue[key] = [
                entriesWithValue.find((entry) => entry.label === 'Fixed') || null,
                entriesWithValue.find((entry) => entry.label === 'Frozen') || null,
            ];
        }
    });

    // A generic "Brain" tissue_type carries no region of its own, so its own
    // column is always hidden here, on every tab. When distributeGenericBrainValue
    // is true (see the comment above where it's passed in), its value is
    // copied into whichever of the 5 region-specific columns
    // (BRCE/BRFL/BRHL/BRHR/BRTL) don't already have their own real value.
    const genericBrainTissueType = tissueTypes.find((t) => t.trim() === 'Brain');
    const brainRegionTissueTypes = tissueTypes.filter((t) =>
        BRAIN_REGION_INTERNAL_CODES.includes(getTissueInternalCodeFromFacetTerm(t))
    );
    if (genericBrainTissueType) {
        if (distributeGenericBrainValue) {
            donors.forEach((donorId) => {
                const genericKey = `${donorId} ${genericBrainTissueType}`;
                const genericValue = cellsByDonorAndTissue[genericKey];
                if (genericValue === null || typeof genericValue === 'undefined') return;
                brainRegionTissueTypes.forEach((regionTissueType) => {
                    const key = `${donorId} ${regionTissueType}`;
                    if (cellsByDonorAndTissue[key] === null || typeof cellsByDonorAndTissue[key] === 'undefined') {
                        cellsByDonorAndTissue[key] = genericValue;
                        if (cellEntriesByDonorAndTissue[genericKey]) {
                            cellEntriesByDonorAndTissue[key] = cellEntriesByDonorAndTissue[genericKey];
                        }
                        if (cellSlotsByDonorAndTissue[genericKey]) {
                            cellSlotsByDonorAndTissue[key] = cellSlotsByDonorAndTissue[genericKey];
                        }
                    }
                });
            });
        }
        tissueTypes.splice(tissueTypes.indexOf(genericBrainTissueType), 1);
        delete tissueTypeHrefs[genericBrainTissueType];
        delete tissueTypeCategories[genericBrainTissueType];
    }

    donors.sort();
    // Group by germ layer/category first (Ectoderm, Mesoderm, Endoderm, Germ
    // Cells, Clinically Accessible), alphabetical by display label within
    // each group -- matches DataMatrix.js's DEFAULT_ROW_GROUPS_EXTENDED order.
    tissueTypes.sort((a, b) => {
        const orderA = (GERM_LAYER_GROUP_STYLES[tissueTypeCategories[a]] || OTHER_GROUP_STYLE).order;
        const orderB = (GERM_LAYER_GROUP_STYLES[tissueTypeCategories[b]] || OTHER_GROUP_STYLE).order;
        if (orderA !== orderB) return orderA - orderB;
        return formatTissueTypeLabel(a).localeCompare(formatTissueTypeLabel(b));
    });

    const matrix = donors.map((donor) => {
        return {
            donor,
            cells: tissueTypes.map((tissueType) => cellsByDonorAndTissue[`${donor} ${tissueType}`] ?? null),
            cellEntries: tissueTypes.map(
                (tissueType) => cellEntriesByDonorAndTissue[`${donor} ${tissueType}`] || null
            ),
            // `|| [null, null]`, not `|| null` -- a cell with zero real
            // values on *either* side (no matching TissueSample at all, or
            // one that exists but has no value for this metric yet) still
            // needs the same fixed 2-slot shape a split cell
            // (splitByPreservationType, renderRowCells) expects, or it
            // silently collapses back to a single centered "n/a" instead of
            // keeping the Fixed/Frozen split every other cell in the column
            // shows -- exactly the "stays visually stable either way" gap
            // cellSlotsByDonorAndTissue's own comment above already
            // promises, just not previously covered for the *both* empty
            // case.
            cellSlots: tissueTypes.map(
                (tissueType) => cellSlotsByDonorAndTissue[`${donor} ${tissueType}`] || [null, null]
            ),
        };
    });

    // Whether the brain region columns merge into one value on *every* row,
    // not just some -- gates whether the header itself collapses into one
    // "Brain" dropdown cell (BrainRegionHeaderCell) or stays 5 separate,
    // individually-headed columns (see renderColumnHeaderRows). A single
    // shared table header can't follow a per-row decision the way body
    // cells do, so it has to pick one or the other for the whole column
    // run -- and defaults to NOT merging (leaving every region separately
    // identifiable) unless every row actually agrees, since a merged
    // header over even one row of genuinely differing values would hide
    // which value belongs to which region.
    const brainColumnIndexes = brainRegionTissueTypes
        .map((tissueType) => tissueTypes.indexOf(tissueType))
        .filter((index) => index !== -1);
    const brainColumnsFullyMergeable =
        brainColumnIndexes.length > 1 &&
        matrix.every((row) => {
            const firstValue = row.cells[brainColumnIndexes[0]] ?? null;
            return brainColumnIndexes.every((index) => (row.cells[index] ?? null) === firstValue);
        });

    return {
        tissueTypes,
        tissueTypeHrefs,
        tissueTypeCategories,
        matrix,
        // Columns eligible to have consecutive equal-valued cells in the
        // same row merged into one spanning cell (MetricHeatmapTable) --
        // just the brain regions the generic "Brain" value above may have
        // been copied into, so this stays a targeted de-duplication of that
        // specific distributed-value case rather than a general "collapse
        // any two adjacent columns that happen to match" behavior (which
        // would misleadingly merge unrelated tissues that coincidentally
        // share a value, e.g. two different organs both reading "n/a").
        // Empty when nothing was actually distributed (distributeGenericBrainValue
        // false, or there was no generic "Brain" column to begin with).
        mergeableTissueTypes: distributeGenericBrainValue
            ? new Set(brainRegionTissueTypes)
            : EMPTY_MERGEABLE_TISSUE_TYPES,
        brainColumnsFullyMergeable,
    };
};

const getIschemicTimeValue = (t) => t?.ischemic_time ?? null;
const getAutolysisScoreValue = (t) => t?.pathology_summary?.autolysis_score ?? null;
const getNonTargetTissuePercentageValue = (t) => t?.pathology_summary?.non_target_tissue_percentage ?? null;

// A Tissue record for one of the 5 brain regions, or the generic "Brain"
// tissue_type (whose value buildTissueMetricMatrix distributes into those
// regions). Per explicit request, brain is split out of the tissue-wide
// tabs (Target/Non Target Tissue %, Autolysis Score, Ischemic Time) into
// its own Autolysis Score/Ischemic Time tabs.
const isBrainTissueResult = (t) => {
    const tissueType = t?.tissue_type;
    if (!tissueType) return false;
    return tissueType.trim() === 'Brain' ||
        BRAIN_REGION_INTERNAL_CODES.includes(getTissueInternalCodeFromFacetTerm(tissueType));
};

// --- Per-subtype sub-columns (Autolysis Score/Target Tissue % tabs only) ---
//
// A NonBrainPathologyReport's own `target_tissues` array can carry several
// distinct subtypes for one tissue_type (e.g. a Heart report separately
// recording Endocardium/Myocardium/Epicardium) -- see
// Tissue.pathology_summary.target_tissues (types/tissue.py). Rather than
// teaching buildTissueMetricMatrix a 2nd key dimension (which would touch
// its Fixed/Frozen handling, brain-region distribution, and sorting -- all
// shared with the untouched Ischemic Time tab), the raw tissueResults are
// pre-expanded into one synthetic record per subtype, each keyed by a
// composite tissue_type string, and fed into the otherwise-unmodified
// buildTissueMetricMatrix. buildTissueMetricMatrix never parses its own
// tissue_type strings internally -- only a handful of outside call sites do
// (enumerated where relevant below) -- so it stays 100% generic either way.

// Internal-only separator between a real tissue_type and a synthetic
// subtype label -- NUL, not a printable character, since real tissue_type
// strings already contain spaces/hyphens/commas (e.g. "3AM - Brain,
// Cerebellum") that would make splitting on any printable separator
// ambiguous. NUL can never appear in a real tissue_type or
// target_tissue_subtype enum value, so splitting on its first (and only)
// occurrence is always unambiguous.
const SUBTYPE_KEY_SEPARATOR = '\u0000';

export function makeSubtypeColumnKey(tissueType, subtypeLabel) {
    return `${tissueType}${SUBTYPE_KEY_SEPARATOR}${subtypeLabel}`;
}

// Returns { tissueType, subtypeLabel } -- subtypeLabel is null for a key
// that was never composite-keyed in the first place (e.g. Ischemic Time's
// plain tissue_type strings, or any tissue with no target_tissues data).
export function splitSubtypeColumnKey(key) {
    const sepIndex = key.indexOf(SUBTYPE_KEY_SEPARATOR);
    if (sepIndex === -1) return { tissueType: key, subtypeLabel: null };
    return { tissueType: key.slice(0, sepIndex), subtypeLabel: key.slice(sepIndex + 1) };
}

// Pre-expansion step, run BEFORE buildTissueMetricMatrix, for the Autolysis
// Score/Target Tissue % tabs only. For each Tissue record with
// pathology_summary.target_tissues entries, emits one synthetic "virtual"
// tissue record per subtype -- its own composite tissue_type key
// (makeSubtypeColumnKey) and pathology_summary.autolysis_score/
// target_tissue_percentage overridden to that one subtype's own value -- so
// buildTissueMetricMatrix pivots one column per real subtype instead of one
// column per tissue_type. A Tissue with no target_tissues data at all
// (BrainPathologyReport-backed, or simply no PathologyReport) passes through
// unchanged, staying a single plain (non-composite-keyed) column -- UNLESS
// some other donor's Tissue record of that same real tissue_type *does* have
// subtype data (tissueTypesWithSubtypeData below), in which case this
// donor's plain record is dropped entirely rather than kept as its own
// unlabeled sibling column: unlike Ischemic Time's Fixed/Frozen (a fixed,
// always-both-slots convention), "no pathology report yet" isn't its own
// subtype, so there's nothing meaningful for it to be a column of -- that
// donor's row still correctly reads "n/a" in each of the tissue's real
// subtype columns, since buildTissueMetricMatrix defaults an (donor,
// column) pair with no entry at all to null.
//
// A tissue_type with exactly 1 real subtype still gets composite-keyed here
// -- it isn't given special "leave it plain" treatment in this function.
// Making it look identical to an unsplit column (per requirement) is instead
// handled entirely at the header layer (buildSubColumnGroups' `isSplit`,
// true only for span > 1), which keeps this expansion a single, uniform
// transform rather than a "sometimes composite, sometimes not" branch.
export function expandTissueResultsBySubtype(tissueResults = []) {
    const tissueTypesWithSubtypeData = new Set();
    tissueResults.forEach((t) => {
        if (t?.pathology_summary?.target_tissues?.length) {
            tissueTypesWithSubtypeData.add(t.tissue_type);
        }
    });

    const expanded = [];
    tissueResults.forEach((t) => {
        const subtypes = t?.pathology_summary?.target_tissues;
        if (!subtypes || subtypes.length === 0) {
            if (!tissueTypesWithSubtypeData.has(t?.tissue_type)) expanded.push(t);
            return;
        }
        subtypes.forEach((entry) => {
            if (!entry?.subtype) return;
            expanded.push({
                ...t,
                tissue_type: makeSubtypeColumnKey(t.tissue_type, entry.subtype),
                pathology_summary: {
                    ...t.pathology_summary,
                    autolysis_score: entry.autolysis_score ?? null,
                    target_tissue_percentage: entry.percentage ?? null,
                },
            });
        });
    });
    return expanded;
}

// Built once from buildTissueMetricMatrix's own `tissueTypes` output (for an
// expanded, subtype-aware tab) plus the REAL tissue_type hrefs/categories
// (from buildTissueTypeHrefsAndCategories, called on the RAW, pre-expansion
// tissueResults -- buildTissueMetricMatrix's own internal maps, built from
// the expanded results, would otherwise only ever have composite-keyed
// entries, never the real tissue_type itself, for any split tissue type).
// Returns:
//  - columnInfo: { [columnKey]: { parentTissueType, subtypeLabel|null } },
//    used by header/popover/sort-label code to resolve a (possibly
//    composite) column key back to a real tissue_type + optional subtype
//    label for display, instead of parsing/showing the raw composite string.
//  - fixedTissueTypeHrefs/fixedTissueTypeCategories: every column key's own
//    href/category, always copied from its REAL PARENT's entry (never
//    re-derived from the composite key itself, which getTissueInternalCodeFromFacetTerm
//    can't resolve).
// Same pre-expansion technique as expandTissueResultsBySubtype above, for
// the Non Target Tissue % tab only, reading pathology_summary.non_target_tissues
// instead of target_tissues. Kept as its own separate function rather than
// a parameter on expandTissueResultsBySubtype -- that one overrides 2
// fields (autolysis_score AND target_tissue_percentage) in lockstep per
// virtual record, since Autolysis Score/Target Tissue % share 1 expanded
// dataset pivoted off the same target_tissues array; Non Target Tissue %
// has no sibling tab sharing non_target_tissues, and a non_target_tissues
// entry has no autolysis_score field at all to override in the first place
// (see item_utils/pathology_report.py's get_non_target_tissue_subtypes).
export function expandTissueResultsByNonTargetSubtype(tissueResults = []) {
    const tissueTypesWithSubtypeData = new Set();
    tissueResults.forEach((t) => {
        if (t?.pathology_summary?.non_target_tissues?.length) {
            tissueTypesWithSubtypeData.add(t.tissue_type);
        }
    });

    const expanded = [];
    tissueResults.forEach((t) => {
        const subtypes = t?.pathology_summary?.non_target_tissues;
        if (!subtypes || subtypes.length === 0) {
            if (!tissueTypesWithSubtypeData.has(t?.tissue_type)) expanded.push(t);
            return;
        }
        subtypes.forEach((entry) => {
            if (!entry?.subtype) return;
            expanded.push({
                ...t,
                tissue_type: makeSubtypeColumnKey(t.tissue_type, entry.subtype),
                pathology_summary: {
                    ...t.pathology_summary,
                    non_target_tissue_percentage: entry.percentage ?? null,
                },
            });
        });
    });
    return expanded;
}

// Target Tissue %'s own "Show Non-Target Tissue %" toggle (MetricHeatmapTable's
// Target Tissue % tab only) -- a 3rd pre-expansion alongside
// expandTissueResultsBySubtype/expandTissueResultsByNonTargetSubtype above,
// pivoted off BOTH target_tissues and (when `includeNonTarget`) non_target_tissues
// at once, so a tissue type's non-target subtype columns (e.g. "Fibroadipose")
// render as siblings right next to its target subtype columns (e.g.
// "Epicardium") under the same parent header, rather than only ever being
// reachable from the separate Non Target Tissue % tab. Every virtual record
// this produces carries exactly 1 of target_tissue_percentage/
// non_target_tissue_percentage (the other explicitly nulled out, not just
// left unset), so a single shared value getter
// (getCombinedTargetOrNonTargetValue) can read whichever one applies without
// needing to know which kind of column it's looking at.
//
// Returns `{ expanded, nonTargetColumnKeys }` -- nonTargetColumnKeys (a Set
// of composite column keys) is what lets the combined tab's own
// getScoreClass/getSortValue tell a non-target column apart from a target
// one at render/sort time, since both kinds of column share the exact same
// composite-key shape (makeSubtypeColumnKey) and sit in the same flat
// `tissueTypes` list.
export function expandTissueResultsForTargetWithNonTarget(tissueResults = [], includeNonTarget = false) {
    const targetTissueTypesWithSubtypeData = new Set();
    tissueResults.forEach((t) => {
        if (t?.pathology_summary?.target_tissues?.length) {
            targetTissueTypesWithSubtypeData.add(t.tissue_type);
        }
    });

    const nonTargetColumnKeys = new Set();
    const expanded = [];

    tissueResults.forEach((t) => {
        const targetSubtypes = t?.pathology_summary?.target_tissues;
        if (!targetSubtypes || targetSubtypes.length === 0) {
            if (!targetTissueTypesWithSubtypeData.has(t?.tissue_type)) {
                expanded.push({
                    ...t,
                    pathology_summary: {
                        ...t.pathology_summary,
                        non_target_tissue_percentage: null,
                    },
                });
            }
        } else {
            targetSubtypes.forEach((entry) => {
                if (!entry?.subtype) return;
                expanded.push({
                    ...t,
                    tissue_type: makeSubtypeColumnKey(t.tissue_type, entry.subtype),
                    pathology_summary: {
                        ...t.pathology_summary,
                        target_tissue_percentage: entry.percentage ?? null,
                        non_target_tissue_percentage: null,
                    },
                });
            });
        }

        if (!includeNonTarget) return;
        const nonTargetSubtypes = t?.pathology_summary?.non_target_tissues;
        (nonTargetSubtypes || []).forEach((entry) => {
            if (!entry?.subtype) return;
            const key = makeSubtypeColumnKey(t.tissue_type, entry.subtype);
            nonTargetColumnKeys.add(key);
            expanded.push({
                ...t,
                tissue_type: key,
                pathology_summary: {
                    ...t.pathology_summary,
                    target_tissue_percentage: null,
                    non_target_tissue_percentage: entry.percentage ?? null,
                },
            });
        });
    });

    return { expanded, nonTargetColumnKeys };
}

// Single shared value getter for expandTissueResultsForTargetWithNonTarget's
// output -- exactly 1 of the 2 fields is ever non-null on a given virtual
// record (see that function's own comment), so reading target first and
// falling back to non-target is safe regardless of which kind of column a
// cell belongs to.
const getCombinedTargetOrNonTargetValue = (t) =>
    t?.pathology_summary?.target_tissue_percentage ?? t?.pathology_summary?.non_target_tissue_percentage ?? null;

// Target Tissue %'s combined view (see expandTissueResultsForTargetWithNonTarget
// above) inherits buildTissueMetricMatrix's own plain alphabetical column
// order, which interleaves target and non-target subtypes of the same
// tissue type together (e.g. "Cortex, Fibroadipose, Medulla") rather than
// keeping them visually separated -- per explicit request, every non-target
// subtype column should sit AFTER all of that tissue type's own target
// subtype columns instead. Re-sorts within each already-contiguous same-
// parent run (buildTissueMetricMatrix's own sort already groups same-parent
// columns together, this only reorders *within* one such run, never across
// runs) via a stable partition -- target columns first (their own relative
// order unchanged), non-target columns after (same). `matrix`'s own rows
// need the identical column permutation applied to their `cells`/
// `cellEntries`/`cellSlots` arrays (all positionally matched to
// `tissueTypes`), or a row's values would silently point at the wrong
// column after this reorders `tissueTypes` itself.
function reorderNonTargetColumnsLast(matrixResult, nonTargetColumnKeys) {
    if (!nonTargetColumnKeys || nonTargetColumnKeys.size === 0) return matrixResult;
    const { tissueTypes, matrix } = matrixResult;

    const newOrder = [];
    let i = 0;
    while (i < tissueTypes.length) {
        const parent = splitSubtypeColumnKey(tissueTypes[i]).tissueType;
        let j = i;
        while (j < tissueTypes.length && splitSubtypeColumnKey(tissueTypes[j]).tissueType === parent) {
            j += 1;
        }
        const group = tissueTypes.slice(i, j);
        const targetCols = group.filter((key) => !nonTargetColumnKeys.has(key));
        const nonTargetCols = group.filter((key) => nonTargetColumnKeys.has(key));
        newOrder.push(...targetCols, ...nonTargetCols);
        i = j;
    }

    const sourceIndexByNewPosition = newOrder.map((key) => tissueTypes.indexOf(key));
    return {
        // Spreads every other field through unchanged (tissueTypeHrefs/
        // tissueTypeCategories are plain key->value maps, order-independent;
        // mergeableTissueTypes/brainColumnsFullyMergeable are derived from
        // the ORIGINAL column order but describe the brain-region columns
        // specifically, which this reorder never touches -- a run with no
        // non-target siblings in it passes straight through with its
        // relative order unchanged, brain regions included) -- only
        // tissueTypes/matrix actually need overriding here.
        ...matrixResult,
        tissueTypes: newOrder,
        matrix: matrix.map((row) => {
            return {
                ...row,
                cells: sourceIndexByNewPosition.map((idx) => row.cells[idx]),
                cellEntries: row.cellEntries
                    ? sourceIndexByNewPosition.map((idx) => row.cellEntries[idx])
                    : row.cellEntries,
                cellSlots: row.cellSlots
                    ? sourceIndexByNewPosition.map((idx) => row.cellSlots[idx])
                    : row.cellSlots,
            };
        }),
    };
}

// True for a subtypeLabel that carries no real information: a self-titled
// placeholder (the subtype name === the plain tissue name itself, e.g.
// Liver's own single target_tissues entry, "subtype": "Liver" -- see
// expandTissueResultsBySubtype's own comment on why that happens). Its
// header shows the tissue's own name (see getSubtypeHeaderLabel) rather than
// repeating it as if it were a distinct subtype.
function isPlaceholderSubtypeLabel(subtypeLabel, parentTissueType) {
    if (!subtypeLabel) return true;
    return subtypeLabel === formatTissueTypeLabel(parentTissueType);
}

// What a 3rd-row header cell reads: the real subtype's own name, or -- for a
// tissue with no real subtypes of its own (e.g. Lung, Liver) -- the tissue's
// own name, never a bare "n/a".
function getSubtypeHeaderLabel(subtypeLabel, parentTissueType) {
    return isPlaceholderSubtypeLabel(subtypeLabel, parentTissueType)
        ? formatTissueTypeLabel(parentTissueType)
        : subtypeLabel;
}

export function buildSubtypeColumnPlan(tissueTypes, realTissueTypeHrefs, realTissueTypeCategories) {
    const columnInfo = {};
    const fixedTissueTypeHrefs = {};
    const fixedTissueTypeCategories = {};
    tissueTypes.forEach((key) => {
        const { tissueType: parentTissueType, subtypeLabel } = splitSubtypeColumnKey(key);
        columnInfo[key] = { parentTissueType, subtypeLabel };
        fixedTissueTypeHrefs[key] = realTissueTypeHrefs[parentTissueType] ?? null;
        fixedTissueTypeCategories[key] = realTissueTypeCategories[parentTissueType] ?? null;
    });
    return { columnInfo, fixedTissueTypeHrefs, fixedTissueTypeCategories };
}

// Mid-tier grouping: collapses the (possibly composite) tissueTypes array
// into contiguous runs sharing the same real parent tissue_type, mirroring
// buildColumnGroups' own span-collapsing technique one tier down. Relies on
// same-parent columns being contiguous -- true because
// buildTissueMetricMatrix's own sort (by formatTissueTypeLabel, which strips
// only the leading "<code> - " prefix) leaves every child of one parent
// sharing an identical "<name><SUBTYPE_KEY_SEPARATOR>" prefix, so they
// always sort adjacent to each other (in alphabetical-by-subtype order --
// the only canonical order available; no per-tissue anatomical subtype
// ordering exists anywhere in the schema/codebase).
//
// `isSplit` (span > 1), not "was this key composite", is what actually
// decides whether a parent needs its own 3rd header row -- a tissue with
// exactly 1 real subtype is still composite-keyed (see
// expandTissueResultsBySubtype) but reads as `isSplit: false` here, which is
// what makes it render identically to an always-plain column.
export function buildSubColumnGroups(tissueTypes, columnInfo) {
    const groups = [];
    tissueTypes.forEach((key) => {
        const { parentTissueType, subtypeLabel } = columnInfo[key];
        const lastGroup = groups[groups.length - 1];
        if (lastGroup && lastGroup.parentTissueType === parentTissueType) {
            lastGroup.span += 1;
            lastGroup.children.push({ key, subtypeLabel });
        } else {
            groups.push({ parentTissueType, span: 1, children: [{ key, subtypeLabel }] });
        }
    });
    groups.forEach((g) => {
        g.isSplit = g.span > 1;
    });
    return groups;
}


function formatIschemicTime(value) {
    if (value === null || typeof value === 'undefined') return 'n/a';
    return `${value}`;
}

// Equal-width banding splits whatever Ischemic Time values are actually in
// this table into `bandCount` equal-width value ranges (not equal-*count*
// groups -- an earlier quantile-based version of this did that, but was
// switched away from after real use turned up the obvious complaint: two
// bands' colors can look identical in "how much darker" terms while one
// covers a 1-unit range and the other a 6-unit range, reading as an
// arbitrary/unfair cutoff rather than a real difference). This still keeps
// the color spread relative to this table's own actual values rather than a
// fixed, clinical-sounding threshold (real values cluster tightly, so a
// fixed scale leaves the heatmap showing little variation) -- it's just the
// *width* of each band, not the count of values in it, that's now equal.
//
// The width itself is computed off the `clipFraction`..`1 - clipFraction`
// quantiles, not the true min/max -- confirmed against real production data
// that a plain equal-width split has its own opposite failure mode: one
// genuine outlier (an apparent data-entry anomaly far below the rest) plus
// one small but genuinely-higher cluster (this table's own brain-region
// values) between them stretch the *whole* scale wide enough that the
// entire ordinary middle of the data -- the large majority of real
// cells -- collapses into a single band, reading as flatter/less
// informative than the original quantile version it replaced. Clipping the
// ends means the bulk of ordinary values still spread across the *whole*
// palette; the outer 2 bands become "below/above the Nth percentile"
// catch-alls instead of a single band each getting stretched by one
// far-out value. 5 bands (not 4) -- with only 4, the two darkest of them
// together always cover half the (clipped) value range by construction,
// reading as a heavier/darker table than the underlying spread actually
// warrants; a 5th band spreads that same total darkness across more,
// individually lighter steps.
//
// Exported for unit testing. Returns `classify` (the per-value -> CSS-class
// function every getScoreClass caller expects) alongside `thresholds` (the
// band boundary values themselves, ascending, `bandCount - 1` of them, each
// a clipped-quantile-derived value, not one of the raw data points) and the
// table's own true (unclipped) `min`/`max` -- not `thresholds`' own first/
// last entries -- so a caller rendering a legend states each outer band's
// real extent (down to/up to what's actually in the table), not just where
// its own clipped boundary happens to fall. Unlike Autolysis Score/Target
// Tissue %'s own fixed, self-explanatory bands, these are computed fresh
// from whatever's in the table and would otherwise be opaque.
export function buildRangeScoreClassifier(values, bandCount = 5, clipFraction = 0.05) {
    const sorted = values
        .filter((value) => typeof value === 'number' && Number.isFinite(value))
        .slice()
        .sort((a, b) => a - b);
    if (sorted.length === 0) {
        return { classify: () => 'na', thresholds: [] };
    }
    // Linear-interpolated quantile (same convention as numpy's default) --
    // exact index most of the time here since Ischemic Time datasets are
    // small, but avoids picking an arbitrary neighbor on datasets where it
    // doesn't land on a whole index.
    const quantile = (p) => {
        const index = (sorted.length - 1) * p;
        const lower = Math.floor(index);
        const upper = Math.ceil(index);
        if (lower === upper) return sorted[lower];
        return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
    };
    const clippedMin = quantile(clipFraction);
    const clippedMax = quantile(1 - clipFraction);
    const span = clippedMax - clippedMin;
    const thresholds = Array.from(
        { length: bandCount - 1 },
        (unused, i) => clippedMin + (span * (i + 1)) / bandCount
    );
    const classify = (value) => {
        if (value === null || typeof value === 'undefined') return 'na';
        // A value at or below clippedMin (or above every threshold, at or
        // beyond clippedMax) still lands correctly in the first/last band
        // here -- no separate clamping needed, since every threshold from
        // clippedMin up is already >= it, so the very first comparison
        // already succeeds.
        const bandIndex = thresholds.findIndex((threshold) => value <= threshold);
        return `score-${bandIndex === -1 ? bandCount - 1 : bandIndex}`;
    };
    return { classify, thresholds, min: sorted[0], max: sorted[sorted.length - 1] };
}

// Number formatting for legend range labels -- values here are already
// numbers (unlike the table's own formatValue, which also has to handle
// n/a), just trimmed to 1 decimal so a float-math threshold like
// 19.600000000000001 doesn't leak into the UI.
function formatScoreLegendValue(value) {
    return Number(value.toFixed(1)).toString();
}

// One legend entry per band -- {className, label} -- built from
// buildRangeScoreClassifier's own thresholds/min/max, empty when there
// were no real values to band in the first place (thresholds.length === 0
// covers both the "no data at all" and "bandCount <= 1" cases). Bounds
// each band by the table's own real min/max at the open ends instead of
// leaving them as "<= X"/"> Y", since a reader has no other way to tell
// whether that end is a hard cutoff or just wherever this table's data
// happened to stop.
function buildScoreLegend(scoring) {
    const { thresholds, min, max } = scoring;
    if (!thresholds || thresholds.length === 0) return [];
    const bounds = [min, ...thresholds, max];
    return bounds.slice(0, -1).map((lower, i) => {
        const upper = bounds[i + 1];
        return {
            className: `score-${i}`,
            label:
                lower === upper
                    ? formatScoreLegendValue(lower)
                    : `${formatScoreLegendValue(lower)}–${formatScoreLegendValue(upper)}`,
        };
    });
}

// A color swatch + its own value range per band, for a metric (like
// Ischemic Time) whose band boundaries are computed from the table's own
// data rather than a fixed, already-explained scale -- see
// buildScoreLegend. Renders nothing for a fixed-scale metric that doesn't
// pass one in.
export function ScoreLegend({ entries }) {
    if (!entries || entries.length === 0) return null;
    return (
        <div className="tissue-heatmap-score-legend">
            {entries.map((entry) => (
                <span className="tissue-heatmap-score-legend-item" key={entry.className}>
                    <span className={`tissue-heatmap-score-legend-swatch ${entry.className}`} />
                    {entry.label}
                </span>
            ))}
        </div>
    );
}

// A compact swatch-per-band scale for a metric whose bands are a small,
// fixed, already-self-explanatory set (Autolysis Score's 0=None..3=Severe;
// Target Tissue %'s own named percentage ranges) rather than data-driven
// quantiles computed fresh from this table's own values (see ScoreLegend
// above for that case). `leftCaption`/`rightCaption` label the scale's own
// two ends (e.g. "Minimal"/"Severe") for a metric whose bare band labels
// (plain numbers) wouldn't otherwise say which end means what; Target Tissue
// %'s own labels are already full percentage ranges, so it passes neither.
//
// Each swatch also doubles as a filter toggle -- clicking one dims every
// cell (and split-cell half) elsewhere in the table whose own band doesn't
// match (see heatmapCellClassName/renderRowCells' `activeScoreClass`),
// clicking the same swatch again (or `null`-ing activeClassName) clears it.
// `onEntryClick`/`activeClassName` are optional so this still renders as a
// plain, inert key when neither is passed.
export function FixedScoreLegend({ entries, leftCaption = null, rightCaption = null, activeClassName = null, onEntryClick = null }) {
    if (!entries || entries.length === 0) return null;
    return (
        <div className="tissue-heatmap-fixed-legend">
            {leftCaption ? (
                <span className="tissue-heatmap-fixed-legend-caption">{leftCaption}</span>
            ) : null}
            <div className="tissue-heatmap-fixed-legend-scale">
                {entries.map((entry) => (
                    <button
                        type="button"
                        key={entry.className}
                        className={
                            `tissue-heatmap-fixed-legend-swatch ${entry.className}` +
                            (activeClassName === entry.className ? ' is-active' : '')
                        }
                        aria-pressed={activeClassName === entry.className}
                        disabled={!onEntryClick}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={onEntryClick ? () => onEntryClick(entry.className) : undefined}>
                        {entry.label}
                    </button>
                ))}
            </div>
            {rightCaption ? (
                <span className="tissue-heatmap-fixed-legend-caption">{rightCaption}</span>
            ) : null}
        </div>
    );
}

// Target Tissue %'s own "Show Non-Target Tissue %" switch -- a plain
// checkbox styled as a pill toggle rather than the shared vendor `Toggle`
// component (@hms-dbmi-bgm/shared-portal-components), whose own onoffswitch
// convention colors the TRACK when on and always keeps a plain white thumb;
// this one needs the opposite (an orange THUMB, per explicit request, on a
// plain light track) with no existing override to build on.
/**
 * What a table shows, in a bar under its title -- per design feedback, in
 * place of the info-icon tooltip on the title itself. Same look as the
 * Donor pages' "Donor Privacy" callout.
 */
export function MetricDescriptionNote({ children }) {
    if (!children) return null;
    return (
        <div className="tissue-heatmap-metric-note">
            <i className="icon icon-fw icon-info-circle fas" aria-hidden="true" />
            <div className="tissue-heatmap-metric-note-text">{children}</div>
        </div>
    );
}

function NonTargetTissueToggle({ checked, onChange }) {
    return (
        <label className="tissue-heatmap-nt-toggle">
            <input
                type="checkbox"
                checked={checked}
                // eslint-disable-next-line react/jsx-no-bind
                onChange={(event) => onChange(event.target.checked)}
            />
            <span className="tissue-heatmap-nt-toggle-track" aria-hidden="true" />
            <span className="tissue-heatmap-nt-toggle-label">
                {checked ? 'Hide Non-Target Tissue %' : 'Show Non-Target Tissue %'}
            </span>
        </label>
    );
}

// Ischemic Time's own cells split into a Fixed half and a Frozen half (see
// splitByPreservationType/cellSlots in renderRowCells) instead of a single
// value -- unlike FixedScoreLegend below, there's no severity scale to
// explain here (each half is still colored by its own value's band, same
// score-0..4 palette as everywhere else), just which half of a split cell
// is which specimen type, so a reader knows before ever hovering one.
//
// Each half also doubles as a filter toggle -- clicking "Fixed" dims every
// Frozen half table-wide (and vice versa), via the same `activeSplitHalf`/
// `onHalfClick` wiring FixedScoreLegend's `activeClassName`/`onEntryClick`
// use for score bands (see renderRowCells). Optional, so this still renders
// as a plain, inert key when neither is passed.
function SplitCellLegend({ activeHalf = null, onHalfClick = null }) {
    return (
        <div className="tissue-heatmap-split-legend">
            <table className="tissue-heatmap-split-legend-table">
                <thead>
                    <tr>
                        <th>Left</th>
                        <th>Right</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td>
                            <button
                                type="button"
                                className={
                                    'tissue-heatmap-split-legend-half tissue-heatmap-split-legend-half-a' +
                                    (activeHalf === 'a' ? ' is-active' : '')
                                }
                                aria-pressed={activeHalf === 'a'}
                                disabled={!onHalfClick}
                                // eslint-disable-next-line react/jsx-no-bind
                                onClick={onHalfClick ? () => onHalfClick('a') : undefined}>
                                Fixed
                            </button>
                        </td>
                        <td>
                            <button
                                type="button"
                                className={
                                    'tissue-heatmap-split-legend-half tissue-heatmap-split-legend-half-b' +
                                    (activeHalf === 'b' ? ' is-active' : '')
                                }
                                aria-pressed={activeHalf === 'b'}
                                disabled={!onHalfClick}
                                // eslint-disable-next-line react/jsx-no-bind
                                onClick={onHalfClick ? () => onHalfClick('b') : undefined}>
                                Frozen
                            </button>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>
    );
}

// Same score-0..3 swatch colors getAutolysisScoreClass applies to the cells
// themselves.
const AUTOLYSIS_SCORE_LEGEND_ENTRIES = [0, 1, 2, 3].map((value) => {
    return { className: `score-${value}`, label: String(value) };
});

// Target Tissue %'s own fixed bands (TARGET_TISSUE_PERCENTAGE_ORDER), in
// ascending order like Non Target Tissue %'s legend (per design feedback),
// colored by getTargetTissuePercentageScoreClass's inverted band index --
// higher target-tissue presence is the lighter, "better" end of the scale,
// same direction Autolysis Score's 0=None does. Labels match formatTargetTissuePercentage's own formatting
// exactly, so the legend's swatches read as the same vocabulary as the
// cells they're explaining.
const TARGET_TISSUE_PERCENTAGE_LEGEND_ENTRIES = TARGET_TISSUE_PERCENTAGE_ORDER.map(
    (label, index) => {
        return {
            className: `score-${TARGET_TISSUE_PERCENTAGE_ORDER.length - 1 - index}`,
            label: label === '0' ? '0%' : label.replace(/^\[|\]$/g, ''),
        };
    }
);

// Non Target Tissue % gets its own orange scale (`nt-score-0..3`, see
// _search.scss) instead of the shared blue score-0..4 palette the other 3
// tabs use -- unlike Target Tissue %'s "higher presence is better" framing,
// a higher non-target-tissue percentage is a worse outcome for the sample,
// so this runs light->dark in direct band order (no index inversion). Its
// own default colors, its own --heatmap-ntscore-N-bg/text custom properties,
// and its own admin picker ("Non-Target color", separate from "Conditional
// color") -- see ntScorePalette/ntPaletteBaseHex below. Kept fully
// independent from score-0..4, not just on separate custom properties,
// since Target Tissue %'s own "Show Non-Target Tissue %" toggle displays
// both scales side by side, and sharing one pick made them visually
// indistinguishable there.
const NON_TARGET_TISSUE_PERCENTAGE_LEGEND_ENTRIES = NON_TARGET_TISSUE_PERCENTAGE_ORDER.map(
    (label, index) => {
        return {
            className: `nt-score-${index}`,
            label: label.replace(/^\[|\]$/g, ''),
        };
    }
);

function formatAutolysisScore(value) {
    if (value === null || typeof value === 'undefined') return 'n/a';
    return String(value);
}

function getAutolysisScoreClass(value) {
    if (value === null || typeof value === 'undefined') return 'na';
    return `score-${Math.min(value, 3)}`;
}

// Display only -- TARGET_TISSUE_PERCENTAGE_ORDER/getTargetTissuePercentageScoreClass
// etc. still key off the real "[26-49]"-style band strings (they have to
// match the backend's own literal values exactly), just not what's actually
// shown on screen -- per explicit request, the brackets themselves add
// nothing a reader needs.
function formatTargetTissuePercentage(value) {
    if (value === null || typeof value === 'undefined') return 'n/a';
    return value === '0' ? '0%' : value.replace(/^\[|\]$/g, '');
}

// `tissue_type` is stored/sorted as "<protocol code> - <name>" (e.g.
// "3AK - Brain, Frontal Lobe") so the code stays part of the value used for
// column identity/lookup, but showing that code in the header is meaningless
// to someone browsing by tissue -- strip it for display only. Also doubles
// as the sort key (below), so this always stays the full descriptive name,
// not the short header label (formatTissueTypeHeaderLabel) -- switching
// *this* one to the 4-letter code would silently reorder columns
// alphabetically by code instead of by the name a person actually reads.
function formatTissueTypeLabel(tissueType) {
    if (!tissueType) return tissueType;
    return tissueType.replace(/^\S+\s-\s*/, '');
}

// The header label itself: prefers the stable 4-letter internal code (e.g.
// "BRFL", via the same tissue-code table the icon/depth lookups elsewhere
// already use) so columns stay compact, falling back to the full name
// (formatTissueTypeLabel) for any tissue_type that table doesn't cover. See
// formatTissueTypeTitle below for this same code's own `title` tooltip use.
function formatTissueTypeHeaderLabel(tissueType) {
    if (!tissueType) return tissueType;
    return getTissueInternalCodeFromFacetTerm(tissueType) || formatTissueTypeLabel(tissueType);
}

// A column header's own `title` tooltip text, e.g. "SKNE - Skin, Abdomen" --
// built from the same stable 4-letter internal code the visible header
// label itself uses (formatTissueTypeHeaderLabel above), not tissueType's
// own raw "<TPC submission code> - <name>" string (e.g. "3AF - Skin,
// Abdomen") directly -- showing that raw TPC code in the tooltip read as a
// confusing mismatch against the different, 4-letter code the header text
// next to it actually displays. Must always be called with a real
// (non-composite) tissueType/parentTissueType -- a raw composite subtype-
// column key (see makeSubtypeColumnKey) has no meaning here, and passing
// one directly would silently truncate the tooltip at its own embedded
// SUBTYPE_KEY_SEPARATOR (a null character, which most browsers treat as a
// string terminator when rendering `title`).
function formatTissueTypeTitle(tissueType) {
    if (!tissueType) return tissueType;
    return `${formatTissueTypeHeaderLabel(tissueType)} - ${formatTissueTypeLabel(tissueType)}`;
}

function getTargetTissuePercentageScoreClass(value) {
    if (value === null || typeof value === 'undefined') return 'na';
    const index = TARGET_TISSUE_PERCENTAGE_ORDER.indexOf(value);
    if (index === -1) return 'na';
    // Higher target-tissue presence is "better", so invert the band index
    // (highest band -> score-0) to match the Ischemic Time convention.
    return `score-${TARGET_TISSUE_PERCENTAGE_ORDER.length - 1 - index}`;
}

// Target Tissue % cell values are ordered band strings (e.g. "[26-49]"),
// not numbers -- MetricHeatmapTable's default sort-value extractor
// (defaultGetSortValue) only handles plain numbers, so this tab needs its
// own override ranking bands by their real order (not alphabetically).
function getTargetTissuePercentageSortValue(value) {
    const index = TARGET_TISSUE_PERCENTAGE_ORDER.indexOf(value);
    return index === -1 ? null : index;
}

// Display only -- see formatTargetTissuePercentage's own identical comment.
function formatNonTargetTissuePercentage(value) {
    if (value === null || typeof value === 'undefined') return 'n/a';
    return value.replace(/^\[|\]$/g, '');
}

// Opposite direction from getTargetTissuePercentageScoreClass -- a higher
// non-target-tissue percentage is a *worse* outcome for the sample (more of
// the tissue is something other than what was targeted), so this runs
// light->dark in direct band order, same as Autolysis Score's own
// 0=None..3=Severe. Uses the tab's own dedicated orange `nt-score-0..3`
// scale (see _search.scss) rather than the shared score-0..4 classes, so
// it reads as a distinct, non-customizable severity signal.
function getNonTargetTissuePercentageScoreClass(value) {
    if (value === null || typeof value === 'undefined') return 'na';
    const index = NON_TARGET_TISSUE_PERCENTAGE_ORDER.indexOf(value);
    if (index === -1) return 'na';
    return `nt-score-${index}`;
}

// Same reasoning as getTargetTissuePercentageSortValue above -- band
// strings, not numbers.
function getNonTargetTissuePercentageSortValue(value) {
    const index = NON_TARGET_TISSUE_PERCENTAGE_ORDER.indexOf(value);
    return index === -1 ? null : index;
}

// --- Experimental: user-customizable conditional-color palette ---------
// Lets anyone pick a base color (a curated preset or a free color-wheel
// pick) and generates a 4-step light->dark sequential scale from it.
// Deliberately not persisted anywhere -- a pick only lasts for the current
// page view and always starts back at the default on the next load; it's
// in-memory-only, so it can't affect what other users see. "Reset" clears
// the override and falls back to the hardcoded default scale in
// _search.scss.

// Each preset is just a single base hue -- buildSequentialPaletteFromHex
// below turns it into the actual 4-step scale, same as a free color-wheel
// pick, so every preset is guaranteed to follow the same light->dark
// construction (no hand-tuned-then-drifted swatches to keep in sync).
export const HEATMAP_COLOR_PRESETS = [
    // Default scale (see _search.scss's .score-0..4 fallback values) --
    // listed here too so it's reachable by name after picking something else.
    // "Sky" is RGB(77, 207, 255), converted to hex, per explicit request.
    // ("Steel", "Indigo", "Teal", "Slate" and "Ocean" were each the default
    // before this; kept reachable below for anyone who preferred one of them.)
    { name: 'Sky', hex: '#4DCFFF' },
    { name: 'Steel', hex: '#4D7C8D' },
    { name: 'Indigo', hex: '#464AA0' },
    { name: 'Teal', hex: '#2F8F83' },
    { name: 'Slate', hex: '#5B6670' },
    { name: 'Ocean', hex: '#22528E' },
    { name: 'Purple', hex: '#7C6BA6' },
    { name: 'Amber', hex: '#C08A2E' },
    { name: 'Rose', hex: '#B5657A' },
    { name: 'Forest', hex: '#4F7A5B' },
];

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '');
    return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
}

function rgbToHex([r, g, b]) {
    return `#${[r, g, b]
        .map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0'))
        .join('')}`;
}

function rgbToHsl([r, g, b]) {
    const rN = r / 255;
    const gN = g / 255;
    const bN = b / 255;
    const max = Math.max(rN, gN, bN);
    const min = Math.min(rN, gN, bN);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    const d = max - min;
    if (d !== 0) {
        s = d / (1 - Math.abs(2 * l - 1));
        if (max === rN) h = ((gN - bN) / d) % 6;
        else if (max === gN) h = (bN - rN) / d + 2;
        else h = (rN - gN) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    return [h, s * 100, l * 100];
}

function hslToRgb(h, s, l) {
    const sN = s / 100;
    const lN = l / 100;
    const c = (1 - Math.abs(2 * lN - 1)) * sN;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = lN - c / 2;
    let seg = [0, 0, 0];
    if (h < 60) seg = [c, x, 0];
    else if (h < 120) seg = [x, c, 0];
    else if (h < 180) seg = [0, c, x];
    else if (h < 240) seg = [0, x, c];
    else if (h < 300) seg = [x, 0, c];
    else seg = [c, 0, x];
    return seg.map((v) => (v + m) * 255);
}

// Lightness stops per band count -- 4 for a fixed-scale metric (Autolysis
// Score's own 0-3 levels, and TissueTypeView's identical-shaped Donor
// Details palette), 5 for Target Tissue %'s 5 real bands (TARGET_TISSUE_
// PERCENTAGE_ORDER) and Ischemic Time's own quintile split
// (buildRangeScoreClassifier) -- kept as explicit per-count arrays
// (not one interpolated formula) so the existing 4-stop palette's exact
// values -- already the CSS default fallback and every earlier preset pick
// -- don't shift by rounding error just because a 5-stop caller exists now.
const LIGHTNESS_STEPS_BY_BAND_COUNT = {
    4: [88, 72, 50, 32],
    // Originally 90/75/60/45/30 (uniform 15pt gaps) -- raised to a lighter
    // floor after real Ischemic Time data showed a table can be genuinely
    // dominated by values landing in the 2 darkest bands (many tissue
    // types cluster there for most donors), reading as an overly dark/
    // heavy table even though the banding itself was working as designed.
    // An earlier attempt only lightened the last 2 stops (leaving 90/75/60
    // alone), which uniformly-spaced-eyeball this isn't: it *shrank* the
    // gap between the 2 darkest bands specifically (down to 10-12pts vs.
    // 15pt everywhere else), making exactly those 2 -- the ones a skewed
    // table shows the most of -- the hardest pair to tell apart. Kept
    // uniform 12pt gaps across all 5 stops instead, so every band-to-band
    // step reads as an equally perceptible jump; this doesn't change which
    // band a value falls into, just how dark that band's color reads.
    5: [90, 78, 66, 54, 42],
};

// Exported for unit testing. Fixed saturation curve (clamped so a very
// dull or very neon input hue still lands in a reasonable range) -- only
// the hue actually comes from `baseHex`, so every generated scale keeps
// the same light->dark "feel" regardless of which color was picked.
export function buildSequentialPaletteFromHex(baseHex, bandCount = 4) {
    const [h, rawSaturation] = rgbToHsl(hexToRgb(baseHex));
    const saturation = clamp(rawSaturation, 28, 46);
    const lightnessSteps = LIGHTNESS_STEPS_BY_BAND_COUNT[bandCount] || LIGHTNESS_STEPS_BY_BAND_COUNT[4];
    return lightnessSteps.map((lightness) => {
        const bg = rgbToHex(hslToRgb(h, saturation, lightness));
        // Same threshold direction as the hardcoded default scale (light
        // bands get dark text, the darkest band or two get white text).
        const text = lightness > 58 ? '#28323C' : '#FFFFFF';
        return { bg, text };
    });
}

// Flattens a hex color at a given alpha onto a solid white backdrop (same
// visual result as CSS's hexToRgba(hex, alpha) over a white card, per
// helpers.js's own TissueAdvancedPanel usage) but as a solid hex, so the
// result can still be fed through darkenHex below for the sort arrow's
// own color -- an actual rgba() string can't be relightened that way.
function mixHexWithWhite(hex, alpha) {
    const [r, g, b] = hexToRgb(hex);
    const mix = (channel) => Math.round(channel * alpha + 255 * (1 - alpha));
    return rgbToHex([mix(r), mix(g), mix(b)]);
}

// Sass darken()'s equivalent for a runtime hex value computed in JS (this
// table already picks per-tissue colors at render time, so a Sass mixin
// can't reach them) -- same "reduce HSL lightness by N points, keep hue/
// saturation" semantics, reusing this file's own rgbToHsl/hslToRgb pair.
function darkenHex(hex, points) {
    const [h, s, l] = rgbToHsl(hexToRgb(hex));
    return rgbToHex(hslToRgb(h, s, clamp(l - points, 0, 100)));
}

// Simple perceived-brightness heuristic (not full WCAG contrast) -- good
// enough to decide, per explicit request, whether a header cell tinted
// with an arbitrary official tissue color reads better with white or with
// this table's usual dark-navy text.
function getReadableTextColor(hex) {
    const [r, g, b] = hexToRgb(hex);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance < 0.5 ? '#FFFFFF' : '#28323C';
}

// Tissue-type ("SKNE") header row's own color, per explicit request: the
// same light tint the Tissue Overview "advanced view" card
// (BrowseTissueVizWrapper's TissueAdvancedPanel) uses for its "# donors"
// footer -- a 14%-strength wash of the tissue's own official color over
// white. That footer always pairs its tint with fixed dark-navy text (an
// accent-colored footer over its own light tint reads as low contrast --
// see _search.scss's .tissue-advanced-card-donors comment), but this
// table's own tissue colors aren't curated the way that footer's single
// hand-picked accent per card is, so a couple of them still stay dark
// enough at 14% strength to need white text -- getReadableTextColor,
// rather than that footer's own hardcoded #28323C, covers that per
// explicit request. Returns null (so callers fall back to the existing
// plain grey CSS classes) for any tissue_type the official SMaHT color
// scheme doesn't cover.
function getTissueLevelHeaderStyle(tissueType) {
    const hex = getTissueColorHex(tissueType);
    if (!hex) return null;
    const backgroundColor = mixHexWithWhite(hex, 0.14);
    return {
        backgroundColor,
        color: getReadableTextColor(backgroundColor),
        '--tissue-heatmap-arrow-color': darkenHex(backgroundColor, 20),
    };
}

// Subtype ("Dermis") header row's own color -- a tint of the official SMaHT
// tissue color (smaht_tissue_colors.json), same as the tissue-type row
// above it (getTissueLevelHeaderStyle), just its own separately adjustable
// strength (`tintPercent`, 0 = full-strength/un-tinted color, 100 = fully
// white) -- brought back per explicit request, with a slider in the admin
// panel (HeatmapAdminSettings' "Subtype tint") to dial it in live, after an
// earlier version of this went to the opposite extreme (the exact,
// un-tinted color, no tint at all) over concerns that a diluted tint didn't
// read as visibly "the same color" people compare against their own
// figures -- the slider lets that tradeoff be tuned instead of picked once
// and hardcoded either way. Default (42%) matches this row's own earlier
// tinted version, before that un-tinted change.
function getTissueSubtypeHeaderStyle(tissueType, tintPercent = 42) {
    const hex = getTissueColorHex(tissueType);
    if (!hex) return null;
    const backgroundColor = mixHexWithWhite(hex, 1 - tintPercent / 100);
    return {
        backgroundColor,
        color: getReadableTextColor(backgroundColor),
        '--tissue-heatmap-arrow-color': darkenHex(backgroundColor, 20),
    };
}

// Presets + native color-wheel + reset -- the actual picker UI, with no
// button/open-state of its own (the caller renders and owns that, and
// decides what closing means -- see HeatmapColorPicker below, reused
// standalone by TissueTypeView.js's own Donor Details table, and
// HeatmapAdminSettings' combined panel further down, which folds this in
// alongside the cell-value-display toggle instead of giving it a second,
// separate toggle button in the same toolbar).
function ColorPickerPanelBody({ baseHex, onPick, onReset, onDone, defaultHex = '#4DCFFF' }) {
    return (
        <>
            <p className="tissue-heatmap-color-picker-note">
                Experimental -- resets to default on page reload,
                and doesn&rsquo;t change what other users see.
            </p>
            <div className="tissue-heatmap-color-picker-presets">
                {HEATMAP_COLOR_PRESETS.map((preset) => (
                    <button
                        type="button"
                        key={preset.name}
                        className={
                            'tissue-heatmap-color-picker-preset' +
                            (baseHex === preset.hex ? ' is-active' : '')
                        }
                        style={{ backgroundColor: preset.hex }}
                        title={preset.name}
                        aria-label={preset.name}
                        onClick={() => {
                            onPick(preset.hex);
                            onDone();
                        }}
                    />
                ))}
                <label
                    className="tissue-heatmap-color-picker-preset tissue-heatmap-color-picker-custom"
                    title="Pick a custom color">
                    <input
                        type="color"
                        value={baseHex || defaultHex}
                        // eslint-disable-next-line react/jsx-no-bind
                        onChange={(event) => onPick(event.target.value)}
                    />
                </label>
            </div>
            <button
                type="button"
                className="tissue-heatmap-color-picker-reset"
                onClick={() => {
                    onReset();
                    onDone();
                }}>
                Reset to default
            </button>
        </>
    );
}

// A small button + panel for picking the base color above -- presets on
// the left, a native color-wheel input for anything else, and a reset back
// to the built-in default. Closes on an outside click/Escape like any
// other lightweight dropdown; deliberately not react-bootstrap's Overlay
// machinery since this doesn't need to track a scrolling anchor.
export function HeatmapColorPicker({ baseHex, onPick, onReset }) {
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
        <div className="tissue-heatmap-color-picker" ref={containerRef}>
            <button
                type="button"
                className="tissue-heatmap-color-picker-toggle"
                onClick={() => setIsOpen((prev) => !prev)}
                aria-expanded={isOpen}
                title="Customize conditional color (this browser only)">
                <span
                    className="tissue-heatmap-color-picker-swatch"
                    style={baseHex ? { backgroundColor: baseHex } : undefined}
                />
                Colors
            </button>
            {isOpen ? (
                <div className="tissue-heatmap-color-picker-panel">
                    <ColorPickerPanelBody
                        baseHex={baseHex}
                        onPick={onPick}
                        onReset={onReset}
                        // eslint-disable-next-line react/jsx-no-bind
                        onDone={() => setIsOpen(false)}
                    />
                </div>
            ) : null}
        </div>
    );
}

// BrowseTissueHeatmapTable's own toolbar bundles an admin-only,
// experimental, browser-only display override -- the conditional-color
// palette (ColorPickerPanelBody/HeatmapColorPicker above) -- behind one
// gear button/panel, same "icon-gear" FontAwesome glyph
// DataMatrixConfigurator.js already uses for its own admin-only control.
// (An earlier version of this also bundled a 2nd override, which multi-
// value display mode a cell used -- removed per explicit request, no
// longer needed now that every multi-value cell always renders the same
// way; see renderRowCells' own comment.)
//
// `baseHex`/`onPickColor`/`onResetColor`/`defaultHex` are re-bound by the
// caller (BrowseTissueHeatmapTable) to whichever tab is currently active --
// this component itself has no notion of "which tab", it's just handed
// that tab's own state each render, so "Conditional color" always edits
// only the tab actually on screen and never bleeds into another one, per
// explicit request. `showNonTargetSection` (+ its own ntBaseHex/on*NtColor)
// additionally renders a 2nd, separate section -- only true for Target
// Tissue %'s own panel, and only while its "Show Non-Target Tissue %"
// toggle is on, since that's the only place 2 scales are ever visible at
// once.
function HeatmapAdminSettings({
    baseHex,
    onPickColor,
    onResetColor,
    defaultHex,
    showNonTargetSection = false,
    ntBaseHex,
    onPickNtColor,
    onResetNtColor,
    // The active tab's header tint -- "Subtype tint" on the subtype-aware
    // tabs, "Tissue tint" on Ischemic Time (which has no subtype row), see
    // tintLabel at this panel's call site.
    tintLabel = 'Subtype tint',
    tintPercent,
    onTintChange,
}) {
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
        <div className="tissue-heatmap-admin-settings" ref={containerRef}>
            <button
                type="button"
                className="tissue-heatmap-admin-settings-toggle"
                onClick={() => setIsOpen((prev) => !prev)}
                aria-expanded={isOpen}
                title="Admin display settings (this browser only)">
                <i className="icon icon-fw icon-gear fas" />
            </button>
            {isOpen ? (
                <div className="tissue-heatmap-admin-settings-panel">
                    <div className="tissue-heatmap-admin-settings-section">
                        <p className="tissue-heatmap-admin-settings-label">Conditional color</p>
                        <ColorPickerPanelBody
                            baseHex={baseHex}
                            onPick={onPickColor}
                            onReset={onResetColor}
                            defaultHex={defaultHex}
                            // eslint-disable-next-line react/jsx-no-bind
                            onDone={() => setIsOpen(false)}
                        />
                    </div>
                    {showNonTargetSection ? (
                    <div className="tissue-heatmap-admin-settings-section">
                        <p className="tissue-heatmap-admin-settings-label">Non-Target color</p>
                        <ColorPickerPanelBody
                            baseHex={ntBaseHex}
                            onPick={onPickNtColor}
                            onReset={onResetNtColor}
                            defaultHex="#C06755"
                            // eslint-disable-next-line react/jsx-no-bind
                            onDone={() => setIsOpen(false)}
                        />
                    </div>
                    ) : null}
                    <div className="tissue-heatmap-admin-settings-section">
                        <p className="tissue-heatmap-admin-settings-label">
                            {tintLabel} ({tintPercent}%)
                        </p>
                        <input
                            type="range"
                            className="tissue-heatmap-admin-settings-slider"
                            min={0}
                            max={100}
                            value={tintPercent}
                            // eslint-disable-next-line react/jsx-no-bind
                            onChange={(event) => onTintChange(Number(event.target.value))}
                        />
                    </div>
                </div>
            ) : null}
        </div>
    );
}

// De-duplicated entry values, primary-first order preserved (Set keeps
// first-occurrence order, and entries are already sorted primary-first --
// see buildTissueMetricMatrix) -- e.g. an organ with a Fixed and a Frozen
// record that happen to carry the identical number shows once ("23.5"),
// not as a redundant "23.5 / 23.5". A real, informative disagreement (the
// donor-level Frozen ischemic_time constant differing from an organ-
// specific Fixed value) still shows both.
function distinctEntryValues(entries) {
    if (!entries) return [];
    const seen = new Set();
    const result = [];
    entries.forEach((entry) => {
        if (seen.has(entry.value)) return;
        seen.add(entry.value);
        result.push(entry.value);
    });
    return result;
}

function heatmapCellClassName(value, getScoreClass, enableConditionalColor, isRowSegment, isColumnSegment, activeScoreClass = null, tissueType = null) {
    const scoreClass = enableConditionalColor ? getScoreClass(value, tissueType) : null;
    return (
        'tissue-heatmap-cell' +
        (scoreClass ? ` ${scoreClass}` : '') +
        // Muted styling for "no data" cells is plain typography (grey vs.
        // dark text), not the score-band heatmap coloring
        // enableConditionalColor gates -- keeps real values legible against
        // empty ones either way.
        (value === null || typeof value === 'undefined' ? ' is-empty' : '') +
        // See renderRowCells' own comment on hoveredCellPosition for what
        // these 2 mean and why they're 2 separate classes, not 1.
        (isRowSegment ? ' is-row-highlight' : '') +
        (isColumnSegment ? ' is-column-highlight' : '') +
        // A legend swatch is "selected" (FixedScoreLegend's activeClassName,
        // set by MetricHeatmapTable) -- every cell whose own band doesn't
        // match fades out so the matching ones stand out. A `null`
        // scoreClass (enableConditionalColor off) never matches, so this
        // only ever dims when there's an active filter to honor.
        (activeScoreClass && scoreClass !== activeScoreClass ? ' is-band-dimmed' : '')
    );
}

// A rough upper bound on the popover's own rendered height (header + up to
// a couple of entry rows in the common case) -- just needs to be generous
// enough that flipping the decision based on it never lands the popover
// past the viewport edge it was trying to avoid in the first place; a few
// px of unused space above/below on an unusually short popover is harmless.
const DETAIL_POPOVER_ESTIMATED_HEIGHT = 160;
// Matches `.tissue-heatmap-cell-detail-popover`'s own CSS `width` -- only
// used for the 1 frame before the real rendered width can be measured.
const DETAIL_POPOVER_ESTIMATED_WIDTH = 320;
// Minimum gap kept between the popover and the viewport's own edges.
const DETAIL_POPOVER_VIEWPORT_MARGIN = 12;

// `position: fixed` inline style for the detail popover, anchored off the
// clicked cell's own live `getBoundingClientRect()` (see MetricHeatmapTable's
// handleCellClick) -- opens below the cell, extending leftward from its right
// edge by default, flipping to open upward when there isn't room below in
// the *viewport* (not just the table), same reasoning
// `.tissue-heatmap-sticky-header` already applies to the header itself --
// and to extend rightward from the cell's left edge instead when extending
// leftward would run past the viewport's left edge (the table's leftmost
// columns). Returns `isFlippedUp`/`isFlippedRight` alongside the style so
// the caller can also move the popover's own arrow to match.
function getDetailPopoverStyle(
    rect,
    height = DETAIL_POPOVER_ESTIMATED_HEIGHT,
    width = DETAIL_POPOVER_ESTIMATED_WIDTH,
) {
    const margin = DETAIL_POPOVER_VIEWPORT_MARGIN;
    const roomBelow = window.innerHeight - rect.bottom - 10 - margin;
    const roomAbove = rect.top - 10 - margin;
    const fitsBelow = height <= roomBelow;
    const fitsAbove = height <= roomAbove;
    // Below by default; above only when it fits there but not below. When
    // it fits on neither side (short viewport), take whichever side has more
    // room and clamp it inside the viewport -- it then overlaps the cell a
    // little, rather than running off-screen.
    const isFlippedUp = !fitsBelow && (fitsAbove || roomAbove > roomBelow);
    const isFlippedRight = rect.right - width < margin;
    let verticalStyle;
    if (fitsBelow || fitsAbove) {
        verticalStyle = isFlippedUp
            ? { bottom: window.innerHeight - rect.top + 10 }
            : { top: rect.bottom + 10 };
    } else {
        verticalStyle = isFlippedUp
            ? { top: margin }
            : { top: Math.max(margin, window.innerHeight - height - margin) };
    }
    return {
        isFlippedUp,
        isFlippedRight,
        style: {
            position: 'fixed',
            ...(isFlippedRight
                ? { left: Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)) }
                : { right: window.innerWidth - rect.right }),
            ...verticalStyle,
        },
    };
}

// Click-to-inspect cell selection shared by MetricHeatmapTable and the brain
// pathology tables (BrowseBrainPathologyTable.js): the selected cell's state,
// a ref for the popover element, the popover's viewport position, and
// outside-click/Escape closing. `selectedCell` is `null` or whatever
// `selectCell` was given plus the clicked element's `rect`; cells are
// identified by `rowIndex`/`columnIndex`, which the caller must include.
//
// Still `position: fixed`, positioned here in JS off the clicked cell's
// live `getBoundingClientRect()`, rather than a plain CSS descendant of
// the <td> -- that <td> sits inside .tissue-heatmap-table-wrap, which
// needs `overflow-x: auto` for the table's own horizontal scroll and
// (per the CSS overflow spec, same trap .tissue-heatmap-sticky-header's
// own comment documents) that forces `overflow-y: auto` too, which would
// clip the popover against that box.
export function useCellDetailPopover() {
    const [selectedCell, setSelectedCell] = useState(null);
    const popoverRef = useRef(null);
    const selectCell = (targetEl, cell) => {
        setSelectedCell((prev) => {
            // Clicking the already-selected cell again closes it -- the
            // same toggle-off convention every other click-to-open control
            // in this file (HeatmapColorPicker, BrainRegionHeaderCell) uses.
            if (prev && prev.rowIndex === cell.rowIndex && prev.columnIndex === cell.columnIndex) return null;
            return { ...cell, rect: targetEl.getBoundingClientRect() };
        });
    };
    const closeCell = () => setSelectedCell(null);

    // The flip decision (open above vs. below the clicked cell) first
    // renders off DETAIL_POPOVER_ESTIMATED_HEIGHT -- a guess, not this
    // specific popover's real height (which varies: a breakdown row and
    // footer button both add to it, and neither is always present) -- so a
    // guess that undershoots still opens downward into a cell near the
    // bottom of the viewport and runs the popover's real bottom edge past
    // it. `measuredPosition` (set from the popover's own actual rendered
    // size, see the effect below) supersedes that guess the instant it's
    // available; the estimate only still matters for the 1 frame before
    // that measurement can happen at all (no popover element exists to
    // measure until after this same render commits).
    const [measuredPosition, setMeasuredPosition] = useState(null);
    const position = selectedCell
        ? (measuredPosition || getDetailPopoverStyle(selectedCell.rect))
        : null;

    useEffect(() => {
        if (!selectedCell) {
            setMeasuredPosition(null);
            return;
        }
        const popoverEl = popoverRef.current;
        if (!popoverEl) return;
        const { height, width } = popoverEl.getBoundingClientRect();
        setMeasuredPosition(getDetailPopoverStyle(selectedCell.rect, height, width));
        // Only re-measure when a different cell is selected -- the
        // popover's own height doesn't otherwise change after that (and if
        // this effect re-ran every time its result changed isFlippedUp, a
        // popover that measured right at the flip threshold could
        // oscillate between the 2 positions every render).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCell?.rowIndex, selectedCell?.columnIndex]);

    // Closes the popover on an outside click/Escape -- same pattern as
    // HeatmapColorPicker/BrainRegionHeaderCell above, just against a ref on
    // the popover itself (the table's own body cells aren't behind one
    // shared container ref the way those dropdowns' toggle+panel are) --
    // a click that re-selects a *different* cell still works normally: its
    // own onClick (selectCell) fires after this mousedown listener and
    // overwrites whatever it set, landing on the newly-clicked cell.
    useEffect(() => {
        if (!selectedCell) return undefined;
        function handleOutsideEvent(event) {
            if (event.type === 'keydown' && event.key !== 'Escape') return;
            if (event.type === 'mousedown' && popoverRef.current?.contains(event.target)) {
                return;
            }
            closeCell();
        }
        document.addEventListener('mousedown', handleOutsideEvent);
        document.addEventListener('keydown', handleOutsideEvent);
        return () => {
            document.removeEventListener('mousedown', handleOutsideEvent);
            document.removeEventListener('keydown', handleOutsideEvent);
        };
    }, [selectedCell]);

    return { selectedCell, selectCell, closeCell, popoverRef, position };
}

// Renders `popover` into the app's overlays root rather than in place.
// A plain child (position: fixed, per getDetailPopoverStyle) is only
// positioned relative to the true viewport as long as NO ancestor
// establishes its own containing block for fixed elements (a `transform`,
// `filter`, or `will-change: transform` anywhere above it in the DOM) --
// one does, somewhere up this page's own layout, clipping/mispositioning
// the popover against that ancestor's box instead of the viewport once the
// popover was tall enough to actually hit that boundary. A portal straight
// to the document root sidesteps the whole class of bug outright, same as
// CursorComponent.js's identical `overlaysRoot` pattern elsewhere in this app.
export function portalCellDetailPopover(popover) {
    return ReactDOM.createPortal(popover, document.getElementById('overlays-root') || document.body);
}

// Detail popover for the currently-clicked cell (MetricHeatmapTable's
// selectedCell/handleCellClick) -- `position: fixed`, positioned in JS off
// the clicked cell's own live `getBoundingClientRect()`, same reasoning as
// before this became click-triggered: the table's own scroll wrapper needs
// `overflow-x: auto`, which (same trap `.tissue-heatmap-sticky-header`'s own
// comment documents) forces `overflow-y: auto` too, clipping anything
// absolutely-positioned past the wrapper's own bounds. A plain CSS
// :hover/:focus-revealed descendant of the cell would hit that same trap.
//
// Laid out to match viz/Matrix/DataMatrix's own block-click popover format
// (StackedBlockVisual.js's blockPopover -- a primary-row of label/value
// pairs, an optional secondary-row for a multi-record breakdown, a
// footer-row action button) -- per explicit request, so this table's own
// click-to-inspect popover reads as the same convention used elsewhere in
// the app rather than a one-off design.
function renderCellDetailPopover({
    donor, tissueType, tissueLabel = null, subtypeLabel = null, metricLabel, value, entries, slots, splitByPreservationType,
    formatValue, tissueOverviewHref, style, isFlippedUp, isFlippedRight, aliquotEntries = null,
}, popoverRef) {
    // Ischemic Time's own cells always show a Fixed/Frozen breakdown (see
    // buildTissueMetricMatrix's cellSlots and the table cell's own always-
    // split rendering, renderRowCells) whether or not *both* sides actually
    // have a value -- the popover matches that unconditionally too, rather
    // than falling back to a single-value view (no Fixed/Frozen distinction
    // at all) whenever only 1 side happens to have real data. Every other
    // tab's cells have no such fixed 2-way shape, so they only get a
    // breakdown when there's an actual multi-record disagreement to show
    // (`entries.length > 1`).
    const breakdownEntries = splitByPreservationType
        ? [
            { label: 'Fixed', value: slots?.[0]?.value ?? null },
            { label: 'Frozen', value: slots?.[1]?.value ?? null },
        ]
        : (entries && entries.length > 1 ? entries : null);
    // A real multi-record breakdown (Fixed vs. Frozen, typically) gets its
    // own secondary-row further down, each entry already labeled with this
    // metric's own name (e.g. "Fixed Ischemic Time (hr)") -- showing the bare
    // metric value a 2nd time up here as well said nothing the breakdown
    // didn't already, just with less context (no Fixed/Frozen distinction).
    // The common single-value case has no such breakdown at all, so this is
    // its only place to show the value.
    const hasBreakdown = !!breakdownEntries;
    // With a per-aliquot table below (only when aliquots differ), the cell's
    // own value is the max across them: it moves up into the white section
    // as "<metric> (Max)", laid out 2x2 -- Donor | <metric> (Max), Tissue |
    // Subtype -- and the blue section keeps only the aliquot table (design
    // review 2026-12).
    const showMaxInPrimary = !!(aliquotEntries && !hasBreakdown);
    const tissueValue = tissueLabel ?? formatTissueTypeLabel(tissueType);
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
                {showMaxInPrimary ? (
                    <div className="primary-row is-grid">
                        <div className="field">
                            <div className="label">Donor</div>
                            <div className="value">{donor}</div>
                        </div>
                        <div className="field">
                            <div className="label">{metricLabel} (Max)</div>
                            <div className="value">{formatValue(value)}</div>
                        </div>
                        <div className="field">
                            <div className="label">Tissue</div>
                            <div className="value">{tissueValue}</div>
                        </div>
                        {subtypeLabel ? (
                            <div className="field">
                                <div className="label">Subtype</div>
                                <div className="value">{subtypeLabel}</div>
                            </div>
                        ) : null}
                    </div>
                ) : (
                    <div className="primary-row">
                        <div className="field">
                            <div className="label">Donor</div>
                            <div className="value">{donor}</div>
                        </div>
                        <div className="field">
                            <div className="label">Tissue</div>
                            <div className="value">{tissueValue}</div>
                        </div>
                        {subtypeLabel ? (
                            <div className="field">
                                <div className="label">Subtype</div>
                                <div className="value">{subtypeLabel}</div>
                            </div>
                        ) : null}
                    </div>
                )}
                {showMaxInPrimary ? null : hasBreakdown ? (
                    <>
                        {/* The metric name once, as this whole row's own
                            caption -- repeating it inside every single
                            column label below ("Fixed Ischemic Time (hr)" /
                            "Frozen Ischemic Time (hr)") said it twice for no
                            reason; a bare "Fixed"/"Frozen" reads fine once
                            it's clear what they're both values *of*. */}
                        <div className="secondary-row-heading">{metricLabel}</div>
                        <div className="secondary-row">
                            {breakdownEntries.map((entry, i) => (
                                // eslint-disable-next-line react/no-array-index-key
                                <div className="field" key={i}>
                                    <div className="label">{entry.label || 'Value'}</div>
                                    <div className="value">{formatValue(entry.value)}</div>
                                </div>
                            ))}
                        </div>
                    </>
                ) : (
                    // Same 2-row shape as the breakdown case above (a
                    // caption row, then the value(s) below it) even for a
                    // single plain value, per explicit request that Donor/
                    // Tissue/Subtype always stay together on their own row,
                    // separate from whatever the actual metric value is.
                    <>
                        <div className="secondary-row-heading">{metricLabel}</div>
                        <div className="secondary-row">
                            <div className="field">
                                <div className="value">{formatValue(value)}</div>
                            </div>
                        </div>
                    </>
                )}
                {aliquotEntries ? (
                    // One row per aliquot -- full aliquot code | value, laid
                    // out like the pathology report's own aliquot table
                    // (design feedback) rather than side by side.
                    <div className="secondary-row aliquot-values-row">
                        <table className="aliquot-values-table">
                            <thead>
                                <tr>
                                    <th>Aliquot</th>
                                    <th>{metricLabel}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {aliquotEntries.map((entry, i) => (
                                    // eslint-disable-next-line react/no-array-index-key
                                    <tr key={i}>
                                        <td>{entry.label}</td>
                                        <td className="value">{formatValue(entry.value)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : null}
                {tissueOverviewHref ? (
                    <div className="footer-row">
                        <a
                            href={tissueOverviewHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-primary">
                            Tissue Overview
                        </a>
                    </div>
                ) : null}
            </div>
        </div>
    );
}

// One row's cells, merging a consecutive run of `mergeableTissueTypes`
// columns that share the exact same value (e.g. the brain regions a
// generic "Brain" value was distributed into, see buildTissueMetricMatrix)
// into a single spanning <td> instead of repeating that value once per
// column -- but ONLY when `brainColumnsFullyMergeable` says *every* row in
// the whole table agrees, matching the header's own merge condition
// exactly (renderHeaderCells). An earlier version merged per-row instead
// (any row whose own values happened to be equal, regardless of whether
// every other row did too), which -- confirmed against a real donor whose
// brain regions genuinely differ (e.g. distinct per-region Autolysis
// Score) -- read as an arbitrary mix of merged and unmerged rows all under
// the same *unmerged* header, since 1 disagreeing row was enough to keep
// the header itself split. Gating both on the same table-wide flag means
// it's now all-or-nothing: either every row's brain columns merge under a
// merged header, or none of them do and every row shows all 5 regions
// individually, even a row whose own values happen to coincide.
//
// `hoveredColumn`/`hoveredCellPosition`/`onHoverCell` -- "L-shaped" hover
// guides (per explicit request): hovering a cell highlights only the
// portion of its row to its left/at it, and the portion of its column
// above/at it -- not the *entire* row and *entire* column, which read as a
// distracting "+" cross running through the hovered cell. `hoveredColumn`
// (a tissue_type, matched via `columnTissueTypes.includes`, unchanged from
// before) still identifies which column is active at all, including from
// the *header* itself (which has no row to draw an "L" from -- hovering a
// header still lights up its whole column, top to bottom, same as always).
// `hoveredCellPosition` (`{ rowIndex, columnIndex } | null`, set only when
// the hover actually originates from a *body* cell, see
// MetricHeatmapTable's handleHoverBodyCell) is what turns that into an L
// instead of a cross for that case specifically:
// - Row segment: only cells in `hoveredCellPosition.rowIndex`'s own row,
//   at or before `hoveredCellPosition.columnIndex`.
// - Column segment: only cells in the hovered column, at or before
//   `hoveredCellPosition.rowIndex` -- or every row, when
//   `hoveredCellPosition` is null (a header hover), preserving that
//   whole-column behavior.
// The row's own left "edge" -- .tissue-heatmap-donor-id -- doesn't need
// any of this: it's always positioned before every data column, so it's
// always part of the row segment once its own row is hovered at all,
// which a plain `tbody tr:hover` (_search.scss) already covers with no JS.
//
// Every multi-record cell always renders as a genuinely split cell -- one
// vertical half per value -- when it actually has exactly 2 (see
// `isSplitMode` below); otherwise every real value still shows, "/"-joined
// inline (entries are already primary-first, see buildTissueMetricMatrix).
// (An earlier version of this had 3 more admin-only display modes --
// diagonal-split, single-value-plus-click-to-reveal, and inline-always --
// removed per explicit request; every multi-value cell now always renders
// the one way described above.) The detail popover (renderCellDetailPopover,
// wired up by the caller via selectedCell/onCellClick) still opens on
// *click* regardless -- with every value already visible without opening
// it, this is just an optional way to see which record each value actually
// came from, not a requirement to see the data.
//
// `donor`/`selectedCell`/`onCellClick` -- clicking a cell opens its own
// detail popover (see MetricHeatmapTable's selectedCell/handleCellClick)
// and fades every *other* cell in the table (`.tissue-heatmap-table-wrap
// .has-selected-cell`, _search.scss) so the clicked one stands out --
// `donor` (this row's own donor id, otherwise not threaded down this far)
// is only needed so the click payload can identify which row it came from
// for the popover's own content.
//
// `cellSlots`/`splitByPreservationType` -- per explicit request, Ischemic
// Time's split cells always show a Fixed half and a Frozen half in the
// same fixed position, even when only 1 of the 2 actually has a value
// (the other reads "n/a") -- unlike the general case below (distinct
// *values*, not fixed *slots*), where a cell with only 1 real value can't
// split at all, and one with 3+ distinct values (e.g. Autolysis Score's
// own real 3-target-cell-subtype case) has nowhere to put a 3rd half, so
// both fall back to the same "/"-joined inline text rather than silently
// dropping a value. `splitByPreservationType` (true only for Ischemic
// Time, see BrowseTissueHeatmapTable) switches which of those 2 rules a
// split cell follows; `cellSlots` (built by buildTissueMetricMatrix,
// always exactly `[Fixed entry | null, Frozen entry | null]`) is only read
// when it does.
function renderRowCells(cells, cellEntries, cellSlots, tissueTypes, mergeableTissueTypes, brainColumnsFullyMergeable, formatValue, getScoreClass, enableConditionalColor, rowIndex, donor, hoveredColumn, hoveredCellPosition, onHoverCell, onHoverEnd, selectedCell, onCellClick, splitByPreservationType, activeScoreClass = null, activeSplitHalf = null, subtypeColumnInfo = null) {
    const nodes = [];
    let i = 0;
    while (i < cells.length) {
        const tissueType = tissueTypes[i];
        const value = cells[i];
        const entries = cellEntries?.[i] || null;
        const columnIndex = i;
        let span = 1;
        // Merging this row's own run of equal-valued brain columns only
        // when `brainColumnsFullyMergeable` says *every* row agrees keeps
        // this consistent with the header's own merge decision
        // (renderHeaderCells) -- without this gate, a row that happens to
        // have equal values merges into one wide cell even while the
        // header (and other rows that disagree, e.g. one donor's real
        // per-region autolysis scores) stays split into individual
        // columns, which reads as an inconsistent, seemingly arbitrary mix
        // of merged and unmerged rows under the same unmerged header.
        if (brainColumnsFullyMergeable && mergeableTissueTypes.has(tissueType)) {
            while (
                i + span < cells.length &&
                mergeableTissueTypes.has(tissueTypes[i + span]) &&
                cells[i + span] === value
            ) {
                span += 1;
            }
        }
        const columnTissueTypes = tissueTypes.slice(i, i + span);
        const distinctValues = distinctEntryValues(entries);
        const slots = splitByPreservationType ? cellSlots?.[i] || null : null;
        const isSplitMode = splitByPreservationType ? slots !== null : distinctValues.length === 2;
        // Fixed-first, matching cellEntries' own primary-first ordering
        // (buildTissueMetricMatrix prefers Fixed as primary) -- either
        // side can be `null` here (shown as "n/a" below) when
        // splitByPreservationType and only 1 side has a real value.
        const splitValues = splitByPreservationType
            ? [slots?.[0]?.value ?? null, slots?.[1]?.value ?? null]
            : distinctValues;
        const showsAllValuesInline = !isSplitMode && distinctValues.length > 1;
        const isRowSegment =
            hoveredCellPosition !== null &&
            hoveredCellPosition.rowIndex === rowIndex &&
            columnIndex <= hoveredCellPosition.columnIndex;
        const isColumnSegment =
            columnTissueTypes.includes(hoveredColumn) &&
            (hoveredCellPosition === null || rowIndex <= hoveredCellPosition.rowIndex);
        // The clicked cell (MetricHeatmapTable's selectedCell) -- matched by
        // position, same span-aware range check isColumnSegment's own
        // columnTissueTypes.includes uses, so clicking a merged "Brain"
        // cell still recognizes itself as selected regardless of which of
        // its covered columns selectedCell.columnIndex happens to point at.
        const isSelected =
            selectedCell !== null &&
            selectedCell.rowIndex === rowIndex &&
            selectedCell.columnIndex >= columnIndex &&
            selectedCell.columnIndex < columnIndex + span;

        // Same real-tissue-type-group boundary the header's own 3rd row
        // draws a heavier divider at (see renderSubtypeHeaderCells).
        // Compared off the LAST column this cell actually covers (not
        // `tissueType`/`i` itself), since a brain-merge span can cover
        // several real columns in one <td>. `parentOfColumn` falls back to
        // the column key itself when subtypeColumnInfo is absent (a plain,
        // non-subtype-aware tab like Ischemic Time, which has no columnInfo
        // at all) -- every column there is already its own "group" of 1, so
        // any 2 different columns are always a real boundary, same as a
        // genuine cross-tissue-type boundary on a subtype-aware tab.
        const lastCoveredTissueType = tissueTypes[i + span - 1];
        const nextTissueType = tissueTypes[i + span];
        const parentOfColumn = (key) => subtypeColumnInfo?.[key]?.parentTissueType ?? key;
        // `nextTissueType` must exist -- the table's own very last column
        // is never treated as a "boundary" (its border-right is already
        // suppressed entirely via `.tissue-heatmap-cell:last-child`, and
        // this class must not fight that).
        const isGroupBoundary =
            !!nextTissueType &&
            parentOfColumn(lastCoveredTissueType) !== parentOfColumn(nextTissueType);

        const className = (isSplitMode
            ? 'tissue-heatmap-cell tissue-heatmap-cell-split tissue-heatmap-cell-split-vertical' +
              (isRowSegment ? ' is-row-highlight' : '') +
              (isColumnSegment ? ' is-column-highlight' : '')
            : heatmapCellClassName(
                value,
                getScoreClass,
                enableConditionalColor,
                isRowSegment,
                isColumnSegment,
                activeScoreClass,
                tissueType
            )) + (isSelected ? ' is-selected' : '') + (isGroupBoundary ? ' tissue-heatmap-cell-group-boundary' : '');

        // Legend-driven per-half dimming (see FixedScoreLegend/SplitCellLegend's
        // activeClassName/activeHalf) -- `splitByPreservationType` cells
        // (Ischemic Time) dim by which specimen type half was clicked;
        // other split cells (a real value tie, e.g. Autolysis Score's rare
        // 2-distinct-value case) dim by score band, same as a plain cell.
        //
        // A "no value" half is dimmed too whenever ANY filter is active --
        // for the score-band case this falls out for free (getScoreClass(null)
        // is never a real score-N class, so it can never equal activeScoreClass);
        // splitByPreservationType needs it spelled out explicitly, since
        // "this is the selected specimen type" and "this half actually has
        // a value" are 2 separate questions there. Without this, selecting
        // e.g. "Fixed" left every Fixed-but-empty cell showing a plain "n/a"
        // while Autolysis Score/Target Tissue % correctly went blank for
        // their own no-value cells under an active filter -- inconsistent
        // per explicit request; a "no data" cell isn't a real match for any
        // legend selection, splitByPreservationType included.
        const isHalfADimmed = splitByPreservationType
            ? activeSplitHalf === 'b' || (Boolean(activeSplitHalf) && splitValues[0] === null)
            : Boolean(activeScoreClass) &&
              enableConditionalColor &&
              getScoreClass(splitValues[0], tissueType) !== activeScoreClass;
        const isHalfBDimmed = splitByPreservationType
            ? activeSplitHalf === 'a' || (Boolean(activeSplitHalf) && splitValues[1] === null)
            : Boolean(activeScoreClass) &&
              enableConditionalColor &&
              getScoreClass(splitValues[1], tissueType) !== activeScoreClass;
        nodes.push(
            <td
                key={tissueType}
                colSpan={span > 1 ? span : undefined}
                className={className}
                // eslint-disable-next-line react/jsx-no-bind
                onMouseEnter={() => onHoverCell(tissueType, rowIndex, columnIndex)}
                // eslint-disable-next-line react/jsx-no-bind
                onMouseLeave={onHoverEnd}
                // eslint-disable-next-line react/jsx-no-bind
                onClick={(event) =>
                    onCellClick(
                        event.currentTarget, rowIndex, columnIndex, donor, tissueType, value, entries,
                        slots, splitByPreservationType
                    )
                }>
                {isSplitMode ? (
                    <>
                        <span
                            className={
                                'tissue-heatmap-cell-split-half tissue-heatmap-cell-split-half-a' +
                                (splitValues[0] === null
                                    ? ' is-empty'
                                    : enableConditionalColor
                                        ? ` ${getScoreClass(splitValues[0], tissueType)}`
                                        : '') +
                                (isHalfADimmed ? ' is-band-dimmed' : '')
                            }>
                            {formatValue(splitValues[0])}
                        </span>
                        <span
                            className={
                                'tissue-heatmap-cell-split-half tissue-heatmap-cell-split-half-b' +
                                (splitValues[1] === null
                                    ? ' is-empty'
                                    : enableConditionalColor
                                        ? ` ${getScoreClass(splitValues[1], tissueType)}`
                                        : '') +
                                (isHalfBDimmed ? ' is-band-dimmed' : '')
                            }>
                            {formatValue(splitValues[1])}
                        </span>
                    </>
                ) : showsAllValuesInline ? (
                    distinctValues.map((v) => formatValue(v)).join(' / ')
                ) : (
                    formatValue(value)
                )}
            </td>
        );
        i += span;
    }
    return nodes;
}

// Shared by every individual tissue_type column header -- ordinary columns
// always, brain regions too whenever they're not merged into one "Brain"
// header (see renderHeaderCells/BrainRegionHeaderCell) -- so a region still
// gets this same code+name link and sort button on its own whenever its
// value can't be safely summarized under the shared label.
//
// `columnInfo` (optional, from buildSubtypeColumnPlan) is passed only by the
// Autolysis Score/Target Tissue % tabs, whose `tissueType` may actually be a
// subtype-composite key (see makeSubtypeColumnKey) -- when present, the
// display label always resolves through `info.parentTissueType` (the real
// tissue_type, code and all) rather than calling formatTissueTypeHeaderLabel
// directly on `tissueType`, which would show a garbled string for ANY
// composite key (every tissue with target_tissues data is composite-keyed,
// even a single-subtype one -- see expandTissueResultsBySubtype).
// `tissueTypeHrefs[tissueType]` keeps working unchanged either way since
// callers already pass the "fixed" href map (buildSubtypeColumnPlan's
// fixedTissueTypeHrefs), correctly resolved per composite key.
//
// Always `info.parentTissueType`, never `info.subtypeLabel` -- this
// component is only ever used for a genuinely 'unsplit' column
// (renderHeaderCells' own 'split' branch renders a real multi-child
// group's own parent/subtype labels directly, without going through this
// component at all), so there's no case where showing the bare subtype
// name instead of the coded tissue-type label is actually correct. A tissue
// with no real anatomical subtypes (e.g. Liver, Lung) still gets exactly 1
// target_tissues entry from pathology data, self-titled with the tissue's
// own plain name (subtype: "Liver") rather than left empty -- confirmed
// against real data this is what was silently overriding the code (LIVR)
// with that raw, uncoded name for exactly those tissue types.
// `showSort` (default true) is only ever false when this is rendered
// inside renderTissueTypeParentHeaderCells' own 'unsplit' branch -- a
// subtype-aware tab's row-2 header for a tissue with just 1 real subtype
// (or none) -- per explicit request: that tissue's row-3 cell right below
// still gets its own sort control (renderSubtypeHeaderCells' own 'unsplit'
// branch, sorting the exact same column key), so the arrow should live
// there instead, keeping every tab's sort arrow consistently on the
// subtype row rather than sometimes-row-2/sometimes-row-3 depending on
// whether that particular tissue happens to have >1 subtype. Ischemic
// Time's own plain (non-subtype-aware) usage via renderHeaderCells has no
// row 3 at all, so it always keeps the default (true) here.
function IndividualTissueTypeHeaderLabel({ tissueType, tissueTypeHrefs, sortState, handleHeaderClick, columnInfo = null, showSort = true }) {
    const info = columnInfo?.[tissueType];
    const displayLabel = formatTissueTypeHeaderLabel(info ? info.parentTissueType : tissueType);
    return (
        <>
            {tissueTypeHrefs[tissueType] ? (
                <a href={tissueTypeHrefs[tissueType]}>{displayLabel}</a>
            ) : (
                displayLabel
            )}
            {showSort ? (
                <SortableHeaderLabel
                    label=""
                    sortDirection={sortState?.key === tissueType ? sortState.direction : null}
                    // eslint-disable-next-line react/jsx-no-bind
                    onClick={() => handleHeaderClick(tissueType)}
                />
            ) : null}
        </>
    );
}

// Header cell for a run of merged brain-region columns -- only rendered
// when buildTissueMetricMatrix's brainColumnsFullyMergeable says every
// row's regions actually agree (see renderHeaderCells); a merged header
// over even one row of genuinely differing values would hide which value
// belongs to which region. This is a *synthetic* "Brain" label, distinct
// from the real (always-hidden) generic "Brain" tissue_type column
// buildTissueMetricMatrix drops -- there's no single tissue_type this
// header could link to, so clicking it opens a small picker of the real
// regions instead of navigating directly, trading one click for still
// reaching a real tissue-overview page. Same outside-click-to-close
// pattern as HeatmapColorPicker above.
// `showSort` (default true) is only ever false in the same subtype-aware
// row-2 context IndividualTissueTypeHeaderLabel's own `showSort` covers --
// its own sort control moves to row 3 there instead (renderSubtypeHeaderCells'
// merged-brain branch), per the same "sort arrow always lives on the
// subtype row" request.
function BrainRegionHeaderCell({ regionTissueTypes, tissueTypeHrefs, sortState, handleHeaderClick, showSort = true }) {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef(null);
    // Every row's regions agree here (that's what made this mergeable), so
    // sorting by any one of the 5 is equivalent to sorting by "Brain" as a
    // whole -- the first region is an arbitrary but stable choice.
    const [sortKey] = regionTissueTypes;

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
        <div className="tissue-heatmap-brain-picker" ref={containerRef}>
            <button
                type="button"
                className="tissue-heatmap-brain-picker-toggle"
                onClick={() => setIsOpen((prev) => !prev)}
                aria-expanded={isOpen}
                title="Brain -- pick a region to view its own Tissue Overview page">
                {/* A caret here reads as a duplicate of the sort button's own
                    caret right next to it (see SortableHeaderLabel -- its
                    default/unsorted icon is now also a plain down-caret, to
                    match the plain /browse/ search-results table's own
                    convention). A leading "+" doesn't collide with that
                    shape, and reads as "expand this into its real regions"
                    -- this opens a *list to pick from*, not a sort toggle. */}
                <i className="icon icon-fw fas icon-plus" />
                Brain
            </button>
            {showSort ? (
                <SortableHeaderLabel
                    label=""
                    sortDirection={sortState?.key === sortKey ? sortState.direction : null}
                    // eslint-disable-next-line react/jsx-no-bind
                    onClick={() => handleHeaderClick(sortKey)}
                />
            ) : null}
            {isOpen ? (
                <ul className="tissue-heatmap-brain-picker-panel">
                    {regionTissueTypes.map((tissueType) => {
                        // Same 4-letter code convention every other column
                        // header already shows (formatTissueTypeHeaderLabel) --
                        // added here too so a region picked from this list
                        // reads as the same identity as its own (now-hidden,
                        // merged-away) column would have.
                        const code = getTissueInternalCodeFromFacetTerm(tissueType);
                        const label = (
                            <>
                                {code ? <span className="tissue-heatmap-brain-picker-code">{code}</span> : null}
                                {formatTissueTypeLabel(tissueType)}
                            </>
                        );
                        return (
                            <li key={tissueType}>
                                {tissueTypeHrefs[tissueType] ? (
                                    <a href={tissueTypeHrefs[tissueType]}>{label}</a>
                                ) : (
                                    label
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
}

// Header-row counterpart to renderRowCells above. A run of
// `mergeableTissueTypes` columns (the 5 brain regions) only collapses into
// one shared "Brain" header (BrainRegionHeaderCell) when
// `mergeBrainHeader` says every row's regions actually agree (see
// buildTissueMetricMatrix's brainColumnsFullyMergeable) -- otherwise each
// region keeps its own individual header (IndividualTissueTypeHeaderLabel),
// same as any other column, so a value can always be traced back to the
// region it belongs to.
function renderHeaderCells(tissueTypes, mergeableTissueTypes, mergeBrainHeader, tissueTypeHrefs, sortState, handleHeaderClick, hoveredColumn, onHoverColumn, selectedTissueType, tintPercent = 42) {
    const nodes = [];
    let i = 0;
    while (i < tissueTypes.length) {
        const tissueType = tissueTypes[i];
        if (mergeableTissueTypes.has(tissueType) && mergeBrainHeader) {
            const regionTissueTypes = [tissueType];
            let span = 1;
            while (
                i + span < tissueTypes.length &&
                mergeableTissueTypes.has(tissueTypes[i + span])
            ) {
                regionTissueTypes.push(tissueTypes[i + span]);
                span += 1;
            }
            nodes.push(
                <th
                    key={tissueType}
                    colSpan={span > 1 ? span : undefined}
                    title="Brain"
                    className={
                        'tissue-heatmap-tall-header' +
                        (regionTissueTypes.includes(hoveredColumn) ? ' is-column-highlight' : '') +
                        (regionTissueTypes.includes(selectedTissueType) ? ' is-selected-column' : '')
                    }
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseEnter={() => onHoverColumn(tissueType)}
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseLeave={() => onHoverColumn(null)}>
                    <BrainRegionHeaderCell
                        regionTissueTypes={regionTissueTypes}
                        tissueTypeHrefs={tissueTypeHrefs}
                        sortState={sortState}
                        handleHeaderClick={handleHeaderClick}
                    />
                </th>
            );
            i += span;
            continue;
        }
        nodes.push(
            <th
                key={tissueType}
                title={formatTissueTypeTitle(tissueType)}
                className={
                    'tissue-heatmap-vibrant-header tissue-heatmap-tall-header' +
                    (hoveredColumn === tissueType ? ' is-column-highlight' : '') +
                    (tissueType === selectedTissueType ? ' is-selected-column' : '')
                }
                // Ischemic Time (the only tab that still goes through this
                // plain, non-subtype-aware path) has no subtype row under
                // these headers, so per explicit request they take the
                // subtype row's own, more vibrant tint strength (its own
                // admin "Tissue tint" slider, 42% by default) rather than the pale
                // tissue-type-row wash the subtype-aware tabs use above it.
                style={getTissueSubtypeHeaderStyle(tissueType, tintPercent) || undefined}
                // eslint-disable-next-line react/jsx-no-bind
                onMouseEnter={() => onHoverColumn(tissueType)}
                // eslint-disable-next-line react/jsx-no-bind
                onMouseLeave={() => onHoverColumn(null)}>
                <IndividualTissueTypeHeaderLabel
                    tissueType={tissueType}
                    tissueTypeHrefs={tissueTypeHrefs}
                    sortState={sortState}
                    handleHeaderClick={handleHeaderClick}
                />
            </th>
        );
        i += 1;
    }
    return nodes;
}

// Walks buildSubColumnGroups' own output and additionally collapses any
// consecutive run of unsplit, brain-region-mergeable groups into one
// "merged-brain" run -- the same collapse renderHeaderCells' 2-row case
// already does for a plain tab (mergeableTissueTypes.has(tissueType) &&
// mergeBrainHeader), redone here because renderTissueTypeParentHeaderCells/
// renderSubtypeHeaderCells (below) replace renderHeaderCells wholesale for a
// subtype-aware tab whenever ANY tissue type in the table is actually
// split -- not just the split columns themselves -- so brain's own merge
// behavior would otherwise silently be lost table-wide the moment e.g. Skin
// gets a real subtype split. Both row-builder functions iterate this exact
// same run list, so their colSpans always agree column-for-column.
function buildSubtypeAwareDisplayRuns(subColumnGroups, mergeableTissueTypes, mergeBrainHeader) {
    const runs = [];
    let i = 0;
    while (i < subColumnGroups.length) {
        const group = subColumnGroups[i];
        if (!group.isSplit) {
            const [{ key, subtypeLabel }] = group.children;
            if (mergeableTissueTypes.has(key) && mergeBrainHeader) {
                const regionTissueTypes = [key];
                let span = 1;
                while (
                    i + span < subColumnGroups.length &&
                    !subColumnGroups[i + span].isSplit &&
                    mergeableTissueTypes.has(subColumnGroups[i + span].children[0].key)
                ) {
                    regionTissueTypes.push(subColumnGroups[i + span].children[0].key);
                    span += 1;
                }
                runs.push({ type: 'merged-brain', regionTissueTypes, span });
                i += span;
                continue;
            }
            runs.push({
                type: 'unsplit',
                key,
                subtypeLabel,
                parentTissueType: group.parentTissueType,
                span: 1,
            });
            i += 1;
            continue;
        }
        runs.push({ type: 'split', group, span: group.span });
        i += 1;
    }
    return runs;
}

// 2nd-tier header row builder for a subtype-aware tab (Autolysis Score/
// Target Tissue %) -- a sibling to renderHeaderCells above, not a branch
// inside it, so Ischemic Time's own call (which never has displayRuns)
// stays byte-for-byte unchanged. One <th> per buildSubtypeAwareDisplayRuns()
// entry:
// - 'unsplit' (a single-subtype or no-subtype tissue) renders exactly what
//   renderHeaderCells renders for a plain column today -- no `rowSpan` down
//   into the 3rd row, since every column (split or not) gets its own 3rd-row
//   cell for a uniform 3-row header (see renderSubtypeHeaderCells' own
//   tissue-name label, per explicit request that a tissue with no real
//   subtype still show one rather than the row silently skipping that
//   column). Its
//   own sort button stays right here, same as today.
// - 'merged-brain' mirrors BrainRegionHeaderCell's usual merged "Brain"
//   header (renderHeaderCells), just built from this table's own
//   subColumnGroups instead of a flat tissueTypes array.
// - 'split' renders one `colSpan` cell naming the parent tissue type --
//   label only, no sort button of its own, since sorting a merged parent by
//   "which child" would be ambiguous; sorting stays available per-subtype in
//   the 3rd row (renderSubtypeHeaderCells).
function renderTissueTypeParentHeaderCells(displayRuns, tissueTypeHrefs, columnInfo, sortState, handleHeaderClick, hoveredColumn, onHoverColumn, selectedTissueType) {
    return displayRuns.map((run) => {
        if (run.type === 'merged-brain') {
            const { regionTissueTypes, span } = run;
            return (
                <th
                    key={regionTissueTypes[0]}
                    colSpan={span > 1 ? span : undefined}
                    title="Brain"
                    className={
                        // Row-2's own light-background boundary variant, not
                        // .tissue-heatmap-subtype-group-boundary (row 3's
                        // darker, grey-background one) -- same color as this
                        // row's other 2 header classes below.
                        'tissue-heatmap-subtype-row2-boundary' +
                        (regionTissueTypes.includes(hoveredColumn) ? ' is-column-highlight' : '') +
                        (regionTissueTypes.includes(selectedTissueType) ? ' is-selected-column' : '')
                    }
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseEnter={() => onHoverColumn(regionTissueTypes[0])}
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseLeave={() => onHoverColumn(null)}>
                    <BrainRegionHeaderCell
                        regionTissueTypes={regionTissueTypes}
                        tissueTypeHrefs={tissueTypeHrefs}
                        sortState={sortState}
                        handleHeaderClick={handleHeaderClick}
                        showSort={false}
                    />
                </th>
            );
        }
        if (run.type === 'unsplit') {
            const { key } = run;
            const realTissueType = columnInfo?.[key]?.parentTissueType ?? key;
            return (
                <th
                    key={key}
                    title={formatTissueTypeTitle(realTissueType)}
                    className={
                        'tissue-heatmap-subtype-unsplit-header' +
                        (hoveredColumn === key ? ' is-column-highlight' : '') +
                        (key === selectedTissueType ? ' is-selected-column' : '')
                    }
                    style={getTissueLevelHeaderStyle(realTissueType) || undefined}
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseEnter={() => onHoverColumn(key)}
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseLeave={() => onHoverColumn(null)}>
                    <IndividualTissueTypeHeaderLabel
                        tissueType={key}
                        tissueTypeHrefs={tissueTypeHrefs}
                        sortState={sortState}
                        handleHeaderClick={handleHeaderClick}
                        columnInfo={columnInfo}
                        showSort={false}
                    />
                </th>
            );
        }
        const { group } = run;
        const firstChildKey = group.children[0].key;
        const anyChildHovered = group.children.some((c) => c.key === hoveredColumn);
        const anyChildSelected = group.children.some((c) => c.key === selectedTissueType);
        return (
            <th
                key={group.parentTissueType}
                colSpan={group.span}
                title={formatTissueTypeTitle(group.parentTissueType)}
                className={
                    'tissue-heatmap-subtype-parent-header' +
                    (anyChildHovered ? ' is-column-highlight' : '') +
                    (anyChildSelected ? ' is-selected-column' : '')
                }
                style={getTissueLevelHeaderStyle(group.parentTissueType) || undefined}>
                {tissueTypeHrefs[firstChildKey] ? (
                    <a href={tissueTypeHrefs[firstChildKey]}>{formatTissueTypeHeaderLabel(group.parentTissueType)}</a>
                ) : (
                    formatTissueTypeHeaderLabel(group.parentTissueType)
                )}
            </th>
        );
    });
}

// 3rd-tier header row builder -- one <th> per run from
// buildSubtypeAwareDisplayRuns, so the header stays a uniform 3 rows
// regardless of which columns happen to be split -- a 'split' run's
// children each get their own sortable subtype label (a real sort button,
// per explicit request -- otherwise a split tissue type's own subtype
// columns had no way to sort at all, since the 2nd-row parent header never
// had a sort control of its own either), but plain text, not a link (a
// subtype name is a value read off the parent tissue's own column, not a
// column in its own right the way a plain tissue type is, so it doesn't
// get its own Tissue Overview page to link to); a 'merged-brain' run, or an
// 'unsplit' run whose lone subtype is just the tissue's own self-titled
// placeholder (subtypeLabel === the plain tissue name -- see
// IndividualTissueTypeHeaderLabel's own comment on this same placeholder
// convention), gets a single cell labeled with the tissue's own name instead
// (per explicit request -- never a bare "n/a", and never the row silently
// having a gap under that column). An 'unsplit' run with a
// genuine single real subtype (e.g. Non Target Tissue %'s Liver, whose only
// present entry is "Fibroadipose" -- a real category, not a placeholder)
// shows that subtype's own name instead -- showing "n/a" there was
// misleading, since the cell's own detail popover always had the real
// subtype value available regardless. Every branch stays colSpan-matched to
// that same run's own 2nd-row cell so the 2 rows always align.
function renderSubtypeHeaderCells(displayRuns, sortState, handleHeaderClick, hoveredColumn, onHoverColumn, selectedTissueType, nonTargetColumnKeys = null, blankPlaceholderLabels = false, subtypeTintPercent = 42) {
    const nodes = [];
    displayRuns.forEach((run) => {
        if (run.type === 'merged-brain') {
            const { regionTissueTypes, span } = run;
            // Same arbitrary-but-stable sort key BrainRegionHeaderCell's
            // own (now-suppressed, showSort={false}) row-2 sort button
            // used -- moved down here per the same "sort arrow always
            // lives on the subtype row" request the 'unsplit' branch
            // below follows too.
            const [sortKey] = regionTissueTypes;
            nodes.push(
                <th
                    key={regionTissueTypes[0]}
                    colSpan={span > 1 ? span : undefined}
                    className={
                        'tissue-heatmap-subtype-subrow-header tissue-heatmap-subtype-group-boundary' +
                        (regionTissueTypes.includes(hoveredColumn) ? ' is-column-highlight' : '') +
                        (regionTissueTypes.includes(selectedTissueType) ? ' is-selected-column' : '')
                    }>
                    <span className="tissue-heatmap-subtype-subrow-label-text">{blankPlaceholderLabels ? null : 'Brain'}</span>
                    <SortableHeaderLabel
                        label=""
                        sortDirection={sortState?.key === sortKey ? sortState.direction : null}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={() => handleHeaderClick(sortKey)}
                    />
                </th>
            );
            return;
        }
        if (run.type === 'unsplit') {
            const { key, subtypeLabel, parentTissueType } = run;
            // A self-titled placeholder (subtype name === the plain tissue
            // name, e.g. Liver's own target_tissues entry) or a tissue with
            // no subtype at all reads as the tissue's own name (see
            // getSubtypeHeaderLabel) instead of "n/a" -- or stays blank on
            // a tab where that name would mislead (blankPlaceholderLabels).
            const headerLabel = blankPlaceholderLabels && isPlaceholderSubtypeLabel(subtypeLabel, parentTissueType)
                ? ''
                : getSubtypeHeaderLabel(subtypeLabel, parentTissueType);
            const isNonTargetColumn = Boolean(nonTargetColumnKeys?.has(key));
            nodes.push(
                <th
                    key={key}
                    className={
                        'tissue-heatmap-subtype-subrow-header tissue-heatmap-subtype-group-boundary' +
                        (isNonTargetColumn ? ' tissue-heatmap-subtype-subrow-header--non-target' : '') +
                        (hoveredColumn === key ? ' is-column-highlight' : '') +
                        (key === selectedTissueType ? ' is-selected-column' : '')
                    }
                    style={getTissueSubtypeHeaderStyle(parentTissueType, subtypeTintPercent) || undefined}>
                    <span className="tissue-heatmap-subtype-subrow-label-text" title={headerLabel || undefined}>
                        {headerLabel}
                    </span>
                    <SortableHeaderLabel
                        label=""
                        sortDirection={sortState?.key === key ? sortState.direction : null}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={() => handleHeaderClick(key)}
                    />
                </th>
            );
            return;
        }
        run.group.children.forEach(({ key, subtypeLabel }, childIndex) => {
            // Only the LAST child's own border-right actually sits at the
            // real tissue-type-group boundary -- the others are dividers
            // between sibling subtypes of the SAME tissue type, which stay
            // the plain, lighter grid line (see .tissue-heatmap-cell-group-
            // boundary/its subrow-header equivalent in _search.scss) so the
            // 2 kinds of divider read as visually distinct.
            const isLastChild = childIndex === run.group.children.length - 1;
            // A genuine multi-child split group can still carry a
            // self-titled placeholder child (see isPlaceholderSubtypeLabel)
            // -- shown as the tissue's own name with no sort control, same
            // as the 'unsplit' branch's own identical case above.
            const isRealSubtype = !isPlaceholderSubtypeLabel(subtypeLabel, run.group.parentTissueType);
            const headerLabel = blankPlaceholderLabels && !isRealSubtype
                ? ''
                : getSubtypeHeaderLabel(subtypeLabel, run.group.parentTissueType);
            // Only ever true on Target Tissue %'s own combined "Show
            // Non-Target Tissue %" view (every other tab, and that tab
            // with the toggle off, has no non-target columns at all) --
            // tints just the non-target headers so they read apart from the
            // plain grey target ones. Target headers keep the ordinary grey.
            const isNonTargetColumn = Boolean(nonTargetColumnKeys?.has(key));
            nodes.push(
                <th
                    key={key}
                    title={
                        isRealSubtype
                            ? `${formatTissueTypeTitle(run.group.parentTissueType)} - ${subtypeLabel}`
                            : formatTissueTypeTitle(run.group.parentTissueType)
                    }
                    className={
                        'tissue-heatmap-subtype-subrow-header' +
                        (isNonTargetColumn ? ' tissue-heatmap-subtype-subrow-header--non-target' : '') +
                        (isLastChild ? ' tissue-heatmap-subtype-group-boundary' : '') +
                        (hoveredColumn === key ? ' is-column-highlight' : '') +
                        (key === selectedTissueType ? ' is-selected-column' : '')
                    }
                    style={getTissueSubtypeHeaderStyle(run.group.parentTissueType, subtypeTintPercent) || undefined}
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseEnter={() => onHoverColumn(key)}
                    // eslint-disable-next-line react/jsx-no-bind
                    onMouseLeave={() => onHoverColumn(null)}>
                    <span className="tissue-heatmap-subtype-subrow-label-text" title={headerLabel || undefined}>
                        {headerLabel}
                    </span>
                    {isRealSubtype ? (
                        <SortableHeaderLabel
                            label=""
                            sortDirection={sortState?.key === key ? sortState.direction : null}
                            // eslint-disable-next-line react/jsx-no-bind
                            onClick={() => handleHeaderClick(key)}
                        />
                    ) : null}
                </th>
            );
        });
    });
    return nodes;
}

// 4th (bottom-most) header row, only rendered on Target Tissue %'s own
// combined "Show Non-Target Tissue %" view (nonTargetColumnKeys non-empty --
// every other tab/state never mixes both kinds of column, so there's
// nothing to group here). Walks `displayRuns` -- the exact same run list
// rows 2/3 (renderTissueTypeParentHeaderCells/renderSubtypeHeaderCells)
// already build off -- rather than re-deriving tissue-type-group
// boundaries from the flat tissueTypes array, so a 'merged-brain' run
// collapses into one bar here too (mirroring its own single colSpan cell
// 2 rows up), instead of one tiny bar per individual brain region. An
// 'unsplit' run is always its own single bar (no merge check against the
// previous run) -- 2 adjacent all-target tissue types still get 2 separate
// "TARGET" bars, not 1 spanning both, since this row's own bar is this
// table's ONLY remaining visual cue for where one tissue type ends now
// that the subtype row right above it reads as the same tinted color as
// its own tissue-type header rather than a plain grey/orange pair. A
// 'split' run's own children are run-length-encoded by isNonTarget only
// (never merged across a *different* run, via the `runIndex` check) since
// every child there already shares the same parent tissue type.
function renderTargetNonTargetHeaderRow(displayRuns, nonTargetColumnKeys) {
    // Defaults to "every column is TARGET" -- e.g. Target Tissue % with
    // its own "Show Non-Target Tissue %" toggle off, where the row still
    // renders (per showTargetNonTargetRow) but nothing is actually
    // non-target.
    const effectiveNonTargetColumnKeys = nonTargetColumnKeys || new Set();
    const bars = [];
    displayRuns.forEach((run, runIndex) => {
        if (run.type === 'merged-brain') {
            const isNonTarget = run.regionTissueTypes.every((key) => effectiveNonTargetColumnKeys.has(key));
            // A synthetic parent id (not a real tissue_type) -- only used
            // below to detect a real tissue-type-group boundary, and every
            // "Brain" run is already its own distinct group by construction.
            bars.push({ key: `brain-${runIndex}`, isNonTarget, span: run.span, parentTissueType: `brain-${runIndex}` });
            return;
        }
        if (run.type === 'unsplit') {
            bars.push({
                key: run.key,
                isNonTarget: effectiveNonTargetColumnKeys.has(run.key),
                span: 1,
                parentTissueType: run.parentTissueType,
            });
            return;
        }
        run.group.children.forEach(({ key }) => {
            const isNonTarget = effectiveNonTargetColumnKeys.has(key);
            const last = bars[bars.length - 1];
            if (last && last.runIndex === runIndex && last.isNonTarget === isNonTarget) {
                last.span += 1;
            } else {
                bars.push({ key, isNonTarget, span: 1, runIndex, parentTissueType: run.group.parentTissueType });
            }
        });
    });
    return bars.map((bar, i) => {
        const nextBar = bars[i + 1];
        // A real tissue-type-group boundary (2 different tissue types,
        // e.g. Brain | SKNE) reads as the SAME wide 4px gap row 3's own
        // group boundary uses directly above it, for visual continuity --
        // a flag-transition WITHIN the same tissue type (e.g. Epidermis'
        // own TARGET | Fibroadipose's own NON-TARGET, both still SKNE)
        // stays the thinner hairline (see .tissue-heatmap-target-
        // nontarget-header's own comment), since the strong color change
        // there is already an unambiguous divider on its own.
        const isRealBoundary = !!nextBar && nextBar.parentTissueType !== bar.parentTissueType;
        return (
            <th
                key={bar.key}
                colSpan={bar.span > 1 ? bar.span : undefined}
                className={
                    'tissue-heatmap-target-nontarget-header' +
                    (bar.isNonTarget
                        ? ' tissue-heatmap-target-nontarget-header--non-target'
                        : ' tissue-heatmap-target-nontarget-header--target') +
                    (isRealBoundary ? ' tissue-heatmap-target-nontarget-header--group-boundary' : '')
                }>
                {bar.isNonTarget ? 'NON-TARGET' : 'TARGET'}
            </th>
        );
    });
}

// Both/all <thead> rows, factored out so MetricHeatmapTable can render this
// exact same markup twice -- once as the real, in-flow header, once as the
// `position: fixed` "stuck" clone shown while scrolled (see
// MetricHeatmapTable's scroll-measurement effect) -- sharing the same
// `sortState`/`handleHeaderClick` closures so a sort click on either one
// updates the same state and can never let the two drift out of sync.
//
// `displayRuns`/`columnInfo` (both optional, from buildSubtypeAwareDisplayRuns/
// buildSubtypeColumnPlan) are passed only by the Autolysis Score/Target
// Tissue % tabs, and only when at least 1 tissue type in the table actually
// has multiple real subtypes (`displayRuns` is null otherwise, even for
// those 2 tabs -- see MetricHeatmapTable's own hasAnySplitColumn gate) --
// Ischemic Time never passes them, so its own header stays exactly the
// original 2-row shape.
function renderTableHeaderRows(columnGroups, tissueTypes, mergeableTissueTypes, mergeBrainHeader, tissueTypeHrefs, sortState, handleHeaderClick, hoveredColumn, onHoverColumn, selectedTissueType, displayRuns = null, columnInfo = null, nonTargetColumnKeys = null, blankPlaceholderLabels = false, showTargetNonTargetRow = false, subtypeTintPercent = 42, showDonorDetails = false, hideGroupRow = false) {
    const hasTargetNonTargetRow = !!displayRuns && showTargetNonTargetRow;
    // `hideGroupRow` (brain tables, where every column is the same germ
    // layer) drops the germ-layer group row, moving the tissue-type header
    // cells up into the 1st row in its place.
    const headerRowSpan = (displayRuns ? (hasTargetNonTargetRow ? 4 : 3) : 2) - (hideGroupRow ? 1 : 0);
    const tissueTypeHeaderCells = displayRuns
        ? renderTissueTypeParentHeaderCells(
            displayRuns,
            tissueTypeHrefs,
            columnInfo,
            sortState,
            handleHeaderClick,
            hoveredColumn,
            onHoverColumn,
            selectedTissueType
        )
        : renderHeaderCells(
            tissueTypes,
            mergeableTissueTypes,
            mergeBrainHeader,
            tissueTypeHrefs,
            sortState,
            handleHeaderClick,
            hoveredColumn,
            onHoverColumn,
            selectedTissueType,
            subtypeTintPercent
        );
    return (
        <>
            <tr className={hideGroupRow ? undefined : 'tissue-heatmap-group-row'}>
                <th className="tissue-heatmap-order-header" rowSpan={headerRowSpan} />
                <th className="tissue-heatmap-donor-header" rowSpan={headerRowSpan}>
                    <SortableHeaderLabel
                        label="Donor ID"
                        sortDirection={sortState?.key === 'donor' ? sortState.direction : null}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={() => handleHeaderClick('donor')}
                    />
                </th>
                {/* Brain tables only -- see MetricHeatmapTable's
                    donorDemographics/donorDiagnosis. */}
                {showDonorDetails ? (
                    <>
                        <DonorDemographicsHeaderCells rowSpan={headerRowSpan} />
                        <DonorSummaryHeaderCell rowSpan={headerRowSpan} />
                    </>
                ) : null}
                {hideGroupRow ? tissueTypeHeaderCells : columnGroups.map((group, i) => (
                    <th
                        key={i}
                        colSpan={group.span}
                        className={
                            'tissue-heatmap-group-label' +
                            // Marks every group EXCEPT the LAST one (not
                            // "except the first" -- an earlier version of
                            // this did that, painting the boundary shadow
                            // on the STARTING group's own left edge, which
                            // put this row's white gap on the opposite side
                            // of the real column boundary from every other
                            // row's own group-boundary convention below
                            // (their box-shadow always eats into the ENDING
                            // group's own right edge, not the next group's
                            // left edge) -- 2 gaps 4px apart but centered on
                            // opposite sides of the same real boundary read
                            // as visibly offset from each other even though
                            // neither one is actually misplaced on its own).
                            (i < columnGroups.length - 1 ? ' tissue-heatmap-group-label--boundary' : '')
                        }
                        title={group.style.label}
                        style={{
                            backgroundColor: group.style.backgroundColor,
                            color: group.style.textColor,
                        }}>
                        {group.style.label}
                    </th>
                ))}
            </tr>
            {hideGroupRow ? null : <tr>{tissueTypeHeaderCells}</tr>}
            {/* Above the subtypes, per design feedback -- which subtypes are
                target/non-target reads before the subtypes themselves. */}
            {hasTargetNonTargetRow ? (
                <tr className="tissue-heatmap-target-nontarget-row">
                    {renderTargetNonTargetHeaderRow(displayRuns, nonTargetColumnKeys)}
                </tr>
            ) : null}
            {displayRuns ? (
                <tr>
                    {renderSubtypeHeaderCells(
                        displayRuns,
                        sortState,
                        handleHeaderClick,
                        hoveredColumn,
                        onHoverColumn,
                        selectedTissueType,
                        nonTargetColumnKeys,
                        blankPlaceholderLabels,
                        subtypeTintPercent
                    )}
                </tr>
            ) : null}
        </>
    );
}

// Memoized so that clicking between tabs -- which re-renders the whole
// BrowseTissueHeatmapTable (DotRouterTab's onClick updates the page href,
// which flows back down as a new `href` prop) -- doesn't also re-render
// and repaint the two other, currently-hidden tables (all three stay
// mounted simultaneously via DotRouterTab's `cache` prop, only toggled via a
// `d-none` class). Each of these tables' props are individually stable
// (memoized upstream in BrowseTissueHeatmapTable), so shallow prop equality
// correctly bails out here instead of redoing this work for tables whose
// tab isn't even visible.
const EMPTY_MERGEABLE_TISSUE_TYPES = new Set();

// Default value extraction for sorting -- correct as-is for Ischemic Time
// and Autolysis Score (already plain numbers). Target Tissue % overrides
// this (see BrowseTissueHeatmapTable's getTargetTissuePercentageSortValue)
// since its cell values are ordered band strings (e.g. "[26-49]"), not
// numbers -- a plain numeric check on those would return null for every
// value and break sorting for that tab entirely.
const defaultGetSortValue = (value) => (typeof value === 'number' ? value : null);

// null/undefined sort values (n/a cells) always sort to the end, regardless
// of direction -- standard data-table convention, and avoids NaN-driven
// comparator inconsistency from comparing a number against null. Handles
// both numbers (Ischemic Time/Autolysis Score/etc.) and strings (e.g.
// TissueTypeView.js's Donor ID/Sex columns) so every sortable column in
// either table can share this one comparator.
export function compareSortValues(a, b, direction) {
    const aIsNull = a === null || typeof a === 'undefined';
    const bIsNull = b === null || typeof b === 'undefined';
    if (aIsNull && bIsNull) return 0;
    if (aIsNull) return 1;
    if (bIsNull) return -1;
    const cmp =
        typeof a === 'string' && typeof b === 'string'
            ? a.localeCompare(b, undefined, { numeric: true })
            : a - b;
    return direction === 'asc' ? cmp : -cmp;
}

// One clickable header label + a FontAwesome sort-direction icon -- mirrors
// shared-portal-components' HeadersRow.js (ColumnSortIconElement) exactly:
// icon-sort-up only while actually sorted ascending, icon-sort-down for
// both descending AND the default/unsorted state (that component's own
// `descend={!sortMap || descend}` treats "no sort yet" the same as
// "descending" for icon purposes) -- not a 3rd, visually distinct "neutral"
// glyph, so this table's sort buttons read as consistent with the plain
// /browse/ search-results table's own, without pulling in that component's
// heavier URL/context-driven sort machinery (architecturally mismatched
// here -- this table sorts already-fetched rows client-side, not a live
// search grid).
export function SortableHeaderLabel({ label, sortDirection, onClick }) {
    return (
        <button
            type="button"
            className={'tissue-heatmap-sort-button' + (sortDirection ? ' is-active' : '')}
            onClick={onClick}>
            <span className="tissue-heatmap-sort-label">{label}</span>
            <i
                className={
                    'icon icon-fw fas tissue-heatmap-sort-icon' +
                    ' ' +
                    (sortDirection === 'asc' ? 'icon-sort-up' : 'icon-sort-down')
                }
            />
        </button>
    );
}

const MetricHeatmapTable = React.memo(function MetricHeatmapTable({
    tissueTypes,
    // Optional `(donor, columnKey) => [{label, value}] | null` -- a cell's
    // per-aliquot values for its popover (see getDifferingAliquotEntries).
    getAliquotEntries = null,
    // Donor external_id -> donor page href, see buildDonorHrefs.
    donorHrefs = null,
    // Brain tables only, per explicit request: each donor's Age/Sex
    // (buildDonorDemographics) and a click-to-open pathology summary
    // (buildDonorBrainDiagnosis) in their own columns right after Donor ID.
    donorDemographics = null,
    donorDiagnosis = null,
    // Drops the germ-layer group row (see renderTableHeaderRows) -- the
    // brain tables' columns are all one germ layer, so it adds nothing there.
    hideGroupRow = false,
    tissueTypeHrefs,
    tissueTypeCategories,
    matrix,
    // This tab's own name (e.g. "Autolysis Score") -- shown as this table's
    // own heading (see the render below) as well as threaded down to the
    // cell detail popover (renderCellDetailPopover), which otherwise has no
    // way to say which metric its own value is.
    metricLabel,
    // Optional per-cell override of the popover's own metricLabel above --
    // only Target Tissue %'s own "Show Non-Target Tissue %" combined view
    // needs this (a non-target column sitting next to a target one should
    // say "Non Target Tissue %" in its own popover, not the tab's generic
    // "Target Tissue %" title); every other tab leaves this unset and the
    // popover falls back to the plain, always-the-same metricLabel above.
    getMetricLabel = null,
    // The same explanatory text the tab's info-circle icon used to carry on
    // the tab label itself -- now shown on this heading instead (see the
    // render below), since the reader only sees it once they're already on
    // this tab and looking at the data it explains.
    tooltip = null,
    // Rendered right next to the title itself (not the legend's own,
    // opposite-end slot) -- only Target Tissue %'s own "Show Non-Target
    // Tissue %" toggle uses this, per explicit request that it sit close
    // to the heading it actually affects rather than out by the legend.
    titleAccessory = null,
    formatValue,
    getScoreClass,
    // Rendered directly under the heading -- a FixedScoreLegend (Autolysis
    // Score/Target Tissue %'s own fixed, self-explanatory bands), a
    // SplitCellLegend (Ischemic Time's Fixed/Frozen key), a ScoreLegend
    // (Ischemic Time's data-driven quantile split, currently passed
    // null/hidden -- see that tab's own `legend={null}` below), or null for
    // no legend at all. Pass a function `({ activeScoreClass, onScoreClassClick,
    // activeSplitHalf, onSplitHalfClick }) => ReactNode` instead of a plain
    // node to make the legend clickable -- see the render below for how
    // those get threaded into a FixedScoreLegend/SplitCellLegend, and
    // renderRowCells for how the resulting activeScoreClass/activeSplitHalf
    // dim non-matching cells table-wide. A plain node (or null) still works
    // and just renders inert, same as always.
    legend = null,
    // Gates the score-band background coloring (score-0..score-4, applied
    // below) on each cell -- on by default using a neutral light->dark scale
    // (_search.scss), not the earlier green->yellow->orange->red ramp that
    // read as a status/alarm signal regardless of what the metric actually was.
    enableConditionalColor = true,
    // See renderRowCells -- which columns are eligible to have consecutive
    // equal-valued cells in the same row merged into one spanning cell.
    mergeableTissueTypes = EMPTY_MERGEABLE_TISSUE_TYPES,
    // See buildTissueMetricMatrix -- whether every row's mergeableTissueTypes
    // columns actually agree, gating the header's own "Brain" merge
    // (renderHeaderCells) the same way mergeableTissueTypes gates the body's.
    brainColumnsFullyMergeable = false,
    // Extracts a comparable value from a raw cell value for sorting -- see
    // defaultGetSortValue's comment for why Target Tissue % overrides this.
    getSortValue = defaultGetSortValue,
    // See renderRowCells' own comment -- true only for Ischemic Time (the
    // only tab with real Fixed/Frozen multiplicity; Autolysis Score/Target
    // Tissue % never have more than 1 real-valued record per cell, so this
    // would just add an empty, uninformative "Frozen: n/a" half to every
    // cell there for no reason).
    splitByPreservationType = false,
    // Optional -- { [columnKey]: { parentTissueType, subtypeLabel|null } }
    // from buildSubtypeColumnPlan, passed only by the Autolysis Score/Target
    // Tissue % tabs (null for Ischemic Time and any other plain tab). When
    // present, `tissueTypes` may contain subtype-composite keys (see
    // makeSubtypeColumnKey) instead of bare tissue_type strings -- every new
    // code path below (3rd header row, parent-vs-leaf header cells, resolved
    // popover/sort labels) gates on this being non-null, so Ischemic Time's
    // own rendering is provably untouched.
    subtypeColumnInfo = null,
    // Optional -- a Set of column keys that should read as "non-target"
    // in the 3rd header row (see renderSubtypeHeaderCells' own
    // tissue-heatmap-subtype-subrow-header--non-target class). Only Target
    // Tissue %'s own "Show Non-Target Tissue %" combined view passes this;
    // every other tab leaves it null, since they're never a mix of both
    // kinds of column in the first place.
    nonTargetColumnKeys = null,
    // Optional -- renders the 4th TARGET/NON-TARGET header row (see
    // renderTargetNonTargetHeaderRow). Only Target Tissue % passes this,
    // and only while its own "Show Non-Target Tissue %" toggle is on -- a
    // row of solid "TARGET" bars (or, on Non Target Tissue %'s own
    // standalone tab, solid "NON-TARGET" bars) explaining a distinction
    // that isn't actually mixed into the table anywhere read as redundant/
    // distracting, per explicit feedback. Only earns its place once both
    // TARGET and NON-TARGET columns are genuinely showing side by side.
    showTargetNonTargetRow = false,
    // How strongly the 3rd (subtype) header row's own official tissue color
    // is tinted toward white -- see getTissueSubtypeHeaderStyle's own
    // comment. Shared across every subtype-aware tab (Target Tissue %/
    // Non Target Tissue %/Autolysis Score, whichever is actually showing
    // this row) via the same admin-panel slider, not per-tab like the
    // score-color pickers -- it's a typographic knob, not a color choice
    // tied to any one metric's own scale.
    subtypeTintPercent = 42,
    // Optional -- leaves the 3rd header row blank (instead of repeating the
    // tissue's own name) for a tissue with no real subtype. Only Non Target
    // Tissue % passes this: there, a bare "Heart" under the HART header
    // would read as a non-target subtype named Heart, when it really means
    // that tissue has no non-target subtype at all.
    blankPlaceholderLabels = false,
}) {
    const columnGroups = useMemo(
        () => buildColumnGroups(tissueTypes, tissueTypeCategories),
        [tissueTypes, tissueTypeCategories]
    );
    const subColumnGroups = useMemo(
        () => (subtypeColumnInfo ? buildSubColumnGroups(tissueTypes, subtypeColumnInfo) : null),
        [tissueTypes, subtypeColumnInfo]
    );
    // An all-unsplit subColumnGroups (every tissue type in this table has 0
    // or 1 real subtypes) must not render a 3rd header row at all -- every
    // column would just repeat its own tissue name (see
    // renderSubtypeHeaderCells) for no reason, since nothing anywhere in
    // this table actually has a real subtype to show.
    const hasAnySplitColumn = !!subColumnGroups && subColumnGroups.some((g) => g.isSplit);
    // Re-collapses consecutive mergeable (brain-region) unsplit groups back
    // into one "Brain" run -- see buildSubtypeAwareDisplayRuns' own comment
    // for why this can't just reuse renderHeaderCells' identical logic
    // as-is: a subtype-aware tab's 2nd/3rd header rows replace
    // renderHeaderCells wholesale the moment ANY column in the table is
    // actually split, so brain's own merge behavior has to be rebuilt here
    // too, not just for the split columns themselves.
    const displayRuns = useMemo(
        () => (subColumnGroups ? buildSubtypeAwareDisplayRuns(subColumnGroups, mergeableTissueTypes, brainColumnsFullyMergeable) : null),
        [subColumnGroups, mergeableTissueTypes, brainColumnsFullyMergeable]
    );

    // null (default order, today's fixed donor-alphabetical order from
    // buildTissueMetricMatrix) or { key: 'donor' | <tissueType>, direction }.
    // Lives locally per MetricHeatmapTable instance -- each of the 4 tabs
    // renders its own instance (kept mounted simultaneously via
    // DotRouterTab's `cache` prop), so per-tab independent sort state falls
    // out naturally with no cross-tab coordination needed. Local state also
    // isn't a prop, so it doesn't affect this component's own React.memo
    // comparison above.
    const [sortState, setSortState] = useState(null);

    // Which legend swatch/half is currently "selected" as a filter -- see
    // FixedScoreLegend/SplitCellLegend's activeClassName/activeHalf and
    // renderRowCells' activeScoreClass/activeSplitHalf params. Local state,
    // same reasoning as sortState above: one independent filter per tab
    // instance, cleared for free whenever a tab remounts.
    const [activeScoreClass, setActiveScoreClass] = useState(null);
    const [activeSplitHalf, setActiveSplitHalf] = useState(null);
    // Clicking the already-active swatch/half clears the filter instead of
    // re-selecting it, so the same click toggles the filter on and off.
    const handleScoreClassClick = (className) =>
        setActiveScoreClass((prev) => (prev === className ? null : className));
    const handleSplitHalfClick = (half) =>
        setActiveSplitHalf((prev) => (prev === half ? null : half));

    // "L-shaped" hover guides -- see renderRowCells' own comment for the
    // full reasoning. `hoveredColumn` (a tissue_type) is shared by the real
    // header, the sticky-clone header (renderTableHeaderRows), and every
    // body row so the whole column stays identifiable even while scrolled/
    // stuck; `hoveredCellPosition` (`{ rowIndex, columnIndex } | null`)
    // additionally narrows that to an L instead of a cross when the hover
    // actually originates from a body cell (handleHoverBodyCell) rather
    // than the header itself (handleHoverHeaderColumn, which leaves this
    // null -- a header hover has no row to draw an L from, so it keeps
    // lighting up its whole column as before).
    const [hoveredColumn, setHoveredColumn] = useState(null);
    const [hoveredCellPosition, setHoveredCellPosition] = useState(null);
    const handleHoverHeaderColumn = (tissueType) => {
        setHoveredColumn(tissueType);
        setHoveredCellPosition(null);
    };
    const handleHoverBodyCell = (tissueType, rowIndex, columnIndex) => {
        setHoveredColumn(tissueType);
        setHoveredCellPosition({ rowIndex, columnIndex });
    };
    const handleHoverEnd = () => {
        setHoveredColumn(null);
        setHoveredCellPosition(null);
    };

    // A cell's own detail popover (renderCellDetailPopover) opens on click
    // now, per explicit request matching viz/Matrix/DataMatrix's own
    // click-to-inspect + fade-the-rest convention (see .has-selected-cell
    // below) rather than a hover-revealed one -- a hover popover meant the
    // detail view flickered open just from moving the mouse across the
    // table, with no deliberate "I want to inspect this one" action behind
    // it. `null` or `{ rect, rowIndex, columnIndex, donor, tissueType,
    // value, entries, slots, splitByPreservationType }`.
    const {
        selectedCell,
        selectCell,
        popoverRef: selectedCellPopoverRef,
        position: detailPopoverPosition,
    } = useCellDetailPopover();
    const handleCellClick = (
        targetEl, rowIndex, columnIndex, donor, tissueType, value, entries, slots, splitByPreservationType
    ) => {
        // A cell with no real data at all -- for a plain cell, `value` is
        // null; for an Ischemic Time split cell, `value` can be null while
        // `slots` still isn't (see cellSlots/splitByPreservationType), so
        // that case needs its own check: BOTH the Fixed and the Frozen slot
        // have to be empty, not just the primary `value`, before there's
        // truly nothing to show. Per explicit request, an empty cell isn't
        // clickable at all -- opening a detail popover onto an "n/a" is
        // nothing to inspect.
        const hasRealValue = splitByPreservationType
            ? Boolean(slots && slots.some((slot) => slot && slot.value !== null))
            : value !== null;
        if (!hasRealValue) return;
        selectCell(targetEl, {
            rowIndex, columnIndex, donor, tissueType, value, entries, slots, splitByPreservationType,
        });
    };

    const handleHeaderClick = (key) => {
        setSortState((prev) => {
            if (!prev || prev.key !== key) return { key, direction: 'asc' };
            if (prev.direction === 'asc') return { key, direction: 'desc' };
            return null;
        });
    };

    const displayMatrix = useMemo(() => {
        if (!sortState) return matrix;
        const { key, direction } = sortState;
        if (key === 'donor') {
            return [...matrix].sort((rowA, rowB) =>
                compareSortValues(rowA.donor, rowB.donor, direction)
            );
        }
        const columnIndex = tissueTypes.indexOf(key);
        if (columnIndex === -1) return matrix;
        return [...matrix].sort((rowA, rowB) =>
            compareSortValues(
                getSortValue(rowA.cells[columnIndex], key),
                getSortValue(rowB.cells[columnIndex], key),
                direction
            )
        );
    }, [matrix, sortState, tissueTypes, getSortValue]);

    // A sort triggered from the merged "Brain" header (only rendered when
    // brainColumnsFullyMergeable, see BrainRegionHeaderCell) sets
    // sortState.key to its first region's own tissueType (there's no single
    // tissue_type the merged column itself could use as a key) -- label it
    // "Brain" here too, matching what the user actually clicked, rather
    // than that region's own code. Doesn't apply when the header isn't
    // merged -- there, sortState.key really is that one region's own
    // column, and its own code is the accurate label.
    // A sort on a subtype sub-column (subtypeColumnInfo set) resolves through
    // it too, same reasoning as brain's "Brain" special-case above --
    // sortState.key may be a composite key (see makeSubtypeColumnKey), which
    // formatTissueTypeHeaderLabel can't parse on its own.
    const sortKeyColumnInfo = subtypeColumnInfo?.[sortState?.key];
    const sortKeyLabel =
        sortState?.key === 'donor'
            ? 'Donor ID'
            : brainColumnsFullyMergeable && mergeableTissueTypes.has(sortState?.key)
                ? 'Brain'
                : sortKeyColumnInfo
                    ? sortKeyColumnInfo.subtypeLabel
                        ? `${formatTissueTypeHeaderLabel(sortKeyColumnInfo.parentTissueType)} — ${sortKeyColumnInfo.subtypeLabel}`
                        : formatTissueTypeHeaderLabel(sortKeyColumnInfo.parentTissueType)
                    : formatTissueTypeHeaderLabel(sortState?.key);
    const orderLabel = !sortState
        ? 'Donor Distribution Order'
        : `Sorted by ${sortKeyLabel} (${sortState.direction === 'asc' ? 'ascending' : 'descending'})`;

    // JS-driven sticky header -- see _search.scss's .tissue-heatmap-sticky-header
    // comment for why `position: sticky` alone can't do this (the wrapper
    // below needs `overflow-x: auto` for the table's own horizontal scroll,
    // which per the CSS overflow spec silently traps any sticky descendant
    // to that wrapper's own -- here, unbounded and therefore
    // never-actually-scrolling -- box instead of the page). `null` (not
    // stuck) or `{ left, width, tableWidth, scrollLeft, colWidths }`.
    const wrapperRef = useRef(null);
    const tableRef = useRef(null);
    const [stickyHeader, setStickyHeader] = useState(null);

    useEffect(() => {
        let rafId = null;

        const measure = () => {
            rafId = null;
            const tableEl = tableRef.current;
            const wrapperEl = wrapperRef.current;
            if (!tableEl || !wrapperEl) {
                setStickyHeader(null);
                return;
            }
            const tableRect = tableEl.getBoundingClientRect();
            const headerEl = tableEl.querySelector('thead');
            const headerHeight = headerEl ? headerEl.getBoundingClientRect().height : 0;
            // The site's own top nav (NavigationBar.js's #top-nav) is itself
            // `position: fixed` at the `lg`+ breakpoint (_navbar.scss), so
            // without this the two fixed headers stack on top of each
            // other. Reading its live rendered bottom edge (rather than a
            // hardcoded 80px) self-adjusts for: the TestWarning banner
            // (which grows the navbar when shown), the sub-`lg` breakpoint
            // where it's not fixed at all (its rect naturally scrolls to
            // top <= 0 there, clamped to 0 below), and any future navbar
            // height change -- no separate breakpoint/banner check needed.
            const navEl = document.getElementById('top-nav');
            const navOffset = navEl ? Math.max(0, navEl.getBoundingClientRect().bottom) : 0;
            // Stuck once the real header has scrolled up to the bottom edge
            // of the (possibly fixed) top nav, un-stuck again once the
            // table's own bottom has too (no point pinning a header over a
            // table that's no longer on screen at all).
            const isStuck = tableRect.top <= navOffset && tableRect.bottom > navOffset + headerHeight;
            if (!isStuck) {
                setStickyHeader((prev) => (prev === null ? prev : null));
                return;
            }
            const wrapperRect = wrapperEl.getBoundingClientRect();
            // Width source for the clone's <colgroup> -- the header row
            // itself can have colSpan-merged cells (germ-layer group
            // labels, the "Brain" sub-group banner) that don't map to one
            // width per real column, so this reads the
            // body instead. The order-label cell is excluded (only present
            // on one row, via rowSpan, and its own width is the fixed
            // 32px column below regardless of which row carries it) --
            // whatever's left is always donor-id + one cell per tissueType,
            // possibly colSpan-merged for the same reason the header can be.
            // A colSpan cell's measured width is split evenly across the
            // columns it covers -- an approximation, but a harmless one:
            // the clone's own header re-merges those same columns back into
            // one spanning <th> (via renderTableHeaderRows below), so only
            // their *summed* width (unaffected by how it's subdivided)
            // ever actually shows.
            const firstBodyRow = tableEl.querySelector('tbody tr');
            const bodyColWidths = [];
            if (firstBodyRow) {
                Array.from(firstBodyRow.children).forEach((cell) => {
                    if (cell.classList.contains('tissue-heatmap-order-label')) return;
                    const span = cell.colSpan || 1;
                    const perColumnWidth = cell.getBoundingClientRect().width / span;
                    for (let i = 0; i < span; i += 1) bodyColWidths.push(perColumnWidth);
                });
            }
            // Measured off the real header's own order cell (always in its
            // 1st row, rowSpan-ing all of them) rather than a hardcoded 32px:
            // that's only the cell's CSS content width -- the real column
            // also carries th's own 8px left/right padding (48px in all),
            // so the hardcoded value shifted every clone column ~16px left
            // of the real column beneath it.
            const orderHeaderEl = tableEl.querySelector('thead .tissue-heatmap-order-header');
            const orderColWidth = orderHeaderEl ? orderHeaderEl.getBoundingClientRect().width : 32;
            setStickyHeader({
                top: navOffset,
                left: wrapperRect.left,
                width: wrapperRect.width,
                tableWidth: tableRect.width,
                scrollLeft: wrapperEl.scrollLeft,
                colWidths: [orderColWidth, ...bodyColWidths],
            });
        };

        const scheduleMeasure = () => {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(measure);
        };

        scheduleMeasure();
        window.addEventListener('scroll', scheduleMeasure, { passive: true });
        window.addEventListener('resize', scheduleMeasure);
        const wrapperEl = wrapperRef.current;
        // The wrapper's own horizontal scroll -- keeps the stuck clone's
        // translateX in sync so its columns stay aligned with the real
        // (currently off-screen-above) table's horizontal scroll position.
        wrapperEl?.addEventListener('scroll', scheduleMeasure, { passive: true });

        return () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            window.removeEventListener('scroll', scheduleMeasure);
            window.removeEventListener('resize', scheduleMeasure);
            wrapperEl?.removeEventListener('scroll', scheduleMeasure);
        };
    }, []);

    return (
        <>
            <div className="tissue-heatmap-metric-heading">
                {/* The rule (border-bottom, _search.scss) belongs to *this*
                    inner row specifically, not the outer
                    .tissue-heatmap-metric-heading -- that outer element's
                    own left/right padding is what indents the title/legend
                    away from the card's true edges, so a border on it
                    directly would sit at its own outer (padding-box) edge,
                    wider than the title/legend actually are. This inner
                    row has no padding of its own, so its border-bottom
                    lands exactly at the title's own left edge and the
                    legend's own right edge instead. */}
                <div className="tissue-heatmap-metric-heading-row">
                    <div className="tissue-heatmap-metric-title-group">
                        <h2 className="tissue-heatmap-metric-title">{metricLabel}</h2>
                        {titleAccessory}
                    </div>
                    {typeof legend === 'function'
                        ? legend({
                            activeScoreClass,
                            onScoreClassClick: handleScoreClassClick,
                            activeSplitHalf,
                            onSplitHalfClick: handleSplitHalfClick,
                        })
                        : legend}
                </div>
                <MetricDescriptionNote>{tooltip}</MetricDescriptionNote>
            </div>
            {stickyHeader ? (
                <div
                    className="tissue-heatmap-sticky-header"
                    style={{ top: stickyHeader.top, left: stickyHeader.left, width: stickyHeader.width }}>
                    <table
                        className={
                            'tissue-heatmap-table' +
                            (splitByPreservationType ? ' tissue-heatmap-table--wide-padding' : '')
                        }
                        style={{
                            width: stickyHeader.tableWidth,
                            transform: `translateX(${-stickyHeader.scrollLeft}px)`,
                            // Read by _search.scss to counter-translate the
                            // order/Donor ID header cells back into place, so
                            // they stay pinned left like the real table's own
                            // sticky-left column instead of scrolling away
                            // with the rest of this clone.
                            '--sticky-header-scroll-left': `${stickyHeader.scrollLeft}px`,
                        }}>
                        <colgroup>
                            {stickyHeader.colWidths.map((colWidth, i) => (
                                // eslint-disable-next-line react/no-array-index-key
                                <col key={i} style={{ width: colWidth }} />
                            ))}
                        </colgroup>
                        <thead>
                            {renderTableHeaderRows(
                                columnGroups,
                                tissueTypes,
                                mergeableTissueTypes,
                                brainColumnsFullyMergeable,
                                tissueTypeHrefs,
                                sortState,
                                handleHeaderClick,
                                hoveredColumn,
                                handleHoverHeaderColumn,
                                selectedCell?.tissueType,
                                hasAnySplitColumn ? displayRuns : null,
                                subtypeColumnInfo,
                                nonTargetColumnKeys,
                                blankPlaceholderLabels,
                                showTargetNonTargetRow,
                                subtypeTintPercent,
                                !!donorDemographics,
                                hideGroupRow
                            )}
                        </thead>
                    </table>
                </div>
            ) : null}
            <div
                className={'tissue-heatmap-table-wrap' + (selectedCell ? ' has-selected-cell' : '')}
                ref={wrapperRef}>
                <table
                    className={
                        'tissue-heatmap-table' +
                        (splitByPreservationType ? ' tissue-heatmap-table--wide-padding' : '')
                    }
                    ref={tableRef}>
                    <thead>
                        {renderTableHeaderRows(
                            columnGroups,
                            tissueTypes,
                            mergeableTissueTypes,
                            brainColumnsFullyMergeable,
                            tissueTypeHrefs,
                            sortState,
                            handleHeaderClick,
                            hoveredColumn,
                            handleHoverHeaderColumn,
                            selectedCell?.tissueType,
                            hasAnySplitColumn ? displayRuns : null,
                            subtypeColumnInfo,
                            nonTargetColumnKeys,
                            blankPlaceholderLabels,
                            showTargetNonTargetRow,
                            subtypeTintPercent,
                            !!donorDemographics,
                            hideGroupRow
                        )}
                    </thead>
                    <tbody>
                        {displayMatrix.map(({ donor, cells, cellEntries, cellSlots }, rowIndex) => (
                            <tr key={donor}>
                                {rowIndex === 0 ? (
                                    <td className="tissue-heatmap-order-label" rowSpan={displayMatrix.length}>
                                        <span>{orderLabel}</span>
                                    </td>
                                ) : null}
                                <td
                                    className={
                                        'tissue-heatmap-donor-id' +
                                        (selectedCell?.rowIndex === rowIndex ? ' is-selected-row' : '')
                                    }>
                                    <DonorIdLink donorId={donor} donorHrefs={donorHrefs} />
                                </td>
                                {donorDemographics ? (
                                    <>
                                        <DonorDemographicsCells demographics={donorDemographics[donor]} />
                                        <DonorSummaryCell donorId={donor} donorDiagnosis={donorDiagnosis} />
                                    </>
                                ) : null}
                                {renderRowCells(
                                    cells,
                                    cellEntries,
                                    cellSlots,
                                    tissueTypes,
                                    mergeableTissueTypes,
                                    brainColumnsFullyMergeable,
                                    formatValue,
                                    getScoreClass,
                                    enableConditionalColor,
                                    rowIndex,
                                    donor,
                                    hoveredColumn,
                                    hoveredCellPosition,
                                    handleHoverBodyCell,
                                    handleHoverEnd,
                                    selectedCell,
                                    handleCellClick,
                                    splitByPreservationType,
                                    activeScoreClass,
                                    activeSplitHalf,
                                    subtypeColumnInfo
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {selectedCell
                // Portaled -- see portalCellDetailPopover.
                ? portalCellDetailPopover(
                    renderCellDetailPopover({
                        donor: selectedCell.donor,
                        tissueType: selectedCell.tissueType,
                        // Resolves a subtype-composite key (see
                        // makeSubtypeColumnKey) into its real parent tissue
                        // type's own label -- null (falls back to the
                        // popover's own formatTissueTypeLabel(tissueType))
                        // for a plain, non-composite key (Ischemic Time, or
                        // any tab without subtypeColumnInfo at all).
                        // subtypeLabel is its own separate field (Subtype,
                        // per explicit request) rather than folded into this
                        // same string with an em dash -- null whenever this
                        // column has no real subtype of its own.
                        tissueLabel: subtypeColumnInfo?.[selectedCell.tissueType]
                            ? formatTissueTypeLabel(subtypeColumnInfo[selectedCell.tissueType].parentTissueType)
                            : null,
                        subtypeLabel: subtypeColumnInfo?.[selectedCell.tissueType]?.subtypeLabel ?? null,
                        metricLabel: typeof getMetricLabel === 'function'
                            ? getMetricLabel(selectedCell.tissueType)
                            : metricLabel,
                        value: selectedCell.value,
                        entries: selectedCell.entries,
                        slots: selectedCell.slots,
                        aliquotEntries: getAliquotEntries
                            ? getAliquotEntries(selectedCell.donor, selectedCell.tissueType)
                            : null,
                        splitByPreservationType: selectedCell.splitByPreservationType,
                        formatValue,
                        tissueOverviewHref: tissueTypeHrefs[selectedCell.tissueType],
                        style: detailPopoverPosition.style,
                        isFlippedUp: detailPopoverPosition.isFlippedUp,
                        isFlippedRight: detailPopoverPosition.isFlippedRight,
                    }, selectedCellPopoverRef)
                )
                : null}
        </>
    );
});

// Keeps the brain-only tabs' 5 region columns separate (no merged "Brain"
// header, no merged equal-valued cells) -- see brainAutolysisScore -- and
// drops their germ-layer group row (all 5 are Ectoderm).
const BRAIN_ONLY_TABLE_OVERRIDES = {
    mergeableTissueTypes: EMPTY_MERGEABLE_TISSUE_TYPES,
    brainColumnsFullyMergeable: false,
    hideGroupRow: true,
};

// The 2 top-level sections (HeatmapSectionTabs) -- per explicit request,
// large Data Matrix-style tabs (DataMatrixComparisonTabs' Benchmarking/
// Production) splitting the tissue-wide tables from the brain-only ones.
const HEATMAP_SECTIONS = [
    { key: 'non-brain', title: 'Non-Brain Tissues', iconCls: 'icon-lungs' },
    { key: 'brain', title: 'Brain Tissues', iconCls: 'icon-brain' },
];

const isBrainTabDotPath = (dotPath) => !!dotPath && dotPath.startsWith('.brain-');

function HeatmapSectionTabs({ activeKey, onChange }) {
    return (
        <div className="tissue-heatmap-section-tabs" role="tablist">
            {HEATMAP_SECTIONS.map(({ key, title, iconCls }) => {
                const isActive = key === activeKey;
                return (
                    <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`tissue-heatmap-section-tab tissue-heatmap-section-tab--${key}` + (isActive ? ' is-active' : '')}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={() => onChange(key)}>
                        <i className={`icon fas ${iconCls}`} aria-hidden="true" />
                        {title}
                    </button>
                );
            })}
        </div>
    );
}

export const BrowseTissueHeatmapTable = (props) => {
    // Gates the score-band cell coloring in all 4 tabs' tables -- see
    // MetricHeatmapTable's identical prop. On by default.
    const { href, session, enableConditionalColor = true } = props;
    // Every table's Donor ID links to the ProtectedDonor page for a user with
    // protected access, the plain Donor page otherwise (buildDonorHrefs).
    const { userDownloadAccess } = useUserDownloadAccess(session);
    const hasProtectedAccess = !!userDownloadAccess?.protected;
    const [loading, setLoading] = useState(true);
    const [tissueResults, setTissueResults] = useState([]);
    // The color picker is an internal dev/data-wrangling tool, not
    // something a regular viewer needs -- gated to the "admin" JWT group,
    // same check DataMatrix.js's isAdminUser uses. JWT.getUserGroups() reads
    // the already-decoded token client-side (no extra request), so this can
    // just be recomputed with `session` rather than needing its own fetch.
    const isAdminUser = useMemo(
        () => (JWT.getUserGroups() || []).includes('admin'),
        [session]
    );
    // Experimental color overrides -- see HeatmapColorPicker. Plain
    // in-memory state, not persisted anywhere: a pick only lasts for this
    // page view, and always starts back at the default (null = "use the
    // built-in scale") on every fresh page load, per explicit request.
    //
    // 4 fully independent picks, one per tab (plus Target Tissue % and Non
    // Target Tissue % additionally sharing the *same* pick where they
    // actually show the *same* scale -- see ntPaletteBaseHex below) --
    // each tab's own admin picker is responsible only for that tab, and
    // must never recolor another one, per explicit request. Each gets its
    // own custom-property namespace in _search.scss (--heatmap-target-score-,
    // --heatmap-autolysis-score-, --heatmap-ischemic-score-,
    // --heatmap-ntscore-) so there's no shared property name 2 tabs could
    // accidentally both read.
    const [targetPaletteBaseHex, setTargetPaletteBaseHex] = useState(null);
    const [autolysisPaletteBaseHex, setAutolysisPaletteBaseHex] = useState(null);
    const [ischemicPaletteBaseHex, setIschemicPaletteBaseHex] = useState(null);
    const targetPalette = useMemo(
        () => (targetPaletteBaseHex ? buildSequentialPaletteFromHex(targetPaletteBaseHex, 5) : null),
        [targetPaletteBaseHex]
    );
    const autolysisPalette = useMemo(
        () => (autolysisPaletteBaseHex ? buildSequentialPaletteFromHex(autolysisPaletteBaseHex, 4) : null),
        [autolysisPaletteBaseHex]
    );
    const ischemicPalette = useMemo(
        () => (ischemicPaletteBaseHex ? buildSequentialPaletteFromHex(ischemicPaletteBaseHex, 5) : null),
        [ischemicPaletteBaseHex]
    );
    // Non Target Tissue %'s own pick -- shared between the Non Target
    // Tissue % tab's own "Conditional color" section (its only section,
    // since it has no separate "Non-Target color" one of its own) and
    // Target Tissue %'s own "Non-Target color" section (only shown there
    // while its "Show Non-Target Tissue %" toggle is on) -- both control
    // the exact same nt-score-0..3 scale, just surfaced in 2 different
    // places (see isTargetTab/showNonTargetColorSection below), so 1 shared
    // pick for both is correct here, unlike target/autolysis/ischemic above.
    const [ntPaletteBaseHex, setNtPaletteBaseHex] = useState(null);
    // Reproduces the pick exactly (25/50/75/100% strength mixed toward
    // white, darkest = the pick itself), not run through
    // buildSequentialPaletteFromHex's own fixed lightness/saturation steps
    // (see nt-score-0..3's own comment in _search.scss for why).
    const ntScorePalette = useMemo(
        () => (ntPaletteBaseHex
            ? [0.25, 0.5, 0.75, 1].map((alpha) => {
                const bg = mixHexWithWhite(ntPaletteBaseHex, alpha);
                return { bg, text: getReadableTextColor(bg) };
            })
            : null),
        [ntPaletteBaseHex]
    );
    const handlePickTargetPaletteColor = (hex) => setTargetPaletteBaseHex(hex);
    const handleResetTargetPaletteColor = () => setTargetPaletteBaseHex(null);
    const handlePickAutolysisPaletteColor = (hex) => setAutolysisPaletteBaseHex(hex);
    const handleResetAutolysisPaletteColor = () => setAutolysisPaletteBaseHex(null);
    const handlePickIschemicPaletteColor = (hex) => setIschemicPaletteBaseHex(hex);
    const handleResetIschemicPaletteColor = () => setIschemicPaletteBaseHex(null);
    const handlePickNtPaletteColor = (hex) => setNtPaletteBaseHex(hex);
    const handleResetNtPaletteColor = () => setNtPaletteBaseHex(null);

    // How strongly the subtype header row's own tissue color is tinted
    // toward white (see getTissueSubtypeHeaderStyle) -- shared across every
    // subtype-aware tab (not per-tab like the score pickers above), since
    // it's a typographic knob, not a color tied to any one metric's own
    // scale. 42 matches this row's own original tinted default, before an
    // earlier version went un-tinted; brought back per explicit request,
    // now adjustable instead of hardcoded either way.
    const [subtypeTintPercent, setSubtypeTintPercent] = useState(42);
    // Ischemic Time's own tissue-type header tint -- same scale, but kept
    // separate from subtypeTintPercent per explicit request: that tab has
    // no subtype row, so its gear panel adjusts this instead.
    const [ischemicTissueTintPercent, setIschemicTissueTintPercent] = useState(42);

    // 'non-brain' | 'brain' -- starts on whichever section the URL hash's
    // own tab belongs to (every brain tab's dotPath starts with ".brain-"),
    // so a shared link to a brain tab opens straight into it.
    const hashDotPath = DotRouter.getDotPath(href);
    const [activeSection, setActiveSection] = useState(
        () => (isBrainTabDotPath(hashDotPath) ? 'brain' : 'non-brain')
    );
    useEffect(() => {
        if (!hashDotPath) return;
        setActiveSection(isBrainTabDotPath(hashDotPath) ? 'brain' : 'non-brain');
    }, [hashDotPath]);

    // Which tab is currently active -- same hash-based dot-path lookup
    // DotRouter itself uses internally (DotRouter.getCurrentTab), so this
    // stays in sync with clicking between tabs without needing its own
    // separate router/state. Falls back to Target Tissue % (the first,
    // default tab -- see the 4 <DotRouterTab>s below, none marked
    // `default`) when the URL hash doesn't name a tab. Drives which
    // section(s) the admin gear panel shows (see isAdminUser's JSX below).
    // Each section has its own DotRouter (see the render below), both reading
    // the same URL hash -- a hash naming the OTHER section's tab just leaves
    // this one on its own default tab, mirrored here.
    let activeTabDotPath;
    if (activeSection === 'brain') {
        activeTabDotPath = isBrainTabDotPath(hashDotPath) ? hashDotPath : '.brain-diagnosis';
    } else {
        activeTabDotPath = hashDotPath && !isBrainTabDotPath(hashDotPath) ? hashDotPath : '.target-tissue';
    }

    // Each section's last-shown tab, so switching back to a section returns
    // to it.
    const lastTabBySectionRef = useRef({});
    lastTabBySectionRef.current[activeSection] = activeTabDotPath;

    // Switching sections also puts that section's tab in the URL hash --
    // otherwise the hash kept naming the other section's tab (e.g.
    // .brain-autolysis-score after going back to Non-Brain), and returning
    // to this page via the browser's Back button reopened that section.
    const handleSectionChange = useCallback((section) => {
        setActiveSection(section);
        const dotPath = lastTabBySectionRef.current[section] ||
            (section === 'brain' ? '.brain-diagnosis' : '.target-tissue');
        navigate('#tissue-heatmap' + dotPath, { skipRequest: true, replace: true, dontScrollToTop: true });
    }, []);
    const isTargetTabActive = activeTabDotPath === '.target-tissue';
    const isNonTargetTabActive = activeTabDotPath === '.non-target-tissue';
    // The brain tabs share their tissue-wide counterpart's color scale and
    // tint setting.
    const isAutolysisTabActive = activeTabDotPath === '.autolysis-score' || activeTabDotPath === '.brain-autolysis-score';
    const isIschemicTabActive = activeTabDotPath === '.ischemic-time' || activeTabDotPath === '.brain-ischemic-time';

    // Target Tissue %'s own "Show Non-Target Tissue %" toggle -- off by
    // default (unchanged, existing Target Tissue %-only view), per-page-
    // view only (not persisted).
    const [showNonTargetInTargetTab, setShowNonTargetInTargetTab] = useState(false);

    // Each tab's own metric heading carries an info-circle icon (see
    // MetricHeatmapTable's render) that's a static-attribute react-tooltip
    // target (data-tip) -- app.js's global <ReactTooltip/> only picks up
    // nodes present at its own last build, and this component can mount
    // after that (e.g. scrolled/tabbed into view later), so it needs an
    // explicit rebuild once mounted, same as BrowseTissueVizWrapper.js's
    // germ-layer bubbles. `activeSection` in the dependency array too --
    // switching sections reveals tables (and their data-tip nodes) that
    // weren't visible at the last rebuild.
    useEffect(() => {
        ReactTooltip.rebuild();
    }, [activeSection]);

    // `session` in the dependency array so logging in/out re-fetches --
    // permission-filtered fields (e.g. protected donor data) can change
    // without `href` itself changing.
    useEffect(() => {
        setLoading(true);
        ajax.load(
            // Matches Browse by Donor/Browse by File's donor population
            // (Production study, has_released_files tag) so this table
            // doesn't list donors that don't have released files yet (e.g.
            // benchmarking-only donors) -- see donor.study/donor.tags in
            // types/tissue.py's embedded_list.
            '/search/?type=Tissue&donor.study=Production&donor.tags=has_released_files&limit=all',
            (resp) => {
                setTissueResults(resp?.['@graph'] || []);
                setLoading(false);
            },
            'GET',
            () => {
                setTissueResults([]);
                setLoading(false);
            }
        );
    }, [session]);

    // Every non-brain report's per-aliquot values (buildAliquotValuesIndex),
    // for the Autolysis Score/Target Tissue % cell popovers -- fetched once,
    // the first time either tab is shown (and again on a session change,
    // since visibility depends on it). null until loaded; a failed or empty
    // search just leaves the popovers without the breakdown.
    const [aliquotValuesIndex, setAliquotValuesIndex] = useState(null);
    const needsAliquotValues = isTargetTabActive || activeTabDotPath === '.autolysis-score';
    const aliquotValuesSessionRef = useRef(null);
    useEffect(() => {
        if (!needsAliquotValues || aliquotValuesSessionRef.current === session) return;
        const requestSession = session;
        aliquotValuesSessionRef.current = requestSession;
        // A response for an earlier session is dropped -- its visibility no
        // longer applies.
        const onResponse = (resp) => {
            if (aliquotValuesSessionRef.current !== requestSession) return;
            setAliquotValuesIndex(buildAliquotValuesIndex(resp?.['@graph'] || [], makeSubtypeColumnKey));
        };
        ajax.load(NON_BRAIN_REPORT_ALIQUOT_SEARCH_HREF, onResponse, 'GET', onResponse);
    }, [needsAliquotValues, session]);
    const getAutolysisAliquotEntries = useCallback(
        (donor, columnKey) => getDifferingAliquotEntries(aliquotValuesIndex, donor, columnKey, 'autolysis'),
        [aliquotValuesIndex]
    );
    const getTargetPercentageAliquotEntries = useCallback(
        (donor, columnKey) => getDifferingAliquotEntries(aliquotValuesIndex, donor, columnKey, 'targetPercentage'),
        [aliquotValuesIndex]
    );

    // Brain vs. everything else -- see isBrainTissueResult. The tissue-wide
    // tabs below all build from tissueResultsExcludingBrain; the 2 brain tabs
    // from brainTissueResults.
    const tissueResultsExcludingBrain = useMemo(
        () => tissueResults.filter((t) => !isBrainTissueResult(t)),
        [tissueResults]
    );
    const brainTissueResults = useMemo(
        () => tissueResults.filter(isBrainTissueResult),
        [tissueResults]
    );

    const donorHrefs = useMemo(
        () => buildDonorHrefs(tissueResults, hasProtectedAccess),
        [tissueResults, hasProtectedAccess]
    );

    const ischemicTime = useMemo(
        () => buildTissueMetricMatrix(tissueResultsExcludingBrain, getIschemicTimeValue),
        [tissueResultsExcludingBrain]
    );
    // Built from this table's own real values -- see
    // buildRangeScoreClassifier for why fixed thresholds don't work here.
    const ischemicTimeScoring = useMemo(
        () => buildRangeScoreClassifier(ischemicTime.matrix.flatMap((row) => row.cells)),
        [ischemicTime]
    );
    // Each band's own value range, for the color legend below -- unlike
    // Autolysis Score/Target Tissue %'s fixed, self-explanatory bands,
    // these boundaries are computed fresh from whatever's actually in the
    // table (see buildRangeScoreClassifier) and would otherwise be
    // opaque (a color alone doesn't say "this donor's value was between X
    // and Y hours").
    // Legend hidden for now, see the scoreLegend={null} override below;
    // kept computed so re-enabling it is just restoring that prop.
    // eslint-disable-next-line no-unused-vars
    const ischemicTimeScoreLegend = useMemo(
        () => buildScoreLegend(ischemicTimeScoring),
        [ischemicTimeScoring]
    );
    // FBRO (Fibroblast) is a cultured-cell specimen, not a pathology-report
    // subject -- it never has target_tissues/non_target_tissues/autolysis
    // data, so it's excluded from the 3 pathology-derived tabs below
    // (Autolysis Score, Target Tissue %, Non Target Tissue %) per explicit
    // request. Ischemic Time above deliberately keeps FBRO -- collection
    // timing still applies to it. Brain is already excluded too (see
    // tissueResultsExcludingBrain).
    const tissueResultsExcludingFibroblast = useMemo(
        () => tissueResultsExcludingBrain.filter((t) => getTissueInternalCodeFromFacetTerm(t?.tissue_type) !== 'FBRO'),
        [tissueResultsExcludingBrain]
    );
    // Real tissue_type hrefs/categories, derived from the RAW (pre-subtype-
    // expansion) results -- needed by buildSubtypeColumnPlan below since
    // buildTissueMetricMatrix's own internal maps, built from the *expanded*
    // results, only ever see composite subtype-column keys, never the real
    // tissue_type itself, for any split tissue type.
    const realTissueTypeHrefsAndCategories = useMemo(
        () => buildTissueTypeHrefsAndCategories(tissueResultsExcludingFibroblast),
        [tissueResultsExcludingFibroblast]
    );
    // Pre-expansion for the 2 subtype-aware tabs only -- see
    // expandTissueResultsBySubtype's own comment. Ischemic Time above
    // deliberately keeps using the raw, un-expanded `tissueResults`.
    const expandedForSubtypeTabs = useMemo(
        () => expandTissueResultsBySubtype(tissueResultsExcludingFibroblast),
        [tissueResultsExcludingFibroblast]
    );

    const autolysisScore = useMemo(
        () => buildTissueMetricMatrix(expandedForSubtypeTabs, getAutolysisScoreValue),
        [expandedForSubtypeTabs]
    );
    const autolysisSubtypePlan = useMemo(
        () => buildSubtypeColumnPlan(
            autolysisScore.tissueTypes,
            realTissueTypeHrefsAndCategories.tissueTypeHrefs,
            realTissueTypeHrefsAndCategories.tissueTypeCategories
        ),
        [autolysisScore.tissueTypes, realTissueTypeHrefsAndCategories]
    );
    // Target Tissue % gets its OWN pre-expansion (expandTissueResultsForTargetWithNonTarget),
    // not the shared expandedForSubtypeTabs Autolysis Score above also uses
    // -- showNonTargetInTargetTab needs non-target subtype columns folded
    // in right alongside the target ones, which that shared one has no
    // concept of (and Autolysis Score must stay unaffected by this toggle
    // regardless). Behaviorally identical to the old
    // expandedForSubtypeTabs-based version when the toggle is off.
    const targetWithNonTargetExpansion = useMemo(
        () => expandTissueResultsForTargetWithNonTarget(tissueResultsExcludingFibroblast, showNonTargetInTargetTab),
        [tissueResultsExcludingFibroblast, showNonTargetInTargetTab]
    );
    const targetTissuePercentage = useMemo(
        () => reorderNonTargetColumnsLast(
            buildTissueMetricMatrix(targetWithNonTargetExpansion.expanded, getCombinedTargetOrNonTargetValue),
            targetWithNonTargetExpansion.nonTargetColumnKeys
        ),
        [targetWithNonTargetExpansion]
    );
    const targetTissueSubtypePlan = useMemo(
        () => buildSubtypeColumnPlan(
            targetTissuePercentage.tissueTypes,
            realTissueTypeHrefsAndCategories.tissueTypeHrefs,
            realTissueTypeHrefsAndCategories.tissueTypeCategories
        ),
        [targetTissuePercentage.tissueTypes, realTissueTypeHrefsAndCategories]
    );
    // Dispatches per-column, off nonTargetColumnKeys -- a non-target column
    // (e.g. "Fibroadipose" sitting next to a target subtype like
    // "Epicardium" under the same tissue type) needs the Non Target Tissue
    // % tab's own orange, non-inverted scale
    // (getNonTargetTissuePercentageScoreClass), not Target Tissue %'s own
    // blue, inverted one -- the 2 band orders even share several of the same
    // literal band strings (e.g. "[11-25]"), so this can't be decided from
    // the value alone. formatValue doesn't need the same treatment: every
    // non-target value is a plain band string that already prints correctly
    // through formatTargetTissuePercentage's own "0" special case (which a
    // non-target column's value can never actually hit, since "0" isn't a
    // band NON_TARGET_TISSUE_PERCENTAGE_ORDER has).
    const getTargetOrNonTargetScoreClass = useCallback(
        (value, tissueType) => (
            targetWithNonTargetExpansion.nonTargetColumnKeys.has(tissueType)
                ? getNonTargetTissuePercentageScoreClass(value)
                : getTargetTissuePercentageScoreClass(value)
        ),
        [targetWithNonTargetExpansion.nonTargetColumnKeys]
    );
    const getTargetOrNonTargetSortValue = useCallback(
        (value, tissueType) => (
            targetWithNonTargetExpansion.nonTargetColumnKeys.has(tissueType)
                ? getNonTargetTissuePercentageSortValue(value)
                : getTargetTissuePercentageSortValue(value)
        ),
        [targetWithNonTargetExpansion.nonTargetColumnKeys]
    );

    // Non Target Tissue % gets its own separate pre-expansion (see
    // expandTissueResultsByNonTargetSubtype) rather than sharing
    // expandedForSubtypeTabs above -- that one is pivoted off
    // pathology_summary.target_tissues, an entirely different array from
    // non_target_tissues.
    const expandedForNonTargetTab = useMemo(
        () => expandTissueResultsByNonTargetSubtype(tissueResultsExcludingFibroblast),
        [tissueResultsExcludingFibroblast]
    );
    const nonTargetTissuePercentage = useMemo(
        () => buildTissueMetricMatrix(expandedForNonTargetTab, getNonTargetTissuePercentageValue),
        [expandedForNonTargetTab]
    );
    // Every one of this tab's own columns reads as "NON-TARGET" in the
    // TARGET/NON-TARGET header row (see showTargetNonTargetRow below) --
    // this whole tab has no "target" columns of its own to contrast
    // against, unlike Target Tissue %'s own combined view.
    const allNonTargetColumnKeys = useMemo(
        () => new Set(nonTargetTissuePercentage.tissueTypes),
        [nonTargetTissuePercentage.tissueTypes]
    );
    const nonTargetTissueSubtypePlan = useMemo(
        () => buildSubtypeColumnPlan(
            nonTargetTissuePercentage.tissueTypes,
            realTissueTypeHrefsAndCategories.tissueTypeHrefs,
            realTissueTypeHrefsAndCategories.tissueTypeCategories
        ),
        [nonTargetTissuePercentage.tissueTypes, realTissueTypeHrefsAndCategories]
    );

    // The 2 brain-only tabs -- just the 5 brain regions. Autolysis and
    // ischemic time are both assessed once per whole brain, so a generic
    // "Brain" record's value still fills any region without its own
    // (distributeGenericBrainValue), but the 5 regions always stay 5
    // separate columns here (BRAIN_ONLY_TABLE_OVERRIDES below) rather than
    // collapsing into one merged "Brain" column -- the whole point of these
    // tabs is to show each region.
    const brainAutolysisScore = useMemo(
        () => buildTissueMetricMatrix(brainTissueResults, getAutolysisScoreValue, true),
        [brainTissueResults]
    );
    const brainIschemicTime = useMemo(
        () => buildTissueMetricMatrix(brainTissueResults, getIschemicTimeValue, true),
        [brainTissueResults]
    );
    // Age/Sex and the click-to-open pathology summary every brain table
    // shows next to Donor ID (MetricHeatmapTable's donorDemographics/
    // donorDiagnosis). Diagnosis reads off ALL results, not just
    // brainTissueResults -- the pathology report can sit on any of a
    // donor's Tissue records, same as BrowseBrainPathologyTable.js's tabs.
    const brainDonorDemographics = useMemo(
        () => buildDonorDemographics(brainTissueResults),
        [brainTissueResults]
    );
    const brainDonorDiagnosis = useMemo(
        () => buildDonorBrainDiagnosis(tissueResults),
        [tissueResults]
    );
    // Its own data-driven bands, from just the brain values -- see
    // buildRangeScoreClassifier.
    const brainIschemicTimeScoring = useMemo(
        () => buildRangeScoreClassifier(brainIschemicTime.matrix.flatMap((row) => row.cells)),
        [brainIschemicTime]
    );

    // Applied as CSS custom properties on the whole card -- _search.scss's
    // .score-0..4/nt-score-0..3 rules read these with a
    // `var(--x, <hardcoded-default>)` fallback, so leaving any one palette
    // unset (no override picked for that tab) reproduces that scale's own
    // built-in default unchanged. All 4 are fully independent picks (see
    // targetPaletteBaseHex etc. above), each on its own custom-property
    // namespace, so this object only ever carries the properties for
    // whichever tab(s) actually have a pick active.
    const paletteStyle = (targetPalette || autolysisPalette || ischemicPalette || ntScorePalette)
        ? {}
        : undefined;
    if (targetPalette) {
        targetPalette.forEach(({ bg, text }, i) => {
            paletteStyle[`--heatmap-target-score-${i}-bg`] = bg;
            paletteStyle[`--heatmap-target-score-${i}-text`] = text;
        });
    }
    if (autolysisPalette) {
        autolysisPalette.forEach(({ bg, text }, i) => {
            paletteStyle[`--heatmap-autolysis-score-${i}-bg`] = bg;
            paletteStyle[`--heatmap-autolysis-score-${i}-text`] = text;
        });
    }
    if (ischemicPalette) {
        ischemicPalette.forEach(({ bg, text }, i) => {
            paletteStyle[`--heatmap-ischemic-score-${i}-bg`] = bg;
            paletteStyle[`--heatmap-ischemic-score-${i}-text`] = text;
        });
    }
    if (ntScorePalette) {
        ntScorePalette.forEach(({ bg, text }, i) => {
            paletteStyle[`--heatmap-ntscore-${i}-bg`] = bg;
            paletteStyle[`--heatmap-ntscore-${i}-text`] = text;
        });
    }

    // Re-binds the shared HeatmapAdminSettings panel's "Conditional color"
    // section to whichever tab is actually active (see activeTabDotPath
    // above), so it only ever edits that one tab's own scale. Non Target
    // Tissue % has no separate "Non-Target color" section of its own (there's
    // nothing else visible on that tab to separate it from), so its own
    // pick surfaces here, under "Conditional color", instead.
    let activeBaseHex, activePickColor, activeResetColor, activeDefaultHex;
    if (isNonTargetTabActive) {
        activeBaseHex = ntPaletteBaseHex;
        activePickColor = handlePickNtPaletteColor;
        activeResetColor = handleResetNtPaletteColor;
        activeDefaultHex = '#C06755';
    } else if (isAutolysisTabActive) {
        activeBaseHex = autolysisPaletteBaseHex;
        activePickColor = handlePickAutolysisPaletteColor;
        activeResetColor = handleResetAutolysisPaletteColor;
        activeDefaultHex = '#B36176';
    } else if (isIschemicTabActive) {
        activeBaseHex = ischemicPaletteBaseHex;
        activePickColor = handlePickIschemicPaletteColor;
        activeResetColor = handleResetIschemicPaletteColor;
        activeDefaultHex = '#414595';
    } else {
        // Target Tissue % (isTargetTabActive), and the initial-render
        // fallback before activeTabDotPath resolves to a real tab.
        activeBaseHex = targetPaletteBaseHex;
        activePickColor = handlePickTargetPaletteColor;
        activeResetColor = handleResetTargetPaletteColor;
        activeDefaultHex = '#4DCFFF';
    }
    // The extra "Non-Target color" section only makes sense where 2 scales
    // are ever visible together -- Target Tissue %'s own toggle.
    const showNonTargetSection = isTargetTabActive && showNonTargetInTargetTab;

    return (
        <div className="tissue-heatmap-card" style={paletteStyle}>
            <HeatmapSectionTabs activeKey={activeSection} onChange={handleSectionChange} />
            {/* Positioning context for the admin gear (.tissue-heatmap-toolbar),
                which sits at the right end of the active section's own sub-tab
                row rather than over the section tabs above. */}
            <div className="tissue-heatmap-section-body">
                {isAdminUser ? (
                    <div className="tissue-heatmap-toolbar">
                        <HeatmapAdminSettings
                            baseHex={activeBaseHex}
                            // eslint-disable-next-line react/jsx-no-bind
                            onPickColor={activePickColor}
                            // eslint-disable-next-line react/jsx-no-bind
                            onResetColor={activeResetColor}
                            defaultHex={activeDefaultHex}
                            showNonTargetSection={showNonTargetSection}
                            ntBaseHex={ntPaletteBaseHex}
                            // eslint-disable-next-line react/jsx-no-bind
                            onPickNtColor={handlePickNtPaletteColor}
                            // eslint-disable-next-line react/jsx-no-bind
                            onResetNtColor={handleResetNtPaletteColor}
                            tintLabel={isIschemicTabActive ? 'Tissue tint' : 'Subtype tint'}
                            tintPercent={isIschemicTabActive ? ischemicTissueTintPercent : subtypeTintPercent}
                            // eslint-disable-next-line react/jsx-no-bind
                            onTintChange={isIschemicTabActive ? setIschemicTissueTintPercent : setSubtypeTintPercent}
                        />
                    </div>
                ) : null}
                {/* Both sections stay mounted (toggled via d-none), same
                    already-loaded-data reasoning as each tab's own `cache`. */}
                <div className={activeSection === 'non-brain' ? '' : 'd-none'}>
                    <DotRouter
                        href={href}
                        navClassName="tissue-heatmap-tabs"
                        contentsClassName=""
                        isActive={true}
                        prependDotPath="tissue-heatmap"
                        elementID="tissue-heatmap-router">
                        {/* A single flat array, not individual JSX-expression
                            siblings -- DotRouter's own getCurrentTab (node_modules'
                            DotRouter.js) indexes `this.props.children` directly by
                            position with no flattening, so if any one sibling slot
                            here evaluated to something other than a single valid
                            element (a raw `null`, or a nested array), that slot
                            would stay exactly that shape inside `props.children` --
                            `currChild.props` then throws on the null, or on the
                            array (arrays have no `.props`) -- instead of just being
                            skipped. Building the whole set as 1 flat array keeps
                            every entry a real element (same for the Brain section's
                            own DotRouter below). */}
                        {[
                        <DotRouterTab
                            key="target-tissue"
                            dotPath=".target-tissue"
                            tabTitle="Target Tissue %"
                            arrowTabs={false}
                            cache={true}
                            default>
                            {loading ? (
                                <div className="tissue-heatmap-loading">
                                    <i className="icon icon-circle-notch icon-spin fas" />
                                </div>
                            ) : (
                                <MetricHeatmapTable
                                    {...targetTissuePercentage}
                                    tissueTypeHrefs={targetTissueSubtypePlan.fixedTissueTypeHrefs}
                                    tissueTypeCategories={targetTissueSubtypePlan.fixedTissueTypeCategories}
                                    subtypeColumnInfo={targetTissueSubtypePlan.columnInfo}
                                    getAliquotEntries={getTargetPercentageAliquotEntries}
                                    subtypeTintPercent={subtypeTintPercent}
                                    nonTargetColumnKeys={targetWithNonTargetExpansion.nonTargetColumnKeys}
                                    // Only while the toggle is on -- with it off,
                                    // every column is Target Tissue % alone, and a
                                    // row of solid "TARGET" bars explaining a
                                    // distinction that isn't actually on the table
                                    // anywhere read as redundant/distracting, per
                                    // explicit feedback. Only useful once both
                                    // TARGET and NON-TARGET columns are actually
                                    // showing side by side.
                                    showTargetNonTargetRow={showNonTargetInTargetTab}
                                    // Reflects the toggle right in the heading itself --
                                    // not just the row of cells below it -- so it's
                                    // clear at a glance that non-target data is folded
                                    // in, even before noticing the extra orange columns.
                                    metricLabel={
                                        showNonTargetInTargetTab
                                            ? 'Target & Non-Target Tissue %'
                                            : 'Target Tissue %'
                                    }
                                    // eslint-disable-next-line react/jsx-no-bind
                                    getMetricLabel={(tissueType) => (
                                        targetWithNonTargetExpansion.nonTargetColumnKeys.has(tissueType)
                                            ? 'Non Target Tissue %'
                                            : 'Target Tissue %'
                                    )}
                                    tooltip="Percentage range observed of the sample that matches the target tissue subtype. The summary table below shows the highest value across all aliquots of the tissue."
                                    titleAccessory={(
                                        <NonTargetTissueToggle
                                            checked={showNonTargetInTargetTab}
                                            // eslint-disable-next-line react/jsx-no-bind
                                            onChange={setShowNonTargetInTargetTab}
                                        />
                                    )}
                                    formatValue={formatTargetTissuePercentage}
                                    getScoreClass={getTargetOrNonTargetScoreClass}
                                    getSortValue={getTargetOrNonTargetSortValue}
                                    // eslint-disable-next-line react/jsx-no-bind
                                    legend={({ activeScoreClass, onScoreClassClick }) => (
                                        <div className="tissue-heatmap-dual-legend">
                                            <FixedScoreLegend
                                                entries={TARGET_TISSUE_PERCENTAGE_LEGEND_ENTRIES}
                                                leftCaption="Target Tissue %"
                                                activeClassName={activeScoreClass}
                                                onEntryClick={onScoreClassClick}
                                            />
                                            {/* Only shown once there's actually a 2nd
                                                (orange) scale on the table to explain --
                                                with the toggle off every cell is Target
                                                Tissue %'s own blue scale alone, so a 2nd,
                                                always-present legend row would explain a
                                                color nothing on the table was using. */}
                                            {showNonTargetInTargetTab ? (
                                                <FixedScoreLegend
                                                    entries={NON_TARGET_TISSUE_PERCENTAGE_LEGEND_ENTRIES}
                                                    leftCaption="Non Target Tissue %"
                                                    activeClassName={activeScoreClass}
                                                    onEntryClick={onScoreClassClick}
                                                />
                                            ) : null}
                                        </div>
                                    )}
                                    enableConditionalColor={enableConditionalColor}
                                    donorHrefs={donorHrefs}
                                />
                            )}
                        </DotRouterTab>,
                        <DotRouterTab
                            key="non-target-tissue"
                            dotPath=".non-target-tissue"
                            tabTitle="Non Target Tissue %"
                            arrowTabs={false}
                            cache={true}>
                            {loading ? (
                                <div className="tissue-heatmap-loading">
                                    <i className="icon icon-circle-notch icon-spin fas" />
                                </div>
                            ) : (
                                <MetricHeatmapTable
                                    {...nonTargetTissuePercentage}
                                    tissueTypeHrefs={nonTargetTissueSubtypePlan.fixedTissueTypeHrefs}
                                    tissueTypeCategories={nonTargetTissueSubtypePlan.fixedTissueTypeCategories}
                                    subtypeColumnInfo={nonTargetTissueSubtypePlan.columnInfo}
                                    subtypeTintPercent={subtypeTintPercent}
                                    nonTargetColumnKeys={allNonTargetColumnKeys}
                                    // Never shown -- every column on this standalone
                                    // tab is already NON-TARGET alone (never TARGET
                                    // too), so labeling every one of them "NON-TARGET"
                                    // explains a distinction that isn't actually
                                    // visible here, same reasoning as Target Tissue
                                    // %'s own toggle-gated row above.
                                    blankPlaceholderLabels
                                    metricLabel="Non Target Tissue %"
                                    tooltip="Percentage range of the sample that was NOT the target tissue subtype"
                                    formatValue={formatNonTargetTissuePercentage}
                                    getScoreClass={getNonTargetTissuePercentageScoreClass}
                                    getSortValue={getNonTargetTissuePercentageSortValue}
                                    // eslint-disable-next-line react/jsx-no-bind
                                    legend={({ activeScoreClass, onScoreClassClick }) => (
                                        <FixedScoreLegend
                                            entries={NON_TARGET_TISSUE_PERCENTAGE_LEGEND_ENTRIES}
                                            activeClassName={activeScoreClass}
                                            onEntryClick={onScoreClassClick}
                                        />
                                    )}
                                    enableConditionalColor={enableConditionalColor}
                                    donorHrefs={donorHrefs}
                                />
                            )}
                        </DotRouterTab>,
                        <DotRouterTab
                            key="autolysis-score"
                            dotPath=".autolysis-score"
                            tabTitle="Autolysis Score"
                            arrowTabs={false}
                            cache={true}
                            contentsClassName="tissue-heatmap-autolysis-tab">
                            {loading ? (
                                <div className="tissue-heatmap-loading">
                                    <i className="icon icon-circle-notch icon-spin fas" />
                                </div>
                            ) : (
                                <MetricHeatmapTable
                                    {...autolysisScore}
                                    tissueTypeHrefs={autolysisSubtypePlan.fixedTissueTypeHrefs}
                                    tissueTypeCategories={autolysisSubtypePlan.fixedTissueTypeCategories}
                                    subtypeColumnInfo={autolysisSubtypePlan.columnInfo}
                                    getAliquotEntries={getAutolysisAliquotEntries}
                                    subtypeTintPercent={subtypeTintPercent}
                                    metricLabel="Autolysis Score"
                                    tooltip="Autolysis is the breakdown of cells and tissue by their own enzymes after death. It increases with time before preservation and can affect tissue morphology and molecular quality."
                                    formatValue={formatAutolysisScore}
                                    getScoreClass={getAutolysisScoreClass}
                                    // eslint-disable-next-line react/jsx-no-bind
                                    legend={({ activeScoreClass, onScoreClassClick }) => (
                                        <FixedScoreLegend
                                            entries={AUTOLYSIS_SCORE_LEGEND_ENTRIES}
                                            leftCaption="Minimal"
                                            rightCaption="Severe"
                                            activeClassName={activeScoreClass}
                                            onEntryClick={onScoreClassClick}
                                        />
                                    )}
                                    enableConditionalColor={enableConditionalColor}
                                    donorHrefs={donorHrefs}
                                />
                            )}
                        </DotRouterTab>,
                        <DotRouterTab
                            key="ischemic-time"
                            dotPath=".ischemic-time"
                            tabTitle="Ischemic Time (hr)"
                            arrowTabs={false}
                            cache={true}
                            contentsClassName="tissue-heatmap-ischemic-tab">
                            {loading ? (
                                <div className="tissue-heatmap-loading">
                                    <i className="icon icon-circle-notch icon-spin fas" />
                                </div>
                            ) : (
                                <MetricHeatmapTable
                                    {...ischemicTime}
                                    metricLabel="Ischemic Time (hr)"
                                    tooltip="Time interval between death, presumed death, or cross-clamp application and beginning of tissue collection (hours)"
                                    formatValue={formatIschemicTime}
                                    getScoreClass={ischemicTimeScoring.classify}
                                    // The severity-scale legend (ScoreLegend) is
                                    // hidden for now -- ischemicTimeScoreLegend is
                                    // still computed above and
                                    // ScoreLegend/buildScoreLegend stay in place so
                                    // it can come back by rendering both here
                                    // (legend={() => <>
                                    //     <ScoreLegend entries={ischemicTimeScoreLegend} />
                                    //     <SplitCellLegend />
                                    // </>}). SplitCellLegend itself stays on, though
                                    // -- unlike the severity scale, it's not
                                    // data-driven and explains this tab's own
                                    // Fixed/Frozen split cells regardless. Its
                                    // Fixed/Frozen halves double as a filter (see
                                    // SplitCellLegend/renderRowCells' activeSplitHalf),
                                    // wired here via MetricHeatmapTable's own render-prop
                                    // legend call.
                                    // eslint-disable-next-line react/jsx-no-bind
                                    legend={({ activeSplitHalf, onSplitHalfClick }) => (
                                        <SplitCellLegend activeHalf={activeSplitHalf} onHalfClick={onSplitHalfClick} />
                                    )}
                                    enableConditionalColor={enableConditionalColor}
                                    donorHrefs={donorHrefs}
                                    // Drives this tab's tissue-type header tint (its
                                    // only header row -- see renderHeaderCells).
                                    subtypeTintPercent={ischemicTissueTintPercent}
                                    splitByPreservationType
                                />
                            )}
                        </DotRouterTab>,
                        ]}
                    </DotRouter>
                </div>
                <div className={'tissue-heatmap-brain-section' + (activeSection === 'brain' ? '' : ' d-none')}>
                    <DotRouter
                        href={href}
                        navClassName="tissue-heatmap-tabs tissue-heatmap-tabs--brain"
                        contentsClassName=""
                        isActive={true}
                        prependDotPath="tissue-heatmap"
                        elementID="tissue-heatmap-brain-router">
                        {[
                        /* Brain-specific pathology data -- see brain_pathology_report.json.
                            Grouped into 3 tabs by kind (present/absent findings,
                            numeric/ordinal staging scores, free-text diagnosis/notes)
                            rather than 1 tab per field (~20+ of them), per explicit
                            request. A 4th, per-subregion presence/autolysis-score
                            tab was tried and dropped -- that data (BrainPathologyReport's
                            own brain_subregions array) turned out to mostly duplicate
                            what the existing Autolysis Score tab (tissue_type-axis,
                            below) already shows, just at finer per-subregion
                            resolution, and wasn't distinct enough to earn its own
                            tab. All 3 read directly off the same raw `tissueResults`
                            this component already fetched -- none needs the FBRO
                            exclusion, subtype expansion, or brain-region distribution
                            the other 4 tabs' tissue_type-axis matrices do, since
                            these 3 tables pivot on donor x finding/score/diagnosis
                            category instead (see BrowseBrainPathologyTable.js). */
                            <DotRouterTab
                                key="brain-diagnosis"
                                dotPath=".brain-diagnosis"
                                default
                                tabTitle="Diagnosis Summary"
                                arrowTabs={false}
                                cache={true}>
                                {loading ? (
                                    <div className="tissue-heatmap-loading">
                                        <i className="icon icon-circle-notch icon-spin fas" />
                                    </div>
                                ) : (
                                    <BrainDiagnosisTable tissueResults={tissueResults} donorHrefs={donorHrefs} />
                                )}
                            </DotRouterTab>,
                            <DotRouterTab
                                key="brain-findings"
                                dotPath=".brain-findings"
                                tabTitle="Neuropathology Findings"
                                arrowTabs={false}
                                cache={true}>
                                {loading ? (
                                    <div className="tissue-heatmap-loading">
                                        <i className="icon icon-circle-notch icon-spin fas" />
                                    </div>
                                ) : (
                                    <BrainFindingsTable tissueResults={tissueResults} donorHrefs={donorHrefs} />
                                )}
                            </DotRouterTab>,
                            <DotRouterTab
                                key="brain-staging"
                                dotPath=".brain-staging"
                                tabTitle="Neuropathology Staging"
                                arrowTabs={false}
                                cache={true}>
                                {loading ? (
                                    <div className="tissue-heatmap-loading">
                                        <i className="icon icon-circle-notch icon-spin fas" />
                                    </div>
                                ) : (
                                    <BrainStagingTable tissueResults={tissueResults} donorHrefs={donorHrefs} />
                                )}
                            </DotRouterTab>,
                            <DotRouterTab
                                key="brain-autolysis-score"
                                dotPath=".brain-autolysis-score"
                                tabTitle="Autolysis Score"
                                arrowTabs={false}
                                cache={true}
                                contentsClassName="tissue-heatmap-autolysis-tab">
                                {loading ? (
                                    <div className="tissue-heatmap-loading">
                                        <i className="icon icon-circle-notch icon-spin fas" />
                                    </div>
                                ) : (
                                    <MetricHeatmapTable
                                        {...brainAutolysisScore}
                                        {...BRAIN_ONLY_TABLE_OVERRIDES}
                                        donorDemographics={brainDonorDemographics}
                                        donorDiagnosis={brainDonorDiagnosis}
                                        subtypeTintPercent={subtypeTintPercent}
                                        metricLabel="Brain Autolysis Score"
                                        tooltip="Autolysis is the breakdown of cells and tissue by their own enzymes after death. It increases with time before preservation and can affect tissue morphology and molecular quality."
                                        formatValue={formatAutolysisScore}
                                        getScoreClass={getAutolysisScoreClass}
                                        // eslint-disable-next-line react/jsx-no-bind
                                        legend={({ activeScoreClass, onScoreClassClick }) => (
                                            <FixedScoreLegend
                                                entries={AUTOLYSIS_SCORE_LEGEND_ENTRIES}
                                                leftCaption="Minimal"
                                                rightCaption="Severe"
                                                activeClassName={activeScoreClass}
                                                onEntryClick={onScoreClassClick}
                                            />
                                        )}
                                        enableConditionalColor={enableConditionalColor}
                                        donorHrefs={donorHrefs}
                                    />
                                )}
                            </DotRouterTab>,
                            <DotRouterTab
                                key="brain-ischemic-time"
                                dotPath=".brain-ischemic-time"
                                tabTitle="Ischemic Time (hr)"
                                arrowTabs={false}
                                cache={true}
                                contentsClassName="tissue-heatmap-ischemic-tab">
                                {loading ? (
                                    <div className="tissue-heatmap-loading">
                                        <i className="icon icon-circle-notch icon-spin fas" />
                                    </div>
                                ) : (
                                    <MetricHeatmapTable
                                        {...brainIschemicTime}
                                        {...BRAIN_ONLY_TABLE_OVERRIDES}
                                        donorDemographics={brainDonorDemographics}
                                        donorDiagnosis={brainDonorDiagnosis}
                                        metricLabel="Brain Ischemic Time (hr)"
                                        tooltip="Time interval between death, presumed death, or cross-clamp application and beginning of brain collection (hours)"
                                        formatValue={formatIschemicTime}
                                        getScoreClass={brainIschemicTimeScoring.classify}
                                        // eslint-disable-next-line react/jsx-no-bind
                                        legend={({ activeSplitHalf, onSplitHalfClick }) => (
                                            <SplitCellLegend activeHalf={activeSplitHalf} onHalfClick={onSplitHalfClick} />
                                        )}
                                        enableConditionalColor={enableConditionalColor}
                                        donorHrefs={donorHrefs}
                                        subtypeTintPercent={ischemicTissueTintPercent}
                                        splitByPreservationType
                                    />
                                )}
                            </DotRouterTab>,
                        ]}
                    </DotRouter>
                </div>
            </div>
        </div>
    );
};
