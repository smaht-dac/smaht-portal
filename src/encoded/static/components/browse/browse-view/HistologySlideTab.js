import React, { useEffect, useState } from 'react';

import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import { TissueHistologyBrowser } from '../../item-pages/components/TissueHistologyBrowser';
import { DonorThumbnail } from '../../shared/DonorThumbnail';
import {
    formatPathologicFindings,
    formatReportTissues,
    getSlideDetails,
    getTissueName,
} from './histologyBrowseUtils';

const loadJSON = (href) =>
    new Promise((resolve) => {
        ajax.load(href, resolve, 'GET', () => resolve(null));
    });

const withFrame = (atId, frame) =>
    atId ? `${atId}${atId.includes('?') ? '&' : '?'}frame=${frame}` : null;

/**
 * Loads what the slide tab shows: the image (when the row came from "Select
 * All" and lacks embedded fields), then its pathology report, tissue and donor
 * @param {Object} slide HistologyImage search result
 * @returns {{ details: Object, imageLoaded: boolean, report: Object, tissue: Object, donor: Object }}
 */
function useSlideRecords(slide) {
    const [records, setRecords] = useState(() => {
        return {
            details: getSlideDetails(slide),
            imageLoaded: Boolean(slide.pathology_reports),
            report: null,
            tissue: null,
            donor: null,
        };
    });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const image = slide.pathology_reports
                ? slide
                : (await loadJSON(slide['@id'])) || slide;
            const details = getSlideDetails(image);
            // The viewer only needs the image's tiled image URL, so it can start before the report loads
            if (!cancelled) {
                setRecords((prev) => {
                    return { ...prev, details, imageLoaded: true };
                });
            }
            const [report, tissue, donor] = await Promise.all([
                details.reportAtId
                    ? loadJSON(withFrame(details.reportAtId, 'object'))
                    : null,
                details.tissueAtId
                    ? loadJSON(withFrame(details.tissueAtId, 'object'))
                    : null,
                details.donor['@id']
                    ? loadJSON(withFrame(details.donor['@id'], 'object'))
                    : null,
            ]);
            if (!cancelled) {
                setRecords({
                    details,
                    imageLoaded: true,
                    report,
                    tissue,
                    donor,
                });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [slide]);

    return records;
}

const PanelRow = ({ label, children, muted = false }) => (
    <div className="panel-row">
        <div className="panel-row-label">{label}</div>
        <div className={'panel-row-value' + (muted ? ' muted' : '')}>
            {children}
        </div>
    </div>
);

const valueOrNotAvailable = (value) =>
    value || value === 0 ? value : <span className="muted">n/a</span>;

// One tissue per line, e.g. "0-10% Epidermis"
const TissueLines = ({ tissues }) =>
    tissues.length > 0
        ? tissues.map((label) => <div key={label}>{label}</div>)
        : valueOrNotAvailable(null);

/**
 * Collapsible pathology report shown over the left of the slide: the sample,
 * tissue details and the report's outcome and findings
 */
const PathologyReportPanel = ({ details, report, tissue, donor }) => {
    const [isOpen, setIsOpen] = useState(true);
    const targetTissues = formatReportTissues(
        report?.target_tissues,
        'target_tissue'
    );
    const nonTargetTissues = formatReportTissues(
        report?.non_target_tissues,
        'non_target_tissue'
    );
    const findings = formatPathologicFindings(report?.pathologic_findings);
    const outcome = report?.outcome || details.outcome;
    const sexInitial = (donor?.sex || details.sex || '').charAt(0);
    const age = donor?.age ?? details.age;

    return (
        <div className="pathology-report-panel">
            <div className="panel-scroll">
                <button
                    type="button"
                    className="panel-card panel-header"
                    aria-expanded={isOpen}
                    onClick={() => setIsOpen(!isOpen)}>
                    <DonorThumbnail
                        className="panel-donor"
                        donorId={details.donorId}
                        age={age}
                        sex={sexInitial}
                    />
                    <span className="panel-title">
                        Pathology
                        <br />
                        Report
                    </span>
                    <i
                        className={
                            'icon fas ' +
                            (isOpen ? 'icon-caret-up' : 'icon-caret-down')
                        }
                    />
                </button>
                {isOpen && (
                    <>
                        <div className="panel-card">
                            <h5>{details.sampleId}</h5>
                            <PanelRow label="Sample Size">
                                {tissue?.size
                                    ? `${tissue.size} ${tissue.size_unit || ''}`
                                    : valueOrNotAvailable(null)}
                            </PanelRow>
                        </div>
                        <div className="panel-card">
                            <h5>Tissue Details</h5>
                            <PanelRow label="Target Tissue">
                                <TissueLines tissues={targetTissues} />
                            </PanelRow>
                            <PanelRow label="Non-Target Tissue">
                                <TissueLines tissues={nonTargetTissues} />
                            </PanelRow>
                            <PanelRow label="Autolysis">
                                {valueOrNotAvailable(
                                    report?.tissue_autolysis_score
                                )}
                            </PanelRow>
                            <PanelRow label="Ischemic Time">
                                {tissue?.ischemic_time ||
                                tissue?.ischemic_time === 0
                                    ? `${tissue.ischemic_time} hours`
                                    : valueOrNotAvailable(null)}
                            </PanelRow>
                        </div>
                        <div className="panel-card">
                            <h5>Tissue Pathology</h5>
                            <PanelRow label="Outcome">
                                {outcome ? (
                                    <span
                                        className="histology-outcome-badge"
                                        data-outcome={outcome.toLowerCase()}>
                                        {outcome}
                                    </span>
                                ) : (
                                    valueOrNotAvailable(null)
                                )}
                            </PanelRow>
                            {report?.unacceptable_description && (
                                <PanelRow label="Reason">
                                    {report.unacceptable_description}
                                </PanelRow>
                            )}
                            {findings.length > 0 && (
                                <>
                                    <h6>Unexpected / Pathogenic Findings</h6>
                                    {findings.map(({ type, value, present }) => (
                                        <PanelRow
                                            key={type}
                                            label={type}
                                            muted={!present}>
                                            {value}
                                        </PanelRow>
                                    ))}
                                </>
                            )}
                            {report?.final_neuropathological_diagnosis && (
                                <>
                                    <h6>Final Neuropathological Diagnosis</h6>
                                    <p className="panel-text">
                                        {report.final_neuropathological_diagnosis}
                                    </p>
                                </>
                            )}
                            {report?.additional_notes && (
                                <>
                                    <h6>Additional Notes</h6>
                                    <p className="panel-text">
                                        {report.additional_notes}
                                    </p>
                                </>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

/**
 * One opened slide: its name and donor, download link, and the slide viewer
 * with the pathology report over it
 * @param {Object} props
 * @param {Object} props.slide HistologyImage search result
 * @param {Function} props.onAddImage returns to the browse tab to open another slide
 */
export const HistologySlideTab = ({ slide, onAddImage }) => {
    const { details, imageLoaded, report, tissue, donor } =
        useSlideRecords(slide);

    const tissueName = [
        tissue?.preservation_type,
        getTissueName(tissue?.tissue_type || details.tissueType),
    ]
        .filter(Boolean)
        .join(' ');
    const donorNotes = [
        donor?.sex || details.sex,
        (donor?.age ?? details.age) != null &&
            `${donor?.age ?? details.age} years old`,
        donor?.hardy_scale != null && `Hardy Scale ${donor.hardy_scale}`,
    ]
        .filter(Boolean)
        .join(', ');

    return (
        <div className="tissue-overview-page histology-slide-tab">
            <div className="view-content">
                <div className="data-group data-row header">
                    <h1 className="header-text">
                        <strong>{details.sampleId}</strong>
                        {tissueName ? `: ${tissueName}` : ''}
                    </h1>
                    <div className="header-actions">
                        <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm add-image-button"
                            onClick={onAddImage}>
                            <i className="icon icon-image fas" />
                            Add Another Image
                        </button>
                        {details.href ? (
                            <a
                                className="download-button btn btn-primary btn-sm"
                                href={details.href}
                                download>
                                <i className="icon icon-download fas" />
                                Download Histology Image
                            </a>
                        ) : (
                            <button
                                type="button"
                                className="download-button btn btn-primary btn-sm"
                                disabled
                                title="Not available">
                                <i className="icon icon-download fas" />
                                Download Histology Image
                            </button>
                        )}
                    </div>
                </div>
                <div className="data-group data-row">
                    <div className="datum description">
                        <span className="datum-title">Donor Notes</span>
                        <span className="vertical-divider">|</span>
                        <span className="datum-value">
                            {details.donorId}
                            {donorNotes ? `: ${donorNotes}` : ''}
                        </span>
                    </div>
                </div>
                <div className="histology-slide-viewer">
                    {!imageLoaded && (
                        <div className="histology-slide-status">
                            <i className="icon icon-circle-notch icon-spin fas" />{' '}
                            Loading slide
                        </div>
                    )}
                    {imageLoaded && !details.tiledImageUrl && (
                        <div className="histology-slide-status">
                            <h4>{details.sampleId}</h4>
                            <p>
                                This slide has not been processed for viewing
                                yet.
                            </p>
                        </div>
                    )}
                    {imageLoaded && details.tiledImageUrl && (
                        <TissueHistologyBrowser
                            tileSource={details.tiledImageUrl}
                            panel={
                                <PathologyReportPanel
                                    {...{ details, report, tissue, donor }}
                                />
                            }
                        />
                    )}
                </div>
            </div>
        </div>
    );
};
