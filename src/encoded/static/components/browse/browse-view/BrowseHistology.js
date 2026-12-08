import React, { useCallback, useState } from 'react';

import { SearchView as CommonSearchView } from '@hms-dbmi-bgm/shared-portal-components/es/components/browse/SearchView';
import { SelectionItemCheckbox } from '@hms-dbmi-bgm/shared-portal-components/es/components/browse/components/SelectedItemsController';

import { SelectAllFilesButton } from '../../static-pages/components/SelectAllAboveTableComponent';
import { BrowseViewControllerWithSelections } from '../../static-pages/components/TableControllerWithSelections';
import { BrowseViewAboveFacetListComponent } from './BrowseViewAboveFacetListComponent';
import { BrowseViewAboveSearchTableControls } from './BrowseViewAboveSearchTableControls';
import { BrowseHistologyVizWrapper } from './BrowseHistologyVizWrapper';
import { HistologySlideTab } from './HistologySlideTab';
import { BROWSE_LINKS } from '../BrowseView';
import SlidingSidebarLayout from '../../shared/SlidingSidebarLayout';
import { transformedFacets, termTransformFxnWithOverrides } from '../SearchView';
import { columnExtensionMap as originalColExtMap } from '../columnExtensionMap';
import { compareTissueFacetTerms } from '../../util/data';
import { HISTOLOGY_FIELDS, getSlideDetails } from './histologyBrowseUtils';

// Most slide tabs open at once, so "View Selected" can't open hundreds of viewers
export const MAX_OPEN_SLIDES = 8;

export const HISTOLOGY_BROWSE_HIDE_FACETS = [
    'type',
    'status',
    'validation_errors.name',
    'pathology_reports.status',
    HISTOLOGY_FIELDS.fileSize,
];

const NotAvailable = () => <span className="value text-muted">n/a</span>;

const textOrNotAvailable = (text) =>
    text ? (
        <span className="value text-start" title={text}>
            {text}
        </span>
    ) : (
        <NotAvailable />
    );

/**
 * Columns of the histology browse table. Most read the image's embedded
 * pathology report, tissue sample, tissue and donor (see getSlideDetails).
 */
export function createBrowseHistologyColumnExtensionMap({
    selectedItems,
    onSelectItem,
    onResetSelectedItems,
    openSlide,
    userDownloadAccess,
}) {
    const columnExtensionMap = {
        ...originalColExtMap,
        '@type': {
            colTitle: (
                <SelectAllFilesButton
                    {...{ selectedItems, onSelectItem, onResetSelectedItems }}
                    type="checkbox"
                />
            ),
            hideTooltip: true,
            noSort: true,
            widthMap: { lg: 50, md: 50, sm: 50 },
            render: (result) => (
                <SelectionItemCheckbox
                    {...{ selectedItems, onSelectItem, result }}
                    isMultiSelect={true}
                />
            ),
        },
        display_title: {
            colTitle: 'View',
            noSort: true,
            hideTooltip: true,
            widthMap: { lg: 70, md: 70, sm: 70 },
            render: (result) => (
                <button
                    type="button"
                    className="btn btn-link histology-open-slide"
                    onClick={() => openSlide(result)}>
                    Open
                </button>
            ),
        },
        access_status: {
            colTitle: <i className="icon icon-lock fas" data-tip="Access" />,
            widthMap: { lg: 60, md: 60, sm: 60 },
            render: (result) =>
                result?.access_status === 'Protected' ? (
                    <span className="value">
                        <i className="icon icon-lock fas" data-tip="Protected" />
                    </span>
                ) : (
                    <span className="value text-start">{result?.access_status}</span>
                ),
        },
        [HISTOLOGY_FIELDS.sampleId]: {
            widthMap: { lg: 170, md: 160, sm: 150 },
            render: (result) => {
                const { sampleId } = getSlideDetails(result);
                return (
                    <span className="value text-start">
                        <button
                            type="button"
                            className="btn btn-link histology-open-slide"
                            onClick={() => openSlide(result)}>
                            {sampleId}
                        </button>
                    </span>
                );
            },
        },
        [HISTOLOGY_FIELDS.donor]: {
            widthMap: { lg: 100, md: 100, sm: 100 },
            render: (result) => {
                const { donor, donorId } = getSlideDetails(result);
                const protectedAtId = donor.protected_donor?.['@id'];
                const href =
                    userDownloadAccess?.['protected'] && protectedAtId
                        ? protectedAtId
                        : donor['@id'];
                return href ? (
                    <a href={href} target="_blank" rel="noreferrer noopener">
                        {donorId}
                    </a>
                ) : (
                    textOrNotAvailable(donorId)
                );
            },
        },
        [HISTOLOGY_FIELDS.tissue]: {
            widthMap: { lg: 220, md: 200, sm: 180 },
            render: (result) => textOrNotAvailable(getSlideDetails(result).tissueType),
        },
        [HISTOLOGY_FIELDS.donorAge]: {
            widthMap: { lg: 70, md: 70, sm: 70 },
            render: (result) => {
                const { age } = getSlideDetails(result);
                return age || age === 0 ? (
                    <span className="value text-center">{age}</span>
                ) : (
                    <NotAvailable />
                );
            },
        },
        [HISTOLOGY_FIELDS.donorSex]: {
            widthMap: { lg: 80, md: 80, sm: 80 },
            render: (result) => textOrNotAvailable(getSlideDetails(result).sex),
        },
        [HISTOLOGY_FIELDS.findings]: {
            widthMap: { lg: 220, md: 200, sm: 180 },
            render: (result) => {
                const { findings } = getSlideDetails(result);
                return findings.length > 0 ? (
                    textOrNotAvailable(findings.join(' | '))
                ) : (
                    <span className="value text-start">None</span>
                );
            },
        },
        [HISTOLOGY_FIELDS.brainDiagnosis]: {
            widthMap: { lg: 300, md: 260, sm: 220 },
            render: (result) => textOrNotAvailable(getSlideDetails(result).brainDiagnosis),
        },
        [HISTOLOGY_FIELDS.notes]: {
            widthMap: { lg: 220, md: 200, sm: 180 },
            render: (result) => textOrNotAvailable(getSlideDetails(result).notes),
        },
        [HISTOLOGY_FIELDS.outcome]: {
            widthMap: { lg: 130, md: 130, sm: 130 },
            render: (result) => {
                const { outcome } = getSlideDetails(result);
                if (!outcome) return <NotAvailable />;
                return (
                    <span className="value">
                        <span
                            className="histology-outcome-badge"
                            data-outcome={outcome.toLowerCase()}>
                            {outcome}
                        </span>
                    </span>
                );
            },
        },
        [HISTOLOGY_FIELDS.unacceptableDescription]: {
            widthMap: { lg: 260, md: 240, sm: 200 },
            render: (result) =>
                textOrNotAvailable(getSlideDetails(result).unacceptableDescription),
        },
    };

    const columns = {
        '@type': { title: 'Selected' },
        display_title: { title: 'View' },
        access_status: { title: 'Access' },
        [HISTOLOGY_FIELDS.sampleId]: { title: 'Sample Image' },
        [HISTOLOGY_FIELDS.donor]: { title: 'Donor' },
        [HISTOLOGY_FIELDS.tissue]: { title: 'Tissue' },
        [HISTOLOGY_FIELDS.donorAge]: { title: 'Age' },
        [HISTOLOGY_FIELDS.donorSex]: { title: 'Sex' },
        [HISTOLOGY_FIELDS.findings]: { title: 'Unexpected/Pathogenic Finding' },
        [HISTOLOGY_FIELDS.brainDiagnosis]: {
            title: 'Brain - Final Neuropathological Diagnosis',
        },
        [HISTOLOGY_FIELDS.notes]: { title: 'Additional Notes' },
        [HISTOLOGY_FIELDS.outcome]: { title: 'Outcome' },
        [HISTOLOGY_FIELDS.unacceptableDescription]: {
            title: 'Unacceptable Description',
        },
    };

    return {
        columnExtensionMap,
        columns,
        hideFacets: HISTOLOGY_BROWSE_HIDE_FACETS,
    };
}

const BrowseHistologySearchTable = (props) => {
    const {
        context,
        currentAction,
        schemas,
        selectedItems,
        onSelectItem,
        onResetSelectedItems,
        openSlide,
        userDownloadAccess,
    } = props;

    const facets = transformedFacets(context, currentAction, schemas);
    const passProps = {
        ...props,
        context: { ...context, clear_filters: BROWSE_LINKS.histology },
    };
    const selectionProps = { selectedItems, onSelectItem, onResetSelectedItems };
    const selectedCount = selectedItems?.size || 0;

    const aboveTableComponent = (
        <BrowseViewAboveSearchTableControls
            topLeftChildren={
                <SelectAllFilesButton {...selectionProps} {...{ context }} />
            }>
            <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={selectedCount === 0}
                data-tip={`Opens up to ${MAX_OPEN_SLIDES} slides, each in its own tab`}
                onClick={() =>
                    [...selectedItems.values()]
                        .slice(0, MAX_OPEN_SLIDES)
                        .forEach((item) => openSlide(item))
                }>
                <i className="icon icon-microscope fas me-1" />
                View {selectedCount} Selected Slides
            </button>
        </BrowseViewAboveSearchTableControls>
    );

    const { columnExtensionMap, columns, hideFacets } =
        createBrowseHistologyColumnExtensionMap({
            ...selectionProps,
            openSlide,
            userDownloadAccess,
        });

    return (
        <CommonSearchView
            {...passProps}
            {...{
                columnExtensionMap,
                columns,
                hideFacets,
                facets,
                aboveTableComponent,
            }}
            tableColumnClassName="results-column col"
            facetColumnClassName="facets-column col-auto"
            facetListSortFxns={{ [HISTOLOGY_FIELDS.tissue]: compareTissueFacetTerms }}
            aboveFacetListComponent={<BrowseViewAboveFacetListComponent />}
            useCustomSelectionController
            hideStickyFooter
            isFullscreen={false}
            toggleFullScreen={() => {}}
            renderDetailPane={null}
            termTransformFxn={termTransformFxnWithOverrides(facets)}
            separateSingleTermFacets={false}
            rowHeight={31}
            openRowHeight={40}
        />
    );
};

const BROWSE_TAB = 'browse';

const HISTOLOGY_BREADCRUMBS = [
    { display_title: 'Home', href: '/' },
    { display_title: 'Data' },
    { display_title: 'Browse By Tissue Histology' },
];

/**
 * Breadcrumbs and title, with the same markup as the File, Donor and
 * Publication pages' headers (e.g. PublicDonorViewTitle) so they share styles.
 */
const HistologyViewTitle = ({
    title,
    breadcrumbs = HISTOLOGY_BREADCRUMBS,
    className = '',
}) => (
    <div className={'view-title container-wide' + (className ? ' ' + className : '')}>
        <nav className="view-title-navigation">
            <ul className="breadcrumb-list">
                {breadcrumbs.map(({ display_title, href, onClick }, i, arr) => (
                    <li className="breadcrumb-list-item" key={display_title}>
                        <a
                            className={
                                'breadcrumb-list-item-link link-underline-hover' +
                                (href ? '' : ' no-link')
                            }
                            href={href}
                            onClick={onClick}>
                            {display_title}
                        </a>
                        {i < arr.length - 1 ? (
                            <i className="icon icon-fw icon-angle-right fas" />
                        ) : null}
                    </li>
                ))}
            </ul>
        </nav>
        <h1 className="view-title-text">{title}</h1>
    </div>
);

/**
 * Tab bar above the page, with the same markup and styles as item pages' tabs
 * (see item-pages/components/TabView.js). Slide tabs can be closed, which
 * TabView doesn't support, so the open tabs are kept in this page's state.
 */
const HistologyTabsBar = ({ openSlides, activeTab, setActiveTab, closeSlide }) => (
    <div className="tabs-bar-outer">
        <div className="tabs-bar" role="tablist">
            <a
                href="#browse"
                role="tab"
                aria-selected={activeTab === BROWSE_TAB}
                className={
                    'tab-item clickable' +
                    (activeTab === BROWSE_TAB ? ' active' : '')
                }
                onClick={(e) => {
                    // Like TabView's tabs, switch in place instead of following the link
                    e.preventDefault();
                    setActiveTab(BROWSE_TAB);
                }}>
                <span>Tissue Histology Browser</span>
            </a>
            {openSlides.map((slide) => {
                const { sampleId } = getSlideDetails(slide);
                const isActive = activeTab === slide.uuid;
                return (
                    <div
                        key={slide.uuid}
                        role="tab"
                        aria-selected={isActive}
                        className={
                            'tab-item clickable slide-tab' +
                            (isActive ? ' active' : '')
                        }>
                        <button
                            type="button"
                            className="slide-tab-label"
                            onClick={() => setActiveTab(slide.uuid)}>
                            <i className="icon icon-image fas" />
                            <span>{sampleId}</span>
                        </button>
                        <button
                            type="button"
                            className="slide-tab-close"
                            aria-label={`Close ${sampleId}`}
                            onClick={() => closeSlide(slide.uuid)}>
                            <i className="icon icon-xmark fas" />
                        </button>
                    </div>
                );
            })}
        </div>
    </div>
);

/**
 * Browse by Tissue Histology. The tab bar sits above the breadcrumbs, where
 * item pages show theirs: the first tab is the browse page itself, and each
 * opened slide gets its own closable viewer tab. The browse tab stays mounted
 * while hidden so its scroll position, selection and charts survive tab
 * switches.
 * @param {Object} props BrowseView props, plus the browse links `sidebar`
 */
export const BrowseHistologyPage = (props) => {
    const { context, href, session, userDownloadAccess, sidebar } = props;
    const [openSlides, setOpenSlides] = useState([]);
    const [activeTab, setActiveTab] = useState(BROWSE_TAB);

    const openSlide = useCallback((result) => {
        if (!result?.uuid) return;
        setOpenSlides((slides) =>
            slides.some((slide) => slide.uuid === result.uuid) ||
            slides.length >= MAX_OPEN_SLIDES
                ? slides
                : [...slides, result]
        );
        setActiveTab(result.uuid);
    }, []);

    const closeSlide = (uuid) => {
        setOpenSlides((slides) => slides.filter((slide) => slide.uuid !== uuid));
        if (activeTab === uuid) setActiveTab(BROWSE_TAB);
    };

    const activeSlide = openSlides.find((slide) => slide.uuid === activeTab);

    // Plain clicks switch back to the browse tab, keeping open slides and filters, while modified clicks follow the link
    const onBrowseCrumbClick = (e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
            return;
        }
        e.preventDefault();
        setActiveTab(BROWSE_TAB);
    };

    return (
        <div className="histology-browse">
            <HistologyTabsBar
                {...{ openSlides, activeTab, setActiveTab, closeSlide }}
            />
            {activeSlide ? (
                <HistologyViewTitle
                    title="Tissue Overview"
                    className="slide-view-title"
                    breadcrumbs={[
                        ...HISTOLOGY_BREADCRUMBS.slice(0, -1),
                        {
                            ...HISTOLOGY_BREADCRUMBS[HISTOLOGY_BREADCRUMBS.length - 1],
                            href,
                            onClick: onBrowseCrumbClick,
                        },
                        { display_title: getSlideDetails(activeSlide).sampleId },
                    ]}
                />
            ) : (
                <HistologyViewTitle title="SMaHT Production Data" />
            )}
            <div
                className="histology-browse-panel"
                role="tabpanel"
                hidden={activeTab !== BROWSE_TAB}>
                <SlidingSidebarLayout openByDefault={false}>
                    {sidebar}
                    <div className="browse-body">
                        <BrowseHistologyVizWrapper {...{ context, href, session }} />
                        <hr />
                        <BrowseViewControllerWithSelections {...props}>
                            <BrowseHistologySearchTable
                                openSlide={openSlide}
                                userDownloadAccess={userDownloadAccess}
                            />
                        </BrowseViewControllerWithSelections>
                    </div>
                </SlidingSidebarLayout>
            </div>
            {/* Open slides stay mounted while hidden so their viewers keep loaded tiles and position */}
            {openSlides.map((slide) => (
                <div
                    key={slide.uuid}
                    className="histology-browse-panel slide-panel"
                    role="tabpanel"
                    hidden={activeTab !== slide.uuid}>
                    <HistologySlideTab
                        slide={slide}
                        onAddImage={() => setActiveTab(BROWSE_TAB)}
                    />
                </div>
            ))}
        </div>
    );
};
