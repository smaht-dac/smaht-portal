import {
    HISTOLOGY_FIELDS,
    REPORT_FACET_FIELDS,
    buildCohortChartData,
    buildReportSearchQuery,
    buildSampleTypeChartData,
    countMatchingTerms,
    formatPathologicFindings,
    formatReportTissues,
    getMatchingTermCounts,
    getTissueName,
    getSlideDetails,
    getStatsFacetSum,
} from '../browse/browse-view/histologyBrowseUtils';
import { niceMax } from '../browse/components/HistologyGroupedBarChart';

const tissueFacet = (terms) => ({
    field: HISTOLOGY_FIELDS.tissue,
    terms: Object.entries(terms).map(([key, count]) => ({ key, doc_count: count })),
});

const slide = ({ age, sex, ...reportFields } = {}) => ({
    uuid: 'image-uuid',
    '@id': '/histology-images/image-uuid/',
    pathology_reports: [
        {
            outcome: 'Acceptable',
            ...reportFields,
            tissue_samples: [
                {
                    external_id: 'SMHT005-3AE-001',
                    sample_sources: [
                        {
                            tissue_type: '3AE - Skin, Calf',
                            donor: { '@id': '/donors/d/', display_title: 'SMHT005', age, sex },
                        },
                    ],
                },
            ],
        },
    ],
});

describe('buildReportSearchQuery', () => {
    it('keeps report filters without the prefix and drops image-only filters', () => {
        const query = buildReportSearchQuery({
            type: 'HistologyImage',
            'pathology_reports.status': ['open', 'open-early'],
            [HISTOLOGY_FIELDS.tissue]: '3AE - Skin, Calf',
            'pathology_reports.outcome!': 'Unacceptable',
            access_status: 'Open',
            'file_size.from': '100',
            q: 'skin',
            limit: 25,
            sort: '-date_created',
        });
        expect(query).toEqual({
            status: ['open', 'open-early'],
            [REPORT_FACET_FIELDS.tissue]: '3AE - Skin, Calf',
            'outcome!': 'Unacceptable',
            type: 'PathologyReport',
            limit: 0,
            skip_default_facets: 'true',
            additional_facet: [REPORT_FACET_FIELDS.tissue, REPORT_FACET_FIELDS.donor],
        });
    });
});

describe('getMatchingTermCounts', () => {
    const facets = [tissueFacet({ Lung: 5, Liver: 3, Skin: 0 })];

    it('returns every term with matches when the field is not filtered', () => {
        expect(getMatchingTermCounts({ facets, filters: [] }, HISTOLOGY_FIELDS.tissue)).toEqual({
            Lung: 5,
            Liver: 3,
        });
    });

    it('keeps only selected terms, since facets ignore their own filter', () => {
        const filters = [{ field: HISTOLOGY_FIELDS.tissue, term: 'Lung' }];
        expect(getMatchingTermCounts({ facets, filters }, HISTOLOGY_FIELDS.tissue)).toEqual({
            Lung: 5,
        });
        expect(countMatchingTerms({ facets, filters }, HISTOLOGY_FIELDS.tissue)).toBe(1);
    });

    it('drops excluded terms', () => {
        const filters = [{ field: HISTOLOGY_FIELDS.tissue + '!', term: 'Lung' }];
        expect(getMatchingTermCounts({ facets, filters }, HISTOLOGY_FIELDS.tissue)).toEqual({
            Liver: 3,
        });
    });

    it('counts tissues, not their groups, when the facet is grouped by category', () => {
        const grouped = {
            field: HISTOLOGY_FIELDS.tissue,
            has_group_by: true,
            terms: [
                { key: 'Endoderm', doc_count: 8, terms: [{ key: 'Lung', doc_count: 5 }, { key: 'Liver', doc_count: 3 }] },
                { key: 'Ectoderm', doc_count: 2, terms: [{ key: 'Skin', doc_count: 2 }] },
            ],
            original_terms: [
                { key: 'Lung', doc_count: 5 },
                { key: 'Liver', doc_count: 3 },
                { key: 'Skin', doc_count: 2 },
            ],
        };
        const response = { facets: [grouped], filters: [] };
        expect(getMatchingTermCounts(response, HISTOLOGY_FIELDS.tissue)).toEqual({
            Lung: 5,
            Liver: 3,
            Skin: 2,
        });
        expect(countMatchingTerms(response, HISTOLOGY_FIELDS.tissue)).toBe(3);
    });

    it('handles a missing response or facet', () => {
        expect(getMatchingTermCounts(null, HISTOLOGY_FIELDS.tissue)).toEqual({});
        expect(countMatchingTerms({ facets: [] }, HISTOLOGY_FIELDS.donor)).toBe(0);
    });
});

describe('getStatsFacetSum', () => {
    it('reads the sum from a stats facet', () => {
        const response = { facets: [{ field: 'file_size', sum: 1024 }] };
        expect(getStatsFacetSum(response, 'file_size')).toBe(1024);
        expect(getStatsFacetSum({ facets: [] }, 'file_size')).toBeNull();
    });
});

describe('buildSampleTypeChartData', () => {
    it('merges slide and report counts and sorts by total', () => {
        expect(buildSampleTypeChartData({ Lung: 2, Liver: 4 }, { Lung: 3, Aorta: 5 })).toEqual([
            { group: 'Aorta', slides: 0, reports: 5 },
            { group: 'Lung', slides: 2, reports: 3 },
            { group: 'Liver', slides: 4, reports: 0 },
        ]);
    });
});

describe('getSlideDetails', () => {
    it('reads the embedded report, sample, tissue and donor', () => {
        const details = getSlideDetails(
            slide({ age: 59, sex: 'Male', pathologic_findings_present: ['Necrosis'] })
        );
        expect(details).toMatchObject({
            sampleId: 'SMHT005-3AE-001',
            tissueType: '3AE - Skin, Calf',
            donorId: 'SMHT005',
            age: 59,
            sex: 'Male',
            findings: ['Necrosis'],
            outcome: 'Acceptable',
        });
    });

    it('reads the tiled image URL the viewer opens', () => {
        const url = 'https://smaht-open-data-public.s3.amazonaws.com/slide.tif';
        expect(getSlideDetails({ ...slide(), tiled_image_url: url }).tiledImageUrl).toBe(url);
        expect(getSlideDetails(slide()).tiledImageUrl).toBeNull();
    });

    it('falls back to empty values for a bare result', () => {
        expect(getSlideDetails({ uuid: 'x', display_title: 'IMG.svs' })).toMatchObject({
            sampleId: 'IMG.svs',
            tissueType: '',
            findings: [],
        });
    });
});

describe('buildCohortChartData', () => {
    it('counts slides per age group, split by sex', () => {
        const data = buildCohortChartData([
            slide({ age: 25, sex: 'Male' }),
            slide({ age: 59, sex: 'Female' }),
            slide({ age: 60, sex: 'Female' }),
            slide({ age: 90, sex: 'Male' }),
            slide({ sex: 'Male' }),
        ]);
        const byGroup = Object.fromEntries(data.map((row) => [row.group, row]));
        expect(byGroup['18-30']).toMatchObject({ value1: 1, value2: 0 });
        expect(byGroup['56-65']).toMatchObject({ value1: 0, value2: 2, totalFileCount: 2 });
        expect(byGroup['86+']).toMatchObject({ value1: 1, from: 86, to: null });
        expect(data.every((row) => row.total === 4)).toBe(true);
    });
});

describe('niceMax', () => {
    it.each([
        [0, 5],
        [3, 5],
        [7, 10],
        [187, 250],
        [12, 15],
        [1042, 1250],
    ])('rounds %i up to %i', (value, expected) => {
        expect(niceMax(value)).toBe(expected);
    });
});

describe('formatReportTissues', () => {
    it('lists present tissues with their percentage first', () => {
        expect(
            formatReportTissues(
                [
                    { target_tissue_present: 'Yes', target_tissue_subtype: 'Epidermis', target_tissue_percentage: '[0-10]' },
                    { target_tissue_present: 'Yes', target_tissue_subtype: 'Dermis', target_tissue_percentage: '[50-100]' },
                    { target_tissue_present: 'No', target_tissue_subtype: 'Bronchus', target_tissue_percentage: '[0-10]' },
                ],
                'target_tissue'
            )
        ).toEqual(['0-10% Epidermis', '50-100% Dermis']);
        expect(
            formatReportTissues(
                [{ non_target_tissue_present: 'Yes', non_target_tissue_subtype: 'Lymphoid' }],
                'non_target_tissue'
            )
        ).toEqual(['Lymphoid']);
        expect(formatReportTissues(undefined, 'non_target_tissue')).toEqual([]);
    });
});

describe('formatPathologicFindings', () => {
    it('shows the description of present findings and Absent otherwise', () => {
        expect(
            formatPathologicFindings([
                { finding_type: 'Inflammation', finding_present: 'No' },
                { finding_type: 'Other', finding_present: 'Yes', finding_description: 'Edema' },
                { finding_type: 'Necrosis', finding_present: 'Yes', finding_percentage: '[0-10]' },
                { finding_type: 'Metaplasia', finding_present: 'Yes' },
            ])
        ).toEqual([
            { type: 'Inflammation', value: 'Absent', present: false },
            { type: 'Other', value: 'Edema', present: true },
            { type: 'Necrosis', value: '0-10%', present: true },
            { type: 'Metaplasia', value: 'Present', present: true },
        ]);
    });
});

describe('getTissueName', () => {
    it('drops the protocol code', () => {
        expect(getTissueName('3AE - Skin, Calf')).toBe('Skin, Calf');
        expect(getTissueName('Fibroblast')).toBe('Fibroblast');
        expect(getTissueName()).toBe('');
    });
});
