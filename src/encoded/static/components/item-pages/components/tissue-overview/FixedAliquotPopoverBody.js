'use strict';

import React from 'react';
import { AliquotInfoCard } from './helpers';
import { FixedSamplesTable } from './FrozenAliquotPopoverBody';

// Body of the (wide) popover a Fixed slice opens -- same two-column layout as
// FrozenAliquotPopoverBody.js. Left: the slice's place in the block above
// the donor/tissue/aliquot card. Right: the same "Fixed Tissue - Tissue
// Data" table the Frozen popover shows, listing every Fixed sample the
// donor's sequenced (Frozen) aliquots are linked to, with this slice's own
// row kept marked.
// Presentational only -- AliquotVisualization.js owns the popover itself.
export default function FixedAliquotPopoverBody({
    sequenceLabel,
    donorLabel,
    tissueLabel,
    // [{ fixed_sample_external_id, pathology_reports }] -- see
    // AliquotVisualization.js's fixedSampleEntries.
    fixedSampleEntries = [],
    // This slice's own external_id, to mark its row.
    selectedExternalId = null,
    // Optional -- see helpers.js's openPathologyReport.
    onPathologyReportClick = null,
    // Optional -- see AliquotVisualization.js's prop of the same name.
    tissueCodeLabels = null,
    // Optional -- see FrozenAliquotPopoverBody.js.
    histologyImageIdsByReportId = null,
    // Optional -- see FrozenAliquotPopoverBody.js's FixedSamplesTable.
    findingCountByReportId = null,
    // Optional read-only AliquotVisualization showing where this slice sits
    // in the block (AliquotVisualization.js passes it in).
    positionViz = null,
}) {
    return (
        <div className="aliquot-detail-layout">
            <div className="aliquot-detail-left">
                {/* Extra room above/below so the diagram isn't crowded by the
                    header and the info card (designer review 2026-12). */}
                {positionViz ? <div className="aliquot-detail-position-viz">{positionViz}</div> : null}
                <AliquotInfoCard
                    donorLabel={donorLabel}
                    specimenLabel="Fixed"
                    tissueLabel={tissueLabel}
                    aliquotLabel={sequenceLabel}
                    tissueCodeLabels={tissueCodeLabels}
                />
            </div>
            <div className="aliquot-detail-right">
                <section className="aliquot-detail-section">
                    <h4 className="aliquot-detail-section-title">Fixed Tissue - Tissue Data</h4>
                    <FixedSamplesTable
                        entries={fixedSampleEntries}
                        selectedExternalId={selectedExternalId}
                        onPathologyReportClick={onPathologyReportClick}
                        histologyImageIdsByReportId={histologyImageIdsByReportId}
                        findingCountByReportId={findingCountByReportId}
                    />
                </section>
            </div>
        </div>
    );
}
