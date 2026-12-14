import React, { useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import _ from 'underscore';
import { ajax, console } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { SelectedItemsController } from '@hms-dbmi-bgm/shared-portal-components/es/components/browse/EmbeddedSearchView';
import { SelectionItemCheckbox } from '@hms-dbmi-bgm/shared-portal-components/es/components/browse/components/SelectedItemsController';

import { EmbeddedItemSearchTable } from '../../item-pages/components/EmbeddedItemSearchTable';
import { SelectAllAboveTableComponent, SelectAllFilesButton } from './SelectAllAboveTableComponent';
import { createBrowseFileColumnExtensionMap } from '../../browse/BrowseView';
import { get as getSchemas, Term } from '../../util/Schemas';
import { compareTissueFacetTerms, compareCallSetFacetTerms } from '../../util/data';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RECENT_MONTHS = 6;
const OLDEST_NAVIGABLE_MONTH = '2025-09';
const TIMELINE_MODES = {
    DAILY: 'daily',
    WEEKLY: 'weekly',
    RANGE: 'range',
    MONTHLY: 'monthly'
};

const TIMELINE_MONTH_WINDOW_SIZE = {
    [TIMELINE_MODES.DAILY]: 2,
    [TIMELINE_MODES.WEEKLY]: 3,
    [TIMELINE_MODES.MONTHLY]: 6
};
const RELEASE_DATE_FIELD = 'file_status_tracking.release_dates.initial_release_date';
const RELEASE_DATE_FACET_FIELDS = [
    'file_status_tracking.release_dates.initial_release',
    'file_status_tracking.release_dates.initial_release_date'
];
const RECENT_RELEASES_URL_PARAMS = {
    VIEW: 'view',
    DATE: 'date',
    MONTH: 'month'
};

/**
 * The embedded table fetches its own facets, so read File facet `label_overrides`
 * (e.g. "(Missing group)" -> "N/A") from the schema instead.
 */
const fileFacetTermTransform = (field, key) =>
    getSchemas()?.File?.facets?.[field]?.label_overrides?.[key] ?? Term.toName(field, key);

// Same facet term ordering as the Browse page.
const FACET_LIST_SORT_FXNS = {
    'sample_summary.tissues': compareTissueFacetTerms,
    'call_set.name': compareCallSetFacetTerms,
};

const formatMonthLabel = (monthValue = '') => {
    const parsed = new Date(`${monthValue}-01T00:00:00`);
    if (Number.isNaN(parsed.getTime())) {
        return monthValue;
    }
    return parsed.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

const formatDayParts = (dayValue = '') => {
    const parsed = new Date(`${dayValue}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) {
        return {
            dayNumber: dayValue,
            weekdayShort: '',
            fullLabel: dayValue
        };
    }
    return {
        dayNumber: parsed.toLocaleDateString('en-US', { day: '2-digit' }),
        weekdayShort: parsed.toLocaleDateString('en-US', { weekday: 'short' }),
        fullLabel: parsed.toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric'
        })
    };
};

const formatCalendarDayCount = (count = 0) => {
    const numericCount = Number(count) || 0;
    if (numericCount < 1000) {
        return String(numericCount);
    }
    if (numericCount < 10000) {
        return `${Math.round(numericCount / 100) / 10}K`;
    }
    if (numericCount < 1000000) {
        return `${Math.round(numericCount / 1000)}K`;
    }
    return `${Math.round(numericCount / 100000) / 10}M`;
};

const toDateKey = (dateObj) => (
    `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`
);

const stripDateFiltersFromParams = (queryParams = new URLSearchParams()) => {
    Array.from(queryParams.keys()).forEach((key) => {
        const lowerKey = String(key).toLowerCase();
        const isDateLike = lowerKey.includes('date');
        if (!isDateLike) return;
        if (lowerKey.endsWith('.from') || lowerKey.endsWith('.to') || lowerKey.endsWith('_date')) {
            queryParams.delete(key);
        }
    });
};

const normalizeDateFilter = (dateFilter = null) => {
    if (!dateFilter) return null;
    if (typeof dateFilter === 'string') {
        return { from: dateFilter, to: dateFilter };
    }
    if (typeof dateFilter === 'object' && dateFilter.from && dateFilter.to) {
        return { from: dateFilter.from, to: dateFilter.to };
    }
    return null;
};

const buildBrowseQueryWithDateRange = (browseQuery = '', dateFilter = null) => {
    const [path, queryString = ''] = String(browseQuery).split('?');
    if (!path || !queryString) {
        return '/browse/?type=File';
    }
    const queryParams = new URLSearchParams(queryString);
    const normalizedDateFilter = normalizeDateFilter(dateFilter);
    if (normalizedDateFilter) {
        stripDateFiltersFromParams(queryParams);
        queryParams.set(`${RELEASE_DATE_FIELD}.from`, normalizedDateFilter.from);
        queryParams.set(`${RELEASE_DATE_FIELD}.to`, normalizedDateFilter.to);
    }
    return `/browse/?${queryParams.toString()}`;
};


const normalizeData = (items = []) => (
    (items || [])
        .map((monthItem = {}) => {
            const monthValue = monthItem.value || monthItem.key || monthItem.key_as_string || '';
            const days = (monthItem.items || [])
                .map((dayItem = {}) => {
                    const dayValue = dayItem.value || dayItem.key || dayItem.key_as_string || '';
                    if (!dayValue) {
                        return null;
                    }
                    const dayParts = formatDayParts(dayValue);
                    return {
                        key: dayValue,
                        value: dayValue,
                        count: dayItem.count || 0,
                        browseQuery: dayItem.query || null,
                        ...dayParts
                    };
                })
                .filter(Boolean)
                .sort((a, b) => String(b.value).localeCompare(String(a.value)));
            return {
                key: monthValue,
                value: monthValue,
                label: formatMonthLabel(monthValue),
                count: monthItem.count || 0,
                browseQuery: monthItem.query || null,
                days
            };
        })
        .sort((a, b) => String(b.value).localeCompare(String(a.value)))
);

const getMonthKey = (dateObj = new Date()) => {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
};

const addMonthOffset = (monthKey = '', offset = 0) => {
    const [yearStr, monthStr] = String(monthKey).split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (!year || !month) return monthKey;
    const shifted = new Date(year, month - 1 + offset, 1);
    return getMonthKey(shifted);
};

const isValidTimelineMode = (value = '') => Object.values(TIMELINE_MODES).includes(value);


const getMonthKeyFromDateString = (dateString = '') => {
    if (/^\d{4}-\d{2}$/.test(String(dateString))) {
        return String(dateString);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateString))) {
        return String(dateString).slice(0, 7);
    }
    return null;
};

// Selection URLs use explicit comma-separated lists.
// File-search filters stay unchanged.
const isMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

// A complete date range takes precedence over display-mode parameters.
const getDateRangeSelection = (from, to) => {
    if (!isDay(from) || !isDay(to) || from > to) return null;
    return { from, to };
};

const parsePeriodSelection = (value = '', view = 'monthly') => {
    const valid = view === 'monthly' ? isMonth : isDay;
    return [...new Set(value.split(',').filter(valid))].sort();
};

const formatPeriodSelection = (values = []) => [...new Set(values)].sort().join(',');

const readableSelectionURL = (url) => `${url.pathname}${url.search.replace(/((?:months|dates)=)([^&]*)/g, (match, key, value) => key + value.replace(/%2C/gi, ','))}${url.hash}`;

const getDateStringFromLocation = () => {
    if (typeof window === 'undefined') return '';
    return window.location?.search || '';
};

const getRecentReleasesURLState = () => {
    // Recent Releases supports deep-linking into a specific timeline mode/date,
    // e.g. `?view=weekly&date=2026-04-19`.
    const queryString = getDateStringFromLocation();
    const queryParams = new URLSearchParams(queryString);
    const view = queryParams.get(RECENT_RELEASES_URL_PARAMS.VIEW);
    const date = queryParams.get(RECENT_RELEASES_URL_PARAMS.DATE);
    const month = queryParams.get(RECENT_RELEASES_URL_PARAMS.MONTH);
    const dateRange = getDateRangeSelection(queryParams.get('from'), queryParams.get('to'));
    // from/to is only written by Custom, so reopen Custom even when it spans whole months.
    if (dateRange) {
        return {
            timelineMode: TIMELINE_MODES.RANGE,
            selectedMonths: null,
            selectedPeriods: null,
            range: { from: dateRange.from, to: dateRange.to },
            selectedDate: null,
            selectedMonthKey: null
        };
    }
    const selectedMonths = queryParams.has('months') ? parsePeriodSelection(queryParams.get('months'), TIMELINE_MODES.MONTHLY) : null;
    const selectedPeriods = queryParams.has('dates') ? parsePeriodSelection(queryParams.get('dates'), view) : null;
    const selectionDate = view === TIMELINE_MODES.MONTHLY ? selectedMonths?.[0] : selectedPeriods?.[0];

    return {
        timelineMode: isValidTimelineMode(view) ? view : TIMELINE_MODES.WEEKLY,
        selectedMonths,
        selectedPeriods,
        range: null,
        selectedDate: selectionDate || date || null,
        selectedMonthKey: getMonthKeyFromDateString(selectionDate || month)
    };
};

const buildRecentReleasesTargetFromDate = (months = [], timelineMode = TIMELINE_MODES.WEEKLY, selectedDate = null, selectedMonthKey = null) => {
    if (!selectedDate || !months.length) {
        return null;
    }

    if (timelineMode === TIMELINE_MODES.DAILY) {
        const day = _.chain(months).pluck('days').flatten().find((item) => item?.key === selectedDate).value() || null;
        return day ? {
            monthKey: getMonthKeyFromDateString(day.key),
            selectedDay: day,
            selectedTimelineTarget: day
        } : null;
    }

    if (timelineMode === TIMELINE_MODES.WEEKLY) {
        const allWeeks = _.chain(months).map((month) => buildWeekBucketsForMonth(month, months)).flatten().value();
        const week = _.find(allWeeks, (item) => item?.from <= selectedDate && item?.to >= selectedDate) || null;
        return week ? {
            monthKey: week.ownerMonthKey || selectedMonthKey || getMonthKeyFromDateString(selectedDate),
            selectedDay: null,
            selectedTimelineTarget: week
        } : null;
    }

    const monthKey = getMonthKeyFromDateString(selectedDate);
    const month = _.find(months, (item) => item?.value === monthKey) || null;
    return month ? {
        monthKey,
        selectedDay: null,
        selectedTimelineTarget: {
            key: `month-${month.value}`,
            fullLabel: month.label,
            browseQuery: month.browseQuery
        }
    } : null;
};

const getMonthWindowStartIndexForTarget = (months = [], monthWindowSize = 1, monthKey = null) => {
    if (!monthKey || !months.length) return 0;
    const targetMonthIndex = _.findIndex(months, (month) => month?.value === monthKey);
    if (targetMonthIndex < 0) return 0;
    return Math.min(
        targetMonthIndex,
        Math.max(0, months.length - monthWindowSize)
    );
};

const getURLDateForSelectedTarget = (timelineMode = TIMELINE_MODES.WEEKLY, selectedDay = null, selectedTimelineTarget = null) => {
    if (timelineMode === TIMELINE_MODES.DAILY) {
        return selectedDay?.key || selectedTimelineTarget?.key || null;
    }
    if (timelineMode === TIMELINE_MODES.WEEKLY) {
        return selectedTimelineTarget?.from
            || selectedTimelineTarget?.key?.replace(/^month-/, '')
            || selectedTimelineTarget?.browseQuery?.match(/\d{4}-\d{2}(?:-\d{2})?/)?.[0]
            || null;
    }
    return selectedTimelineTarget?.key?.replace(/^month-/, '') || selectedTimelineTarget?.browseQuery?.match(/\d{4}-\d{2}/)?.[0] || null;
};

const syncRecentReleasesURLState = ({ timelineMode, selectedDate, selectedMonthKey, selectedMonths = null, selectedPeriods = null, customRange = null }) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    ['date', 'month', 'months', 'dates', 'from', 'to'].forEach((key) => url.searchParams.delete(key));
    url.searchParams.set('view', timelineMode);
    if (timelineMode === TIMELINE_MODES.RANGE) {
        if (customRange) {
            url.searchParams.set('from', customRange.from);
            url.searchParams.set('to', customRange.to);
        }
    } else if (timelineMode === TIMELINE_MODES.MONTHLY && selectedMonths !== null) {
        url.searchParams.set('months', formatPeriodSelection(selectedMonths));
    } else if ([TIMELINE_MODES.DAILY, TIMELINE_MODES.WEEKLY].includes(timelineMode) && selectedPeriods !== null) {
        url.searchParams.set('dates', formatPeriodSelection(selectedPeriods));
    } else {
        if (selectedDate) url.searchParams.set('date', selectedDate);
        if (selectedMonthKey && timelineMode !== TIMELINE_MODES.MONTHLY) url.searchParams.set('month', selectedMonthKey);
    }
    window.history.replaceState(window.history.state, '', readableSelectionURL(url));
};

const compareMonthKeys = (leftMonthKey = '', rightMonthKey = '') => (
    String(leftMonthKey).localeCompare(String(rightMonthKey))
);

const countMonthsInclusive = (latestMonthKey = '', oldestMonthKey = '') => {
    if (!latestMonthKey || !oldestMonthKey || compareMonthKeys(latestMonthKey, oldestMonthKey) < 0) {
        return 0;
    }
    const [latestYear, latestMonth] = String(latestMonthKey).split('-').map(Number);
    const [oldestYear, oldestMonth] = String(oldestMonthKey).split('-').map(Number);
    if (!latestYear || !latestMonth || !oldestYear || !oldestMonth) {
        return 0;
    }
    return ((latestYear - oldestYear) * 12) + (latestMonth - oldestMonth) + 1;
};

const buildMonthRange = (latestMonthKey = getMonthKey(new Date()), nmonths = RECENT_MONTHS) => (
    _.range(0, nmonths).map((idx) => addMonthOffset(latestMonthKey, -idx))
);

const withEmptyMonths = (normalizedMonths = [], nmonths = RECENT_MONTHS, latestMonthKey = getMonthKey(new Date())) => {
    const monthMap = _.indexBy(normalizedMonths, 'value');
    const orderedKeys = buildMonthRange(latestMonthKey, nmonths);
    return orderedKeys.map((monthKey) => {
        const existing = monthMap[monthKey];
        if (existing) return existing;
        return {
            key: monthKey,
            value: monthKey,
            label: formatMonthLabel(monthKey),
            count: 0,
            days: []
        };
    });
};

const mergeMonths = (existingMonths = [], incomingMonths = []) => (
    _.chain([...(existingMonths || []), ...(incomingMonths || [])])
        .compact()
        .groupBy('value')
        .map((monthGroup = []) => monthGroup[0])
        .sortBy((month) => String(month?.value || ''))
        .reverse()
        .value()
);

const toPadded = (value) => String(value).padStart(2, '0');

const buildCalendarCells = (monthValue = '', monthDays = []) => {
    const parsedMonth = new Date(`${monthValue}-01T00:00:00`);
    if (Number.isNaN(parsedMonth.getTime())) {
        return [];
    }

    const year = parsedMonth.getFullYear();
    const month = parsedMonth.getMonth(); // 0-indexed
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysByKey = _.indexBy(monthDays, 'key');
    const cells = [];

    for (let i = 0; i < firstWeekday; i++) {
        cells.push({ kind: 'padding', key: `${monthValue}-pad-start-${i}` });
    }

    for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber++) {
        const dayKey = `${year}-${toPadded(month + 1)}-${toPadded(dayNumber)}`;
        const data = daysByKey[dayKey] || null;
        const dayParts = formatDayParts(dayKey);
        cells.push({
            kind: 'day',
            key: dayKey,
            dayNumber,
            fullLabel: dayParts.fullLabel,
            hasData: !!data,
            count: data?.count || 0,
            data
        });
    }

    const trailingPaddingCount = (7 - (cells.length % 7)) % 7;
    for (let i = 0; i < trailingPaddingCount; i++) {
        cells.push({ kind: 'padding', key: `${monthValue}-pad-end-${i}` });
    }

    return cells;
};


// Rendered as `colTitle` for the `@type` column. Must be a function component (not
// wrapped in a plain DOM element) so HeadersRow detects it and clones in its own
// live `context` prop (with the real search total) -- otherwise SelectAllFilesButton
// only sees whatever `context` we pass manually and its "select all" fetch has no
// total to page through, silently capping the selection at a single page.
const SelectAllHeaderCheckbox = (props) => {
    const { context, searchHref, selectedItems, onSelectItem, onResetSelectedItems } = props;
    return (
        <div className="d-flex align-items-center justify-content-center w-100">
            <SelectAllFilesButton
                context={context}
                searchHref={searchHref}
                selectedItems={selectedItems}
                onSelectItem={onSelectItem}
                onResetSelectedItems={onResetSelectedItems}
                type="checkbox"
            />
        </div>
    );
};

const RecentReleasesFileTable = React.memo(function RecentReleasesFileTable(props) {
    const {
        session,
        searchHref,
        href,
        context,
        selectedItems = new Set(),
        onSelectItem,
        onResetSelectedItems
    } = props;

    const selectedFileProps = useMemo(() => {
        return {
            selectedItems,
            onSelectItem,
            onResetSelectedItems
        };
    }, [selectedItems, onSelectItem, onResetSelectedItems]);

    const { columnExtensionMap, columns, hideFacets } = useMemo(
        () => createBrowseFileColumnExtensionMap(selectedFileProps),
        [selectedFileProps]
    );
    const hideFacetsForRecentReleases = useMemo(
        // The calendar/timeline selection already defines the release-date scope.
        // Hiding both facet variants keeps the embedded search title/query aligned
        // with the selected day/week/month bucket.
        () => _.uniq([...(hideFacets || []), ...RELEASE_DATE_FACET_FIELDS]),
        [hideFacets]
    );
    const alignedColumnExtensionMap = useMemo(() => {
        return {
            ...columnExtensionMap,
            '@type': {
                ...(columnExtensionMap?.['@type'] || {}),
                noSort: true,
                widthMap: { lg: 60, md: 60, sm: 60 },
                colTitle: <SelectAllHeaderCheckbox {...selectedFileProps} searchHref={searchHref} />,
                render: (result) => (
                    <div className="d-flex align-items-center justify-content-center w-100">
                        <SelectionItemCheckbox
                            {...{ selectedItems, onSelectItem, result }}
                            isMultiSelect={true}
                        />
                    </div>
                )
            },
            access_status: {
                ...(columnExtensionMap?.access_status || {}),
                noSort: true,
                widthMap: { lg: 60, md: 60, sm: 60 },
                colTitle: (
                    <div className="d-flex align-items-center justify-content-center w-100">
                        <i className="icon icon-lock fas" data-tip="Access" />
                    </div>
                ),
                render: (result = {}) => {
                    const accessStatus = result?.access_status || null;
                    return (
                        <div className="d-flex align-items-center justify-content-center w-100">
                            {accessStatus === 'Protected' ? (
                                <i className="icon icon-lock fas" data-tip="Protected" />
                            ) : (
                                <span className="value text-center">{accessStatus || ''}</span>
                            )}
                        </div>
                    );
                }
            }
        };
    }, [columnExtensionMap, selectedFileProps, selectedItems, onSelectItem]);

    return (
        <EmbeddedItemSearchTable
            searchHref={searchHref}
            href={href}
            context={context}
            session={session}
            selectedItems={selectedItems}
            onSelectItem={onSelectItem}
            onResetSelectedItems={onResetSelectedItems}
            embeddedTableHeader={
                <SelectAllAboveTableComponent
                    session={session}
                    searchHref={searchHref}
                    deniedAccessPopoverType="login"
                    selectedItems={selectedItems}
                    onSelectItem={onSelectItem}
                    onResetSelectedItems={onResetSelectedItems}
                />
            }
            columnExtensionMap={alignedColumnExtensionMap}
            columns={columns}
            hideFacets={hideFacetsForRecentReleases}
            termTransformFxn={fileFacetTermTransform}
            facetListSortFxns={FACET_LIST_SORT_FXNS}
            rowHeight={31}
            openRowHeight={40}
            maxResultsBodyHeight={620}
            maxHeight={700}
            clearSelectedItemsOnFilter
            //useCustomSelectionController
        />
    );
});

const formatWeekLabel = (fromDateKey = '', toDateKey = '') => {
    const fromDate = new Date(`${fromDateKey}T00:00:00`);
    const toDate = new Date(`${toDateKey}T00:00:00`);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        return `${fromDateKey} - ${toDateKey}`;
    }
    if (fromDateKey === toDateKey) return fromDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return `${fromDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} - ${toDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
};

// Heading version of formatWeekLabel: adds the year once the range leaves the current year,
// e.g. "Nov 29 - Dec 5, 2025" or "Dec 27, 2026 - Jan 2, 2027".
const formatPeriodTitle = (fromDateKey = '', toDateKey = '') => {
    const fromDate = new Date(`${fromDateKey}T00:00:00`);
    const toDate = new Date(`${toDateKey}T00:00:00`);
    const currentYear = new Date().getFullYear();
    if (fromDateKey === toDateKey || Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())
        || (fromDate.getFullYear() === currentYear && toDate.getFullYear() === currentYear)) {
        return formatWeekLabel(fromDateKey, toDateKey);
    }
    const withYear = { month: 'short', day: 'numeric', year: 'numeric' };
    if (fromDate.getFullYear() === toDate.getFullYear()) {
        return `${formatWeekLabel(fromDateKey, toDateKey)}, ${toDate.getFullYear()}`;
    }
    return `${fromDate.toLocaleDateString('en-US', withYear)} - ${toDate.toLocaleDateString('en-US', withYear)}`;
};

const buildWeekBucketsForMonth =(month = {}, allMonths = [month]) => {
    const monthKeys = new Set(allMonths.map((item) => item.value));
    const dayItems = _.uniq(allMonths.flatMap((item) => item.days || []), false, (day) => day.value);
    const weekMap = {};
    dayItems.forEach((day) => {
        const parsed = new Date(`${day.value}T00:00:00`);
        if (Number.isNaN(parsed.getTime())) return;
        const weekday = parsed.getDay();
        const start = new Date(parsed);
        start.setDate(parsed.getDate() - weekday);
        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        const from = toDateKey(start);
        const to = toDateKey(end);
        const key = `${from}_${to}`;
        if (!weekMap[key]) {
            weekMap[key] = {
                key: `week-${key}`,
                from,
                to,
                // List a week once, under the month it ends in, so the newest month is never left empty.
                ownerMonthKey: monthKeys.has(to.slice(0, 7)) ? to.slice(0, 7) : day.value.slice(0, 7),
                count: 0
            };
        }
        weekMap[key].count += Number(day.count) || 0;
    });
    return _.chain(weekMap)
        .values()
        .filter((week) => week.ownerMonthKey === month.value)
        .map((week) => {
            const browseQuery = buildBrowseQueryWithDateRange(month.browseQuery || '/browse/?type=File', {
                from: week.from,
                to: week.to
            });
            return {
                ...week,
                label: formatWeekLabel(week.from, week.to),
                fullLabel: `Week of ${formatPeriodTitle(week.from, week.to)}`,
                browseQuery
            };
        })
        .sortBy((week) => week.from)
        .reverse()
        .value();
};

// Rebuild a valid selection inside a specific month when the user switches
// between Daily / Weekly / Monthly so we preserve month focus across views.
const buildTimelineSelectionForMonth = (months = [], timelineMode = TIMELINE_MODES.WEEKLY, monthKey = null) => {
    if (!monthKey || !months.length) return null;
    const month = _.find(months, (item) => item?.value === monthKey) || null;
    if (!month) return null;

    if (timelineMode === TIMELINE_MODES.DAILY) {
        // Prefer the first real release day inside the already focused month.
        const firstDay = _.find(month.days || [], (day) => (day?.count || 0) > 0) || null;
        return {
            selectedDay: firstDay,
            selectedTimelineTarget: firstDay,
            selectedMonthKey: month.value
        };
    }

    if (timelineMode === TIMELINE_MODES.WEEKLY) {
        const firstWeek = _.find(buildWeekBucketsForMonth(month, months), (week) => (week?.count || 0) > 0) || null;
        return {
            selectedDay: null,
            selectedTimelineTarget: firstWeek,
            selectedMonthKey: month.value
        };
    }

    return {
        selectedDay: null,
        selectedTimelineTarget: {
            key: `month-${month.value}`,
            fullLabel: month.label,
            browseQuery: month.browseQuery
        },
        selectedMonthKey: month.value
    };
};

// Prefer a day or week with releases inside the range; otherwise fall back to the range's first month.
const buildTimelineSelectionForRange = (months = [], timelineMode = TIMELINE_MODES.WEEKLY, range = null) => {
    const monthKey = getMonthKeyFromDateString(range?.from);
    const month = _.find(months, (item) => item?.value === monthKey) || null;
    if (!month) return null;
    const hasFiles = (item) => (item?.count || 0) > 0;
    if (timelineMode === TIMELINE_MODES.DAILY) {
        const day = _.find(month.days || [], (item) => hasFiles(item) && item.key >= range.from && item.key <= range.to);
        if (day) return { selectedDay: day, selectedTimelineTarget: day, selectedMonthKey: month.value };
    } else if (timelineMode === TIMELINE_MODES.WEEKLY) {
        // A week is listed under the month it ends in, so the week holding range.from may sit
        // under the next month (e.g. Nov 29 - Dec 5 under December): look there too.
        const nextMonth = _.find(months, (item) => item?.value === addMonthOffset(monthKey, 1));
        const week = _.chain([month, nextMonth]).compact()
            .map((item) => buildWeekBucketsForMonth(item, months)).flatten()
            .filter((item) => hasFiles(item) && item.from <= range.to && item.to >= range.from)
            .sortBy((item) => item.from)
            .first()
            .value();
        if (week) return { selectedDay: null, selectedTimelineTarget: week, selectedMonthKey: week.ownerMonthKey };
    }
    return buildTimelineSelectionForMonth(months, timelineMode, monthKey);
};

// Search supports OR terms on the existing date.raw keyword field.
// Expand disjoint periods into dates rather than relying on new indexed fields.
const appendReleaseDays = (params, from, to = from) => {
    const date = new Date(`${from}T00:00:00`);
    const last = new Date(`${to}T00:00:00`);
    while (date <= last) {
        const value = toDateKey(date);
        if (!params.getAll(RELEASE_DATE_FIELD).includes(value)) params.append(RELEASE_DATE_FIELD, value);
        date.setDate(date.getDate() + 1);
    }
};

// Custom starts as a draft of the current selection; its table changes on Apply.
const getSelectionDateRange = (browseQuery = '') => {
    const params = new URLSearchParams(browseQuery.split('?')[1] || '');
    const fields = RELEASE_DATE_FACET_FIELDS;
    const dates = fields.flatMap((field) => [
        ...params.getAll(field), ...params.getAll(`${field}.from`), ...params.getAll(`${field}.to`)
    ]).map((value) => value.slice(0, 10)).sort();
    return dates.length ? { from: dates[0], to: dates[dates.length - 1] } : { from: '', to: '' };
};

// Collapse consecutive months without implying that gaps are included.
const formatSelectedMonths = (values = []) => {
    const sorted = [...new Set(values)].sort();
    const groups = [];
    sorted.forEach((value) => {
        const last = groups[groups.length - 1];
        if (last && addMonthOffset(last[last.length - 1], 1) === value) last.push(value);
        else groups.push([value]);
    });
    if (groups.length > 2) return `${sorted.length} months selected`;
    return groups.map((group) => {
        const [first] = group;
        const last = group[group.length - 1];
        if (first === last) return formatMonthLabel(first);
        const startLabel = first.slice(0, 4) === last.slice(0, 4)
            ? new Date(`${first}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long' })
            : formatMonthLabel(first);
        return `${startLabel}–${formatMonthLabel(last)}`;
    }).join(', ');
};

const toggleValue = (values, value) => (
    values.includes(value) ? values.filter((item) => item !== value) : [...values, value]
);

// The checkbox adds/removes the period; the rest of the row selects only that period.
const ReleaseBucket = ({ label, count, isSelected, isChecking, onSelect, onToggle }) => (
    <div className={`release-bucket-row ${isSelected ? 'selected' : ''}`}>
        <label className="release-bucket-check">
            <input type="checkbox" aria-label={`Include ${label}`} checked={isChecking && isSelected} onChange={onToggle} />
        </label>
        <button
            type="button"
            className={`release-bucket-btn ${isSelected ? 'selected' : ''}`}
            aria-pressed={isSelected}
            onClick={onSelect}>
            <span className="bucket-label">{label}</span>
            <span className="bucket-count">{count}</span>
        </button>
    </div>
);

export const RecentReleasesTimelineMatrix = ({ session }) => {
    const initialURLState = useMemo(() => getRecentReleasesURLState(), []);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingOlderMonths, setIsLoadingOlderMonths] = useState(false);
    const [months, setMonths] = useState([]);
    const [selectedDay, setSelectedDay] = useState(null);
    const [baseTimelineTarget, setSelectedTimelineTarget] = useState(null);
    const [selectedPeriods, setSelectedPeriods] = useState(initialURLState.selectedPeriods);
    const [selectedMonths, setSelectedMonths] = useState(initialURLState.selectedMonths);
    const [customRange, setCustomRange] = useState(initialURLState.range);
    const [customPreviewTarget, setCustomPreviewTarget] = useState(null);
    const [draftRange, setDraftRange] = useState(initialURLState.range || { from: '', to: '' });
    const [rangeError, setRangeError] = useState('');
    const [selectedMonthKey, setSelectedMonthKey] = useState(initialURLState.selectedMonthKey || null);
    const [monthWindowStartIndex, setMonthWindowStartIndex] = useState(0);
    const [timelineMode, setTimelineMode] = useState(initialURLState.timelineMode);
    const [isMultiSelect, setIsMultiSelect] = useState(false);

    const pendingURLTargetRef = useRef(initialURLState.selectedDate);
    const isApplyingURLStateRef = useRef(!!initialURLState.selectedDate);
    const pendingTimelineSelectionRef = useRef(null);
    // Month to focus once it is loaded, e.g. an applied Custom range older than the loaded months.
    const pendingFocusMonthRef = useRef(null);

    useEffect(() => {
        let isCancelled = false;

        setIsLoading(true);
        ajax.load(
            `/recent_release_days?format=json&nmonths=${RECENT_MONTHS}`,
            (resp) => {
                if (isCancelled) return;
                const normalizedMonths = normalizeData(resp?.items || []);
                const monthsWithGaps = withEmptyMonths(normalizedMonths, RECENT_MONTHS);
                const firstDay = _.chain(monthsWithGaps)
                    .pluck('days')
                    .flatten()
                    .find((day) => !!day)
                    .value() || null;
                setMonths(monthsWithGaps);
                setSelectedDay(firstDay);
                setSelectedTimelineTarget(firstDay);
                setSelectedMonthKey(getMonthKeyFromDateString(firstDay?.key) || monthsWithGaps[0]?.value || null);
                setMonthWindowStartIndex(0);
                setIsLoading(false);
            },
            'GET',
            (err) => {
                if (isCancelled) return;
                if (err?.notification !== 'No results found') {
                    console.log('ERROR RecentReleasesTimelineMatrix response', err);
                }
                setMonths([]);
                setSelectedDay(null);
                setSelectedTimelineTarget(null);
                setSelectedMonthKey(null);
                setMonthWindowStartIndex(0);
                setIsLoading(false);
            }
        );

        return () => {
            isCancelled = true;
        };
    }, []);

    // Right after a mode switch the target can still be a day or week; don't read it as a month.
    const activeMonths = timelineMode === TIMELINE_MODES.MONTHLY
        ? (selectedMonths === null
            ? [baseTimelineTarget?.key?.replace(/^month-/, '')].filter(isMonth)
            : selectedMonths)
        : [];
    const activePeriods = selectedPeriods === null
        ? [timelineMode === TIMELINE_MODES.DAILY ? selectedDay?.key : baseTimelineTarget?.from].filter(Boolean)
        : selectedPeriods;
    // The first checkbox starts a new selection; the ones after it add to or remove from it.
    const selectedCount = timelineMode === TIMELINE_MODES.MONTHLY ? activeMonths.length : activePeriods.length;
    const isChecking = isMultiSelect || selectedCount > 1;
    const selectPeriod = (period, monthKey, isToggle = false) => {
        const value = timelineMode === TIMELINE_MODES.DAILY ? period.key : period.from;
        setSelectedPeriods(isToggle && isChecking ? toggleValue(activePeriods, value) : [value]);
        setIsMultiSelect(isToggle);
        setSelectedDay(timelineMode === TIMELINE_MODES.DAILY ? period : null);
        setSelectedMonthKey(monthKey);
        setSelectedTimelineTarget(period);
    };
    const selectMonth = (monthKey, isToggle = false) => {
        setSelectedMonths(isToggle && isChecking ? toggleValue(activeMonths, monthKey) : [monthKey]);
        setIsMultiSelect(isToggle);
        setSelectedMonthKey(monthKey);
    };
    // The only selected period stays in view; its checkbox just shows or hides the other checkboxes.
    const handleCheck = (isSelected, toggle) => {
        if (isSelected && selectedCount === 1) setIsMultiSelect(!isMultiSelect);
        else toggle();
    };
    // Back to the state the view opens with: newest months, latest period with files.
    const resetSelection = () => {
        const latest = months
            .filter((month) => timelineMode !== TIMELINE_MODES.MONTHLY || month.count > 0)
            .map((month) => buildTimelineSelectionForMonth(months, timelineMode, month.value))
            .find((selection) => selection?.selectedTimelineTarget);
        setSelectedMonths(null);
        setSelectedPeriods(null);
        setIsMultiSelect(false);
        setSelectedDay(latest?.selectedDay || null);
        setSelectedTimelineTarget(latest?.selectedTimelineTarget || null);
        setSelectedMonthKey(latest?.selectedMonthKey || null);
        setMonthWindowStartIndex(0);
    };
    const selectedTimelineTarget = useMemo(() => {
        const isRange = timelineMode === TIMELINE_MODES.RANGE;
        if (isRange && customPreviewTarget) return customPreviewTarget;
        if (!isRange && timelineMode !== TIMELINE_MODES.MONTHLY) {
            if (selectedPeriods === null) return baseTimelineTarget;
            if (!activePeriods.length) return null;
            const sorted = [...activePeriods].sort();
            const isWeekly = timelineMode === TIMELINE_MODES.WEEKLY;
            const lastDay = new Date(`${sorted[sorted.length - 1]}T00:00:00`);
            if (isWeekly) lastDay.setDate(lastDay.getDate() + 6);
            const continuous = sorted.every((value, index) => {
                if (!index) return true;
                const next = new Date(`${sorted[index - 1]}T00:00:00`);
                next.setDate(next.getDate() + (isWeekly ? 7 : 1));
                return toDateKey(next) === value;
            });
            const baseQuery = months.find((month) => month.browseQuery)?.browseQuery || '/browse/?type=File';
            const params = new URLSearchParams(baseQuery.split('?')[1]);
            stripDateFiltersFromParams(params);
            if (!continuous) sorted.forEach((value) => {
                const end = new Date(`${value}T00:00:00`);
                if (isWeekly) end.setDate(end.getDate() + 6);
                appendReleaseDays(params, value, toDateKey(end));
            });
            const browseQuery = continuous
                ? buildBrowseQueryWithDateRange(baseQuery, { from: sorted[0], to: toDateKey(lastDay) })
                : `/browse/?${params.toString()}`;
            // One week matches the week cell's own label ("Week of …"); several read as a date range.
            const rangeLabel = formatPeriodTitle(sorted[0], toDateKey(lastDay));
            const fullLabel = continuous ? (isWeekly && sorted.length === 1 ? `Week of ${rangeLabel}` : rangeLabel)
                : `${sorted.length} ${isWeekly ? 'weeks' : 'days'} selected`;
            return { key: browseQuery, fullLabel, browseQuery };
        }
        if (isRange && (!customRange || !getDateRangeSelection(customRange.from, customRange.to))) return null;
        if (!isRange && !activeMonths.length) return null;
        const baseQuery = months.find((month) => month.browseQuery)?.browseQuery || '/browse/?type=File';
        let browseQuery;
        let fullLabel;
        if (isRange) {
            browseQuery = buildBrowseQueryWithDateRange(baseQuery, customRange);
            // A range of whole months reads like the Monthly heading, e.g. "April 2026".
            const fromMonth = getMonthKeyFromDateString(customRange.from);
            const toMonth = getMonthKeyFromDateString(customRange.to);
            const [toYear, toMonthNumber] = toMonth.split('-').map(Number);
            const coveredMonths = [];
            if (customRange.from.endsWith('-01') && customRange.to === toDateKey(new Date(toYear, toMonthNumber, 0))) {
                for (let month = fromMonth; month <= toMonth; month = addMonthOffset(month, 1)) coveredMonths.push(month);
            }
            // A range of exactly one Sunday–Saturday week reads like the Weekly heading.
            const weekStart = new Date(`${customRange.from}T00:00:00`);
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekStart.getDate() + 6);
            const isWholeWeek = weekStart.getDay() === 0 && customRange.to === toDateKey(weekEnd);
            if (coveredMonths.length) fullLabel = formatSelectedMonths(coveredMonths);
            else if (isWholeWeek) fullLabel = `Week of ${formatPeriodTitle(customRange.from, customRange.to)}`;
            else fullLabel = [...new Set([customRange.from, customRange.to])].map((date) => new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })).join(' – ');
        } else {
            const params = new URLSearchParams(baseQuery.split('?')[1]);
            stripDateFiltersFromParams(params);
            const sorted = [...activeMonths].sort();
            const isContinuous = sorted.every((value, index) => index === 0 || addMonthOffset(sorted[index - 1], 1) === value);
            if (isContinuous) {
                // Keep continuous selections compact using the existing range filters.
                const [year, month] = sorted[sorted.length - 1].split('-').map(Number);
                browseQuery = buildBrowseQueryWithDateRange(baseQuery, {
                    from: `${sorted[0]}-01`, to: toDateKey(new Date(year, month, 0))
                });
            } else {
                sorted.forEach((value) => {
                    const [year, month] = value.split('-').map(Number);
                    appendReleaseDays(params, `${value}-01`, toDateKey(new Date(year, month, 0)));
                });
                browseQuery = `/browse/?${params.toString()}`;
            }
            fullLabel = formatSelectedMonths(activeMonths);
        }
        return { key: browseQuery, fullLabel, browseQuery };
    }, [timelineMode, baseTimelineTarget, selectedDay, selectedPeriods, selectedMonths, customRange, customPreviewTarget, months]);

    const selectedDayLabel = useMemo(() => selectedTimelineTarget?.fullLabel || null, [selectedTimelineTarget]);
    const selectedBrowseHref = useMemo(() => selectedTimelineTarget?.browseQuery || null, [selectedTimelineTarget]);
    const selectedSearchContext = useMemo(() => (
        selectedBrowseHref ? { '@id': selectedBrowseHref, total: 0 } : { '@id': '/browse/?type=File', total: 0 }
    ), [selectedBrowseHref]);
    const monthWindowSize = useMemo(
        () => TIMELINE_MONTH_WINDOW_SIZE[timelineMode] || TIMELINE_MONTH_WINDOW_SIZE[TIMELINE_MODES.DAILY],
        [timelineMode]
    );
    const visibleMonths = useMemo(
        () => months.slice(monthWindowStartIndex, monthWindowStartIndex + monthWindowSize),
        [months, monthWindowStartIndex, monthWindowSize]
    );
    const visibleMonthsWithWeeks = useMemo(
        () => visibleMonths.map((month) => {return { ...month, weeks: buildWeekBucketsForMonth(month, months) };}),
        [visibleMonths, months]
    );
    const canGoToNewerMonths = monthWindowStartIndex > 0;
    const hasLocalOlderMonths = monthWindowStartIndex + monthWindowSize < months.length;
    const oldestLoadedMonth = months[months.length - 1]?.value || null;
    const canFetchOlderMonths = oldestLoadedMonth
        ? compareMonthKeys(oldestLoadedMonth, OLDEST_NAVIGABLE_MONTH) > 0
        : false;
    const canGoToOlderMonths = hasLocalOlderMonths || canFetchOlderMonths;
    const isOlderButtonDisabled = isLoadingOlderMonths || !canGoToOlderMonths;

    const handleTimelineModeChange = (nextTimelineMode, requestedMonthKey = null) => {
        if (nextTimelineMode === timelineMode) return;
        if (nextTimelineMode === TIMELINE_MODES.RANGE) {
            setDraftRange(getSelectionDateRange(selectedTimelineTarget?.browseQuery));
            setCustomPreviewTarget(selectedTimelineTarget);
            setRangeError('');
        } else {
            setCustomPreviewTarget(null);
        }
        setSelectedMonths(null);
        setSelectedPeriods(null);
        setIsMultiSelect(false);
        // Leaving an applied Custom range focuses the month it starts in.
        const rangeMonthKey = timelineMode === TIMELINE_MODES.RANGE && customRange && !customPreviewTarget
            ? getMonthKeyFromDateString(customRange.from)
            : null;
        // Carry the currently focused month across view-mode changes instead of
        // resetting to the newest month / first available bucket in the dataset.
        const targetMonthKey = requestedMonthKey || rangeMonthKey || selectedMonthKey
            || getMonthKeyFromDateString(selectedDay?.key)
            || getMonthKeyFromDateString(selectedTimelineTarget?.key?.replace(/^month-/, ''))
            || getMonthKeyFromDateString(selectedTimelineTarget?.from)
            || months[0]?.value
            || null;
        const nextSelection = nextTimelineMode === TIMELINE_MODES.RANGE ? null
            : rangeMonthKey && !requestedMonthKey ? buildTimelineSelectionForRange(months, nextTimelineMode, customRange)
                : buildTimelineSelectionForMonth(months, nextTimelineMode, targetMonthKey);
        // Open the window on the month the selection is listed under (a week can sit under the next month).
        const windowMonthKey = nextSelection?.selectedMonthKey || targetMonthKey;
        if (windowMonthKey) {
            setMonthWindowStartIndex(getMonthWindowStartIndexForTarget(months, TIMELINE_MONTH_WINDOW_SIZE[nextTimelineMode] || 1, windowMonthKey));
        }
        if (nextSelection) {
            pendingTimelineSelectionRef.current = {
                timelineMode: nextTimelineMode,
                ...nextSelection
            };
        } else if (rangeMonthKey && nextTimelineMode !== TIMELINE_MODES.RANGE) {
            // Not loaded yet: the months effect loads older months until it is.
            pendingFocusMonthRef.current = { timelineMode: nextTimelineMode, monthKey: rangeMonthKey, range: customRange };
            setSelectedDay(null);
            setSelectedTimelineTarget(null);
        }
        setTimelineMode(nextTimelineMode);
    };

    useEffect(() => {
        if (!months?.length) return;
        const maxStartIndex = Math.max(0, months.length - monthWindowSize);
        if (monthWindowStartIndex > maxStartIndex) {
            setMonthWindowStartIndex(maxStartIndex);
        }
    }, [months, monthWindowSize, monthWindowStartIndex]);

    const loadOlderMonths = () => {
        if (isLoadingOlderMonths || !months.length) return Promise.resolve(false);
        if (!oldestLoadedMonth) return Promise.resolve(false);
        if (compareMonthKeys(oldestLoadedMonth, OLDEST_NAVIGABLE_MONTH) <= 0) {
            return Promise.resolve(false);
        }

        const nextChunkLatestMonthKey = addMonthOffset(oldestLoadedMonth, -1);
        const nextChunkOldestMonthKey = compareMonthKeys(
            addMonthOffset(nextChunkLatestMonthKey, -(RECENT_MONTHS - 1)),
            OLDEST_NAVIGABLE_MONTH
        ) < 0
            ? OLDEST_NAVIGABLE_MONTH
            : addMonthOffset(nextChunkLatestMonthKey, -(RECENT_MONTHS - 1));
        const nextChunkMonthCount = countMonthsInclusive(nextChunkLatestMonthKey, nextChunkOldestMonthKey);
        const chunkStartDate = `${nextChunkOldestMonthKey}-01`;
        const chunkEndDate = new Date(`${nextChunkLatestMonthKey}-01T00:00:00`);
        chunkEndDate.setMonth(chunkEndDate.getMonth() + 1, 0);
        const thruDate = toDateKey(chunkEndDate);

        setIsLoadingOlderMonths(true);
        return ajax.promise(
            `/recent_release_days?format=json&from_date=${chunkStartDate}&thru_date=${thruDate}`
        ).then((resp) => {
            const normalizedMonths = normalizeData(resp?.items || []);
            const monthsWithGaps = withEmptyMonths(normalizedMonths, nextChunkMonthCount, nextChunkLatestMonthKey);
            setMonths((prevMonths) => mergeMonths(prevMonths, monthsWithGaps));
            setIsLoadingOlderMonths(false);
            return true;
        }).catch((err) => {
            console.log('ERROR RecentReleasesTimelineMatrix older months response', err);
            setIsLoadingOlderMonths(false);
            return false;
        });
    };

    useEffect(() => {
        if (!months?.length || timelineMode === TIMELINE_MODES.RANGE) return;
        if (isApplyingURLStateRef.current && pendingURLTargetRef.current) {
            const requestedMonthKey = getMonthKeyFromDateString(pendingURLTargetRef.current);
            const requestedTarget = buildRecentReleasesTargetFromDate(
                months,
                timelineMode,
                pendingURLTargetRef.current,
                initialURLState.selectedMonthKey
            );

            if (requestedTarget) {
                setMonthWindowStartIndex(getMonthWindowStartIndexForTarget(months, monthWindowSize, requestedTarget.monthKey));
                setSelectedDay(requestedTarget.selectedDay);
                setSelectedTimelineTarget(requestedTarget.selectedTimelineTarget);
                setSelectedMonthKey(requestedTarget.monthKey);
                pendingURLTargetRef.current = null;
                isApplyingURLStateRef.current = false;
                return;
            }

            if (
                requestedMonthKey &&
                oldestLoadedMonth &&
                compareMonthKeys(requestedMonthKey, oldestLoadedMonth) < 0 &&
                compareMonthKeys(requestedMonthKey, OLDEST_NAVIGABLE_MONTH) >= 0 &&
                !isLoadingOlderMonths
            ) {
                loadOlderMonths();
                return;
            }

            pendingURLTargetRef.current = null;
            isApplyingURLStateRef.current = false;
        }

        if (pendingFocusMonthRef.current?.timelineMode === timelineMode) {
            const { monthKey, range } = pendingFocusMonthRef.current;
            const focusSelection = buildTimelineSelectionForRange(months, timelineMode, range);
            if (focusSelection) {
                pendingFocusMonthRef.current = null;
                setMonthWindowStartIndex(getMonthWindowStartIndexForTarget(months, monthWindowSize, focusSelection.selectedMonthKey || monthKey));
                setSelectedDay(focusSelection.selectedDay);
                setSelectedTimelineTarget(focusSelection.selectedTimelineTarget);
                setSelectedMonthKey(focusSelection.selectedMonthKey);
                return;
            }
            if (
                oldestLoadedMonth &&
                compareMonthKeys(monthKey, oldestLoadedMonth) < 0 &&
                compareMonthKeys(monthKey, OLDEST_NAVIGABLE_MONTH) >= 0
            ) {
                if (!isLoadingOlderMonths) loadOlderMonths();
                return;
            }
            pendingFocusMonthRef.current = null;
        }

        if (pendingTimelineSelectionRef.current?.timelineMode === timelineMode) {
            const {
                selectedDay: pendingSelectedDay = null,
                selectedTimelineTarget: pendingSelectedTimelineTarget = null,
                selectedMonthKey: pendingSelectedMonthKey = null
            } = pendingTimelineSelectionRef.current;
            setSelectedDay(pendingSelectedDay);
            setSelectedTimelineTarget(pendingSelectedTimelineTarget);
            setSelectedMonthKey(pendingSelectedMonthKey);
            pendingTimelineSelectionRef.current = null;
            return;
        }

        if (timelineMode === TIMELINE_MODES.DAILY) {
            if (selectedDay?.key) {
                setSelectedTimelineTarget(selectedDay);
                setSelectedMonthKey(getMonthKeyFromDateString(selectedDay.key));
                return;
            }
            const firstDay = _.chain(months).pluck('days').flatten().find((day) => !!day).value() || null;
            setSelectedDay(firstDay);
            setSelectedTimelineTarget(firstDay);
            setSelectedMonthKey(getMonthKeyFromDateString(firstDay?.key));
            return;
        }
        if (timelineMode === TIMELINE_MODES.WEEKLY) {
            const firstWeek = _.chain(months)
                .map((month) => buildWeekBucketsForMonth(month, months))
                .flatten()
                .find((week) => (week?.count || 0) > 0)
                .value() || null;
            const firstWeekMonth = _.find(months, (month) => _.find(month.weeks || buildWeekBucketsForMonth(month, months), (week) => week?.key === firstWeek?.key)) || null;
            setSelectedDay(null);
            setSelectedTimelineTarget(firstWeek);
            setSelectedMonthKey(firstWeekMonth?.value || getMonthKeyFromDateString(firstWeek?.from));
            return;
        }
        const firstMonth = _.find(months, (month) => (month?.count || 0) > 0) || null;
        setSelectedDay(null);
        setSelectedMonthKey(firstMonth?.value || null);
        setSelectedTimelineTarget(firstMonth ? {
            key: `month-${firstMonth.value}`,
            fullLabel: firstMonth.label,
            browseQuery: firstMonth.browseQuery
        } : null);
    }, [timelineMode, months, monthWindowSize, oldestLoadedMonth, isLoadingOlderMonths]);

    useEffect(() => {
        if (isLoading || isApplyingURLStateRef.current || (timelineMode === TIMELINE_MODES.RANGE && customPreviewTarget)) return;
        syncRecentReleasesURLState({
            timelineMode,
            selectedDate: getURLDateForSelectedTarget(timelineMode, selectedDay, baseTimelineTarget),
            selectedMonthKey,
            selectedMonths,
            selectedPeriods,
            customRange
        });
    }, [isLoading, timelineMode, selectedDay, baseTimelineTarget, selectedMonthKey, selectedPeriods, selectedMonths, customRange, customPreviewTarget]);

    if (isLoading) {
        return (
            <div className="recent-releases-page">
                <div className="recent-releases-timeline-column card recent-releases-loading-card">
                    <div className="card-body">
                        <h3 className="recent-releases-title">Recently Released Files</h3>
                        <p className="recent-releases-subtitle mb-2">
                            Select a time range below to view files
                        </p>
                        <div className="recent-releases-divider" />
                        <div className="release-view-mode-toggle mb-2">
                            <button type="button" className={`btn btn-sm ${timelineMode === TIMELINE_MODES.DAILY ? 'btn-primary active' : 'btn-outline-primary'}`} disabled>
                                Daily
                            </button>
                            <button type="button" className={`btn btn-sm ${timelineMode === TIMELINE_MODES.WEEKLY ? 'btn-primary active' : 'btn-outline-primary'}`} disabled>
                                Weekly
                            </button>
                            <button type="button" className={`btn btn-sm ${timelineMode === TIMELINE_MODES.MONTHLY ? 'btn-primary active' : 'btn-outline-primary'}`} disabled>
                                Monthly
                            </button>
                        </div>
                        <div className="release-month-nav recent-releases-loading-nav">
                            <button type="button" className="btn btn-outline-secondary btn-sm" disabled>
                                <i className="icon icon-chevron-left fas" />
                                <span>Older</span>
                            </button>
                            <button type="button" className="btn btn-outline-secondary btn-sm" disabled>
                                <span>Newer</span>
                                <i className="icon icon-chevron-right fas" />
                            </button>
                        </div>
                        <div className="recent-releases-loading-spinner-wrap">
                            <i className="icon fas icon-spinner icon-spin"></i>
                        </div>
                    </div>
                </div>
                <div className="recent-releases-matrix-column card recent-releases-loading-card">
                    <div className="card-body">
                        <div className="recent-releases-matrix-header">
                            <div>
                                <h3 className="recent-releases-title mb-0">
                                    {timelineMode === TIMELINE_MODES.DAILY ? 'Release Day Details' : null}
                                    {timelineMode === TIMELINE_MODES.WEEKLY ? 'Release Week Details' : null}
                                    {timelineMode === TIMELINE_MODES.MONTHLY || timelineMode === TIMELINE_MODES.RANGE ? 'Release Details' : null}
                                </h3>
                                <p className="recent-releases-subtitle mb-0">Loading recent release data...</p>
                            </div>
                        </div>
                        <div className="recent-releases-divider" />
                        <div className="recent-releases-loading-spinner-wrap recent-releases-loading-spinner-wrap-right">
                            <i className="icon fas icon-spinner icon-spin"></i>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (!months || months.length === 0) {
        return (
            <div className="recent-releases-page">
                <div className="recent-releases-empty alert alert-info mb-0">
                    No recently released files were found for the configured period.
                </div>
            </div>
        );
    }

    const detailsHeading =
        timelineMode === TIMELINE_MODES.DAILY ? 'Release Day Details'
            : timelineMode === TIMELINE_MODES.WEEKLY ? 'Release Week Details'
                : 'Release Details';

    return (
        <div className="recent-releases-page">
            <div className="recent-releases-timeline-column card">
                <div className="card-body">
                    <h3 className="recent-releases-title">Recently Released Files</h3>
                    <p className="recent-releases-subtitle mb-2">
                        Select a time range below to view files
                    </p>
                    <div className="recent-releases-divider" />
                    <div className="release-view-mode-toggle mb-2">
                        <button
                            type="button"
                            className={`btn btn-sm ${timelineMode === TIMELINE_MODES.DAILY ? 'btn-primary active' : 'btn-outline-primary'}`}
                            onClick={() => handleTimelineModeChange(TIMELINE_MODES.DAILY)}>
                            Daily
                        </button>
                        <button
                            type="button"
                            className={`btn btn-sm ${timelineMode === TIMELINE_MODES.WEEKLY ? 'btn-primary active' : 'btn-outline-primary'}`}
                            onClick={() => handleTimelineModeChange(TIMELINE_MODES.WEEKLY)}>
                            Weekly
                        </button>
                        <button
                            type="button"
                            className={`btn btn-sm ${timelineMode === TIMELINE_MODES.MONTHLY ? 'btn-primary active' : 'btn-outline-primary'}`}
                            onClick={() => handleTimelineModeChange(TIMELINE_MODES.MONTHLY)}>
                            Monthly
                        </button>
                        <button
                            type="button"
                            className={`btn btn-sm ${timelineMode === TIMELINE_MODES.RANGE ? 'btn-primary active' : 'btn-outline-primary'}`}
                            aria-pressed={timelineMode === TIMELINE_MODES.RANGE}
                            onClick={() => handleTimelineModeChange(TIMELINE_MODES.RANGE)}>
                            Custom
                        </button>
                    </div>
                    {timelineMode === TIMELINE_MODES.RANGE ? (
                        // data-bypass keeps App's global GET-form handler from navigating to the bare page URL.
                        <form className="release-custom-range" data-bypass="true" onSubmit={(event) => {
                            event.preventDefault();
                            const range = getDateRangeSelection(draftRange.from, draftRange.to);
                            if (!range) {
                                setRangeError('Enter a valid start and end date.');
                                return;
                            }
                            setRangeError('');
                            setCustomPreviewTarget(null);
                            setCustomRange({ from: range.from, to: range.to });
                        }}>
                            <div className="release-range-inputs"><label>From<input required type="date" className="form-control" value={draftRange.from} onChange={(event) => setDraftRange({ ...draftRange, from: event.target.value })} /></label>
                                <label>To<input required type="date" className="form-control" min={draftRange.from} value={draftRange.to} onChange={(event) => setDraftRange({ ...draftRange, to: event.target.value })} /></label>
                                <button type="submit" className="btn btn-primary btn-xs">Apply Custom Date Range</button>
                            </div>
                            {rangeError ? <p role="alert">{rangeError}</p> : null}
                        </form>
                    ) : null}
                    {timelineMode !== TIMELINE_MODES.RANGE ? (
                        <div className="release-month-nav">
                            <button
                                type="button"
                                className="btn btn-outline-secondary btn-sm"
                                onClick={() => {
                                    if (hasLocalOlderMonths) {
                                        setMonthWindowStartIndex((idx) => Math.min(Math.max(0, months.length - monthWindowSize), idx + monthWindowSize));
                                        return;
                                    }
                                    loadOlderMonths().then((didLoad) => {
                                        if (didLoad) {
                                            setMonthWindowStartIndex((idx) => idx + monthWindowSize);
                                        }
                                    });
                                }}
                                disabled={isOlderButtonDisabled}>
                                <i className="icon icon-chevron-left fas" />
                                <span>{isLoadingOlderMonths ? 'Loading' : 'Older'}</span>
                            </button>
                            <button
                                type="button"
                                className="btn btn-outline-secondary btn-sm"
                                onClick={() => setMonthWindowStartIndex((idx) => Math.max(0, idx - monthWindowSize))}
                                disabled={!canGoToNewerMonths}>
                                <span>Newer</span>
                                <i className="icon icon-chevron-right fas" />
                            </button>
                        </div>
                    ) : null}
                    {timelineMode === TIMELINE_MODES.WEEKLY || timelineMode === TIMELINE_MODES.MONTHLY ? (
                        <p className="release-selection-prompt">
                            {isChecking ? `Select multiple ${timelineMode === TIMELINE_MODES.WEEKLY ? 'weeks' : 'months'} to view a wider date range` : null}
                        </p>
                    ) : null}
                    <div className={`recent-releases-months ${isChecking ? 'is-checking' : ''}`}>
                        {(timelineMode === TIMELINE_MODES.RANGE ? [] : visibleMonthsWithWeeks).map((month) => (
                            <section key={month.key} className="release-month-section">
                                {timelineMode !== TIMELINE_MODES.MONTHLY ? (
                                    <header className="release-month-header">
                                        <h4>{month.label}</h4>
                                        {month.browseQuery && month.count > 0 ? (
                                            <button
                                                type="button"
                                                className="count-badge count-badge-link"
                                                onClick={() => handleTimelineModeChange(TIMELINE_MODES.MONTHLY, month.value)}
                                                title={`Browse files released in ${month.label}`}>
                                                {month.count} {month.count === 1 ? 'File' : 'Files'}
                                            </button>
                                        ) : (
                                            <span className="count-badge">
                                                {month.count} {month.count === 1 ? 'File' : 'Files'}
                                            </span>
                                        )}
                                    </header>
                                ) : null}
                                {timelineMode === TIMELINE_MODES.DAILY ? (
                                    <React.Fragment>
                                        <div className="release-weekdays-grid">
                                            {WEEKDAY_LABELS.map((weekdayLabel) => (
                                                <span key={`${month.key}-${weekdayLabel}`} className="release-weekday-label">
                                                    {weekdayLabel}
                                                </span>
                                            ))}
                                        </div>
                                        <div className="release-calendar-grid">
                                            {buildCalendarCells(month.value, month.days).map((cell) => {
                                                if (cell.kind === 'padding') {
                                                    return <span key={cell.key} className="release-day-pad" aria-hidden="true"></span>;
                                                }
                                                const isSelected = activePeriods.includes(cell.key);
                                                const dayClasses = [
                                                    'release-day-btn',
                                                    cell.hasData ? 'has-data' : 'no-data',
                                                    isSelected ? 'selected' : ''
                                                ].filter(Boolean).join(' ');
                                                return (
                                                    <button
                                                        key={cell.key}
                                                        type="button"
                                                        className={dayClasses}
                                                        onClick={cell.hasData ? () => selectPeriod(cell.data, month.value) : undefined}
                                                        aria-pressed={isSelected}
                                                        disabled={!cell.hasData}
                                                        title={cell.fullLabel}>
                                                        <span className="day-num">{cell.dayNumber}</span>
                                                        {cell.hasData ? (
                                                            <span className="day-count">{formatCalendarDayCount(cell.count)}</span>
                                                        ) : null}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </React.Fragment>
                                ) : null}
                                {timelineMode === TIMELINE_MODES.WEEKLY ? (
                                    <div className="release-bucket-list">
                                        {(month.weeks || []).map((week) => (
                                            <ReleaseBucket
                                                key={week.key}
                                                label={week.label}
                                                count={formatCalendarDayCount(week.count)}
                                                isSelected={activePeriods.includes(week.from)}
                                                onSelect={() => selectPeriod(week, month.value)}
                                                isChecking={isChecking}
                                                onToggle={() => handleCheck(activePeriods.includes(week.from), () => selectPeriod(week, month.value, true))}
                                            />
                                        ))}
                                    </div>
                                ) : null}
                                {timelineMode === TIMELINE_MODES.MONTHLY ? (
                                    <div className="release-bucket-list">
                                        <ReleaseBucket
                                            label={month.label}
                                            count={month.count}
                                            isSelected={activeMonths.includes(month.value)}
                                            onSelect={() => selectMonth(month.value)}
                                            isChecking={isChecking}
                                            onToggle={() => handleCheck(activeMonths.includes(month.value), () => selectMonth(month.value, true))}
                                        />
                                    </div>
                                ) : null}
                            </section>
                        ))}
                    </div>
                    {timelineMode !== TIMELINE_MODES.RANGE && selectedCount > 1 ? (
                        <div className="release-selection-reset">
                            <button type="button" aria-label="Reset selection" onClick={resetSelection}>Reset</button>
                        </div>
                    ) : null}
                </div>
            </div>
            <div className="recent-releases-matrix-column card">
                <div className="card-body">
                    <div className="recent-releases-matrix-header">
                        <div>
                            {/* Put the selected period in the heading so the date stands out; fall back to the generic heading */}
                            <h3 className="recent-releases-title mb-0">
                                {selectedDayLabel ? `Released Files: ${selectedDayLabel}` : detailsHeading}
                            </h3>
                            {selectedDayLabel ? (
                                <p className="recent-releases-subtitle mb-0">{detailsHeading}</p>
                            ) : null}
                        </div>
                    </div>
                    <div className="recent-releases-divider" />
                    {!selectedTimelineTarget ? <p role="status">{timelineMode === TIMELINE_MODES.RANGE ? 'Choose a start and end date, then apply.' : 'Select one or more periods to view released files.'}</p> : null}
                    {selectedBrowseHref ? (
                        <div className="recent-releases-table-scroll">
                            <SelectedItemsController
                                key={`recent-releases-selection-${selectedTimelineTarget?.key || selectedBrowseHref}`}
                                context={selectedSearchContext}
                                href={selectedBrowseHref}
                                currentAction="multiselect">
                                <RecentReleasesFileTable
                                    key={`recent-releases-table-${selectedTimelineTarget?.key || 'default'}`}
                                    searchHref={selectedBrowseHref}
                                    href={selectedBrowseHref}
                                    session={session}
                                />
                            </SelectedItemsController>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
};

RecentReleasesTimelineMatrix.propTypes = {
    session: PropTypes.object
};

RecentReleasesTimelineMatrix.defaultProps = {
    session: null
};

export default React.memo(RecentReleasesTimelineMatrix, _.isEqual);
