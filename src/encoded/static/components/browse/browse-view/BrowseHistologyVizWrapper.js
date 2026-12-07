import React, { useEffect, useMemo, useState } from 'react';
import url from 'url';
import queryString from 'query-string';

import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { IconToggle } from '@hms-dbmi-bgm/shared-portal-components/es/components/forms/components/Toggle';
import { valueTransforms } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import { BrowseSummaryStat } from './BrowseSummaryStatController';
import { HistologyGroupedBarChart } from '../components/HistologyGroupedBarChart';
import DonorCohortViewChart from '../components/DonorCohortViewChart';
import { navigate } from '../../util/navigate';
import {
    HISTOLOGY_FIELDS,
    REPORT_FACET_FIELDS,
    buildCohortChartData,
    buildReportSearchQuery,
    buildSampleTypeChartData,
    countMatchingTerms,
    getMatchingTermCounts,
    getStatsFacetSum,
} from './histologyBrowseUtils';

const SLIDE_COLOR = '#F47FAE';
const REPORT_COLOR = '#8E95F2';

// Fields the Tissue View chart can use as its X axis, from the image and report sides
const X_AXIS_OPTIONS = [
    {
        key: 'tissue',
        label: 'Tissue',
        imageField: HISTOLOGY_FIELDS.tissue,
        reportField: REPORT_FACET_FIELDS.tissue,
    },
    {
        key: 'donor',
        label: 'Donor',
        imageField: HISTOLOGY_FIELDS.donor,
        reportField: REPORT_FACET_FIELDS.donor,
    },
];

const getQuery = (href) => url.parse(href || '', true).query || {};

// Runs a search and resolves to its response, or null when nothing matches
function loadSearch(query) {
    return new Promise((resolve) => {
        ajax.load(
            '/search/?' + queryString.stringify(query),
            (response) => resolve(response),
            'GET',
            // Search responds 404 when there are no results, which isn't an error here
            () => resolve(null)
        );
    });
}

// Report search that follows the browse filters, re-run when they change
function useReportSearch(href, session) {
    const [state, setState] = useState({ loading: true, response: null });
    useEffect(() => {
        let cancelled = false;
        setState((prev) => {return { ...prev, loading: true };});
        loadSearch(buildReportSearchQuery(getQuery(href))).then((response) => {
            if (!cancelled) setState({ loading: false, response });
        });
        return () => {
            cancelled = true;
        };
    }, [href, session]);
    return state;
}

// Donor age and sex of every matching slide, fetched only when the Cohort View is shown
function useCohortRows(href, session, enabled) {
    const [state, setState] = useState({ loading: false, rows: [] });
    useEffect(() => {
        if (!enabled) return undefined;
        let cancelled = false;
        setState((prev) => {return { ...prev, loading: true };});
        const query = {
            ...getQuery(href),
            limit: 'all',
            field: [HISTOLOGY_FIELDS.donorAge, HISTOLOGY_FIELDS.donorSex],
        };
        delete query.from;
        loadSearch(query).then((response) => {
            if (!cancelled) {
                setState({ loading: false, rows: response?.['@graph'] || [] });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [href, session, enabled]);
    return state;
}

const HistologySummaryStats = ({ context, reportSearch }) => {
    const fileSize = getStatsFacetSum(context, HISTOLOGY_FIELDS.fileSize);
    const stats = [
        { type: 'Histology Image', value: context?.total ?? null },
        {
            type: 'Pathology Report',
            value: reportSearch.response?.total ?? (reportSearch.loading ? null : 0),
            loading: reportSearch.loading,
        },
        { type: 'Tissue', value: countMatchingTerms(context, HISTOLOGY_FIELDS.tissue) },
        { type: 'Donor', value: countMatchingTerms(context, HISTOLOGY_FIELDS.donor) },
    ];
    return (
        <div className="browse-summary histology-summary">
            {stats.map(({ type, value, loading = false }) => (
                <BrowseSummaryStat
                    key={type}
                    type={type}
                    value={value}
                    loading={loading}
                    containerCls="ms-2"
                />
            ))}
            <hr />
            <BrowseSummaryStat
                type="File Size"
                value={
                    fileSize === null
                        ? null
                        : valueTransforms.bytesToLargerUnit(fileSize, 0, false, true)
                }
                units={
                    fileSize === null
                        ? ''
                        : valueTransforms.bytesToLargerUnit(fileSize, 0, true, false)
                }
                loading={false}
                containerCls="ms-2"
            />
        </div>
    );
};

const TissueViewChart = ({ context, href, reportSearch }) => {
    const [xAxisKey, setXAxisKey] = useState('tissue');
    const xAxis = X_AXIS_OPTIONS.find((option) => option.key === xAxisKey);

    const data = useMemo(
        () =>
            buildSampleTypeChartData(
                getMatchingTermCounts(context, xAxis.imageField),
                getMatchingTermCounts(reportSearch.response, xAxis.reportField)
            ),
        [context, reportSearch.response, xAxis]
    );
    const totals = data.reduce(
        (sum, row) => {return {
            slides: sum.slides + row.slides,
            reports: sum.reports + row.reports,
        };},
        { slides: 0, reports: 0 }
    );
    const series = [
        { key: 'slides', label: 'Histology H&E Slides', color: SLIDE_COLOR, total: totals.slides },
        { key: 'reports', label: 'Pathology Reports', color: REPORT_COLOR, total: totals.reports },
    ];

    // Filters the browse results to the clicked bar's term
    const onBarClick = (row) => {
        const query = getQuery(href);
        query[xAxis.imageField] = row.group;
        delete query.from;
        navigate(url.format({ pathname: '/browse/', query }));
    };

    return (
        <div className="histology-tissue-view">
            <div className="histology-chart-area">
                <HistologyGroupedBarChart
                    data={data}
                    series={series}
                    yAxisTitle="# of Tissue Samples"
                    loading={reportSearch.loading}
                    onBarClick={onBarClick}
                />
            </div>
            <div className="histology-chart-controls">
                <label htmlFor="histology-x-axis">X Axis</label>
                <select
                    id="histology-x-axis"
                    className="form-select form-select-sm"
                    value={xAxisKey}
                    onChange={(e) => setXAxisKey(e.target.value)}>
                    {X_AXIS_OPTIONS.map((option) => (
                        <option key={option.key} value={option.key}>
                            {option.label}
                        </option>
                    ))}
                </select>
                <label htmlFor="histology-group-by">Group By</label>
                <select
                    id="histology-group-by"
                    className="form-select form-select-sm"
                    value="sample_type"
                    disabled>
                    <option value="sample_type">Sample Type</option>
                </select>
                <ul className="histology-chart-legend">
                    {series.map((s) => (
                        <li key={s.key}>
                            <span className="swatch" style={{ backgroundColor: s.color }} />
                            {s.label} <span className="count">({s.total})</span>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
};

const CohortViewChart = ({ href, session }) => {
    const { loading, rows } = useCohortRows(href, session, true);
    const data = useMemo(() => buildCohortChartData(rows), [rows]);

    // Links tooltip counts to the browse results for that age group and sex
    const buildSlidesHref = (row, additionalParams = {}) => {
        const query = getQuery(href);
        query[`${HISTOLOGY_FIELDS.donorAge}.from`] = row.from;
        if (row.to !== null) query[`${HISTOLOGY_FIELDS.donorAge}.to`] = row.to;
        if (additionalParams['donors.sex']) {
            query[HISTOLOGY_FIELDS.donorSex] = additionalParams['donors.sex'];
        }
        delete query.from;
        return url.format({ pathname: '/browse/', query });
    };

    return (
        <div className="histology-cohort-view">
            <DonorCohortViewChart
                title="Slides by Donor Age"
                data={data}
                chartWidth="auto"
                chartHeight={400}
                chartType="stacked"
                topStackColor="#4567CF"
                bottomStackColor="#9892F5"
                xAxisTitle="Age groups (years)"
                yAxisTitle="# of Slides"
                legendTitle="Donor Sex"
                showLegend
                showBarTooltip
                tooltipTitles={{ crumb: 'Age Group', left: 'Donor Sex', right: '# of Slides' }}
                session={session}
                loading={loading}
                buildFilesHref={buildSlidesHref}
                buildExploreDonorsHref={null}
            />
        </div>
    );
};

export const BrowseHistologyVizWrapper = ({ context, href, session }) => {
    const [viewIndex, setViewIndex] = useState(0);
    const reportSearch = useReportSearch(href, session);

    return (
        <div className="row browse-viz-container histology-viz-container">
            <div className="stats-column col-auto">
                <h2 className="browse-summary-header">SMaHT Tissue Histology Browser</h2>
                <HistologySummaryStats context={context} reportSearch={reportSearch} />
                <IconToggle
                    options={[
                        {
                            title: (
                                <>
                                    <i className="icon fas icon-lungs me-1" /> Tissue View
                                </>
                            ),
                            dataTip: 'Slides and reports by tissue',
                            btnCls: 'w-100 btn-sm',
                            onClick: () => setViewIndex(0),
                        },
                        {
                            title: (
                                <>
                                    <i className="icon fas icon-users me-1" /> Cohort View
                                </>
                            ),
                            dataTip: 'Slides by donor age and sex',
                            btnCls: 'w-100 btn-sm',
                            onClick: () => setViewIndex(1),
                        },
                    ]}
                    activeIdx={viewIndex}
                    divCls="view-toggle p-1"
                />
            </div>
            <div className="col histology-viz-column">
                {viewIndex === 0 ? (
                    <TissueViewChart context={context} href={href} reportSearch={reportSearch} />
                ) : (
                    <CohortViewChart href={href} session={session} />
                )}
            </div>
        </div>
    );
};
