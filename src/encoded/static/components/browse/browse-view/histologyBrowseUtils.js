/**
 * Pure helpers for the Tissue Histology browse page. Kept free of React and
 * network code so they can be unit tested.
 */

// Embedded path from a HistologyImage to its tissue (see types/histology_image.py)
export const SAMPLE_SOURCE_PATH = 'pathology_reports.tissue_samples.sample_sources';

export const HISTOLOGY_FIELDS = {
    sampleId: 'pathology_reports.tissue_samples.external_id',
    tissue: `${SAMPLE_SOURCE_PATH}.tissue_type`,
    donor: `${SAMPLE_SOURCE_PATH}.donor.display_title`,
    donorAge: `${SAMPLE_SOURCE_PATH}.donor.age`,
    donorSex: `${SAMPLE_SOURCE_PATH}.donor.sex`,
    findings: 'pathology_reports.pathologic_findings_present',
    brainDiagnosis: 'pathology_reports.final_neuropathological_diagnosis',
    notes: 'pathology_reports.additional_notes',
    outcome: 'pathology_reports.outcome',
    unacceptableDescription: 'pathology_reports.unacceptable_description',
    fileSize: 'file_size',
};

const REPORT_PREFIX = 'pathology_reports.';

// The same tissue and donor fields, as seen from a PathologyReport
export const REPORT_FACET_FIELDS = {
    tissue: 'tissue_samples.sample_sources.tissue_type',
    donor: 'tissue_samples.sample_sources.donor.display_title',
};

// Same age intervals as the donor browse page and the Donor Age facet
export const HISTOLOGY_AGE_GROUPS = [
    { label: '18-30', min: 18, max: 30 },
    { label: '31-55', min: 31, max: 55 },
    { label: '56-65', min: 56, max: 65 },
    { label: '66-75', min: 66, max: 75 },
    { label: '76-85', min: 76, max: 85 },
    { label: '86+', min: 86, max: Infinity },
];

// Query params that describe the request rather than filter the results
const NON_FILTER_PARAMS = new Set([
    'type',
    'limit',
    'from',
    'sort',
    'q',
    'field',
    'additional_facet',
    'skip_default_facets',
]);

/**
 * Translates the histology image browse query into a PathologyReport search
 * query, so report counts follow the same filters. Filters on report fields
 * (including tissue and donor, which images reach through their report) keep
 * their meaning once the `pathology_reports.` prefix is removed. Filters on
 * the image file itself (size, access, file status) have no report
 * equivalent and are dropped.
 * @param {Object} imageQuery parsed query of the histology browse href
 * @returns {Object} query for /search/ with type=PathologyReport
 */
export function buildReportSearchQuery(imageQuery = {}) {
    const reportQuery = {};
    Object.entries(imageQuery).forEach(([key, value]) => {
        if (NON_FILTER_PARAMS.has(key) || !key.startsWith(REPORT_PREFIX)) {
            return;
        }
        reportQuery[key.slice(REPORT_PREFIX.length)] = value;
    });
    return {
        ...reportQuery,
        type: 'PathologyReport',
        limit: 0,
        skip_default_facets: 'true',
        additional_facet: [REPORT_FACET_FIELDS.tissue, REPORT_FACET_FIELDS.donor],
    };
}

/**
 * Selected terms of a field, split into included and excluded (`field!`)
 * @param {Object[]} filters `context.filters` from a search response
 * @param {string} field facet field
 * @returns {{ include: string[], exclude: string[] }}
 */
export function getSelectedTerms(filters = [], field) {
    const include = [];
    const exclude = [];
    filters.forEach(({ field: filterField, term }) => {
        if (filterField === field) include.push(term);
        if (filterField === field + '!') exclude.push(term);
    });
    return { include, exclude };
}

/**
 * Document counts per term for one terms facet. Search facets ignore filters
 * on their own field (so the other choices stay visible), which means the raw
 * terms over-count when that field is filtered. This keeps only the terms
 * that actually match the current filters.
 * @param {Object} searchResponse search response with `facets` and `filters`
 * @param {string} field facet field
 * @returns {Object<string, number>} term -> count, only terms with matches
 */
export function getMatchingTermCounts(searchResponse, field) {
    const { facets = [], filters = [] } = searchResponse || {};
    const facet = facets.find((f) => f.field === field);
    // A grouped facet (Tissue, grouped by category) lists its groups in `terms`
    // and keeps the flat term list in `original_terms`
    const terms = facet?.has_group_by
        ? facet.original_terms || facet.terms
        : facet?.terms;
    if (!Array.isArray(terms)) return {};
    const { include, exclude } = getSelectedTerms(filters, field);
    const counts = {};
    terms.forEach(({ key, doc_count: count }) => {
        if (!count) return;
        if (include.length > 0 && !include.includes(key)) return;
        if (exclude.includes(key)) return;
        counts[key] = count;
    });
    return counts;
}

/**
 * Number of distinct terms of a field among the current results
 * @param {Object} searchResponse search response with `facets` and `filters`
 * @param {string} field facet field
 * @returns {number}
 */
export function countMatchingTerms(searchResponse, field) {
    return Object.keys(getMatchingTermCounts(searchResponse, field)).length;
}

/**
 * Sum of a numeric field from its stats facet, e.g. total file size
 * @param {Object} searchResponse search response with `facets`
 * @param {string} field facet field with `aggregation_type: stats`
 * @returns {number|null}
 */
export function getStatsFacetSum(searchResponse, field) {
    const facet = (searchResponse?.facets || []).find((f) => f.field === field);
    return typeof facet?.sum === 'number' ? facet.sum : null;
}

/**
 * Bars for the Tissue View chart: slides and reports per term of the chosen
 * X axis, sorted by total count (largest first) then name
 * @param {Object<string, number>} slideCounts term -> slide count
 * @param {Object<string, number>} reportCounts term -> report count
 * @returns {{ group: string, slides: number, reports: number }[]}
 */
export function buildSampleTypeChartData(slideCounts = {}, reportCounts = {}) {
    const groups = new Set([
        ...Object.keys(slideCounts),
        ...Object.keys(reportCounts),
    ]);
    return [...groups]
        .map((group) => {return {
            group,
            slides: slideCounts[group] || 0,
            reports: reportCounts[group] || 0,
        };})
        .sort(
            (a, b) =>
                b.slides + b.reports - (a.slides + a.reports) ||
                a.group.localeCompare(b.group)
        );
}

/**
 * Embedded report, tissue sample, tissue and donor of a histology image search
 * result. Each image links to one report, and each report to one non-brain
 * sample (brain reports can list several samples of one tissue).
 * @param {Object} result HistologyImage search result
 * @returns {Object}
 */
export function getSlideDetails(result = {}) {
    const report = result.pathology_reports?.[0] || {};
    const sample = report.tissue_samples?.[0] || {};
    const tissue = sample.sample_sources?.[0] || {};
    const donor = tissue.donor || {};
    return {
        uuid: result.uuid,
        atId: result['@id'],
        // Download link of the original (SVS) slide
        href: result.href || null,
        // Tiled TIFF the slide viewer reads, see `tiled_image_url` in schemas/histology_image.json
        tiledImageUrl: result.tiled_image_url || null,
        reportAtId: report['@id'] || null,
        tissueAtId: tissue['@id'] || null,
        sampleId: sample.external_id || result.display_title || '',
        tissueType: tissue.tissue_type || '',
        donor,
        donorId: donor.display_title || donor.external_id || '',
        age: donor.age,
        sex: donor.sex,
        findings: report.pathologic_findings_present || [],
        brainDiagnosis: report.final_neuropathological_diagnosis || '',
        notes: report.additional_notes || '',
        outcome: report.outcome || '',
        unacceptableDescription: report.unacceptable_description || '',
    };
}

// Percentage ranges are stored like "[50-100]"
const formatPercentage = (range) =>
    range ? `${String(range).replace(/^\[|\]$/g, '')}%` : '';

/**
 * Present tissues of a pathology report's `target_tissues` or
 * `non_target_tissues`, as "percentage Subtype" labels, e.g. "0-10% Epidermis"
 * @param {Object[]} tissues report entries
 * @param {string} prefix field prefix, "target_tissue" or "non_target_tissue"
 * @returns {string[]}
 */
export function formatReportTissues(tissues = [], prefix = 'target_tissue') {
    return tissues
        .filter((entry) => entry[`${prefix}_present`] !== 'No')
        .map((entry) => {
            const subtype = entry[`${prefix}_subtype`];
            const percentage = formatPercentage(entry[`${prefix}_percentage`]);
            return [percentage, subtype].filter(Boolean).join(' ');
        })
        .filter(Boolean);
}

/**
 * One row per pathologic finding type of a non-brain report: its description
 * (or the type itself) when present, otherwise "Absent"
 * @param {Object[]} findings report `pathologic_findings`
 * @returns {{ type: string, value: string, present: boolean }[]}
 */
export function formatPathologicFindings(findings = []) {
    return findings.map((finding) => {
        const present = finding.finding_present === 'Yes';
        const details = [
            finding.finding_description,
            formatPercentage(finding.finding_percentage),
        ].filter(Boolean);
        return {
            type: finding.finding_type,
            value: present ? details.join(', ') || 'Present' : 'Absent',
            present,
        };
    });
}

/**
 * Tissue name without its protocol code, e.g. "3AE - Skin, Calf" -> "Skin, Calf"
 * @param {string} tissueType Tissue `tissue_type`
 * @returns {string}
 */
export function getTissueName(tissueType = '') {
    const parts = tissueType.split(' - ');
    return parts.length > 1 ? parts.slice(1).join(' - ') : tissueType;
}

/**
 * Bars for the Cohort View chart: slides per donor age group, split by sex
 * into the `value1` (male) and `value2` (female) stacks DonorCohortViewChart
 * draws
 * @param {Object[]} results HistologyImage search results with donor age and sex
 * @param {Object[]} ageGroups age intervals
 * @returns {Object[]}
 */
export function buildCohortChartData(results = [], ageGroups = HISTOLOGY_AGE_GROUPS) {
    const rows = ageGroups.map((ageGroup) => {return {
        group: ageGroup.label,
        value1: 0,
        value2: 0,
        total: 0,
        from: ageGroup.min,
        to: ageGroup.max === Infinity ? null : ageGroup.max,
        field: HISTOLOGY_FIELDS.donorAge,
    };});
    results.forEach((result) => {
        const { age, sex } = getSlideDetails(result);
        if (typeof age !== 'number') return;
        const row = rows[ageGroups.findIndex((g) => age >= g.min && age <= g.max)];
        if (!row) return;
        if (sex === 'Male') row.value1 += 1;
        else if (sex === 'Female') row.value2 += 1;
    });
    const total = rows.reduce((sum, row) => sum + row.value1 + row.value2, 0);
    return rows.map((row) => {return {
        ...row,
        total,
        value1FileCount: row.value1,
        value2FileCount: row.value2,
        totalFileCount: row.value1 + row.value2,
    };});
}
