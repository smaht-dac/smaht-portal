'use strict';

import React, { useEffect, useId, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Popover, PopoverBody, PopoverHeader } from 'react-bootstrap';
import { Overlay } from 'react-bootstrap';
import { ALIQUOT_POPOVER_POPPER_CONFIG, dedupePathologyReportEntries, isTpcSubmissionCenter } from './helpers';
import FixedAliquotPopoverBody from './FixedAliquotPopoverBody';
import FrozenAliquotPopoverBody, { CORE_DOT_COLOR_PALETTE } from './FrozenAliquotPopoverBody';

// Exported so other views can reference the same Fixed/Frozen colors
// (e.g. BrowseTissueVizWrapper.js's cohort charts) without redeclaring them
// and risking the two falling out of sync.
export const SLICE_TYPE_STYLES = {
    pink: {
        label: 'Fixed',
        front: '#F2C4A8',
        top: '#F8D9C6',
        side: '#E6B18C',
        border: '#9D6A45',
        idPrefix: '3J',
        caption: 'Tissue metadata from pathology reports.',
    },
    yellow: {
        label: 'Frozen',
        front: '#CFE89B',
        top: '#E3F3BE',
        side: '#B6D978',
        border: '#6C8A42',
        idPrefix: '3I',
        caption: 'Core and DNA/RNA metadata from sequencing.',
    },
};

// A fixed template (see helpers.js's getBivalvedTemplate/
// getMedialLateralTemplate/getStripTemplate) always includes every
// position, whether or not this donor has a real aliquot there yet
// (isPlaceholder) -- these render as inert, not clickable (no popover data
// to show), and visually muted vs. the real Fixed/Frozen colors. Each type
// is mixed toward one shared neutral grey (only a faint warm/cool tint left
// per type, luminance kept close between the two) so it reads as clearly
// muted/"disabled" first, with the type only a secondary, closer-look cue.
const PLACEHOLDER_SLICE_STYLES = {
    pink: {
        front: '#BEB7B3',
        top: '#BFBBBA',
        side: '#BBB3AD',
        border: '#ABA39D',
    },
    yellow: {
        front: '#B6BFB0',
        top: '#BAC1B8',
        side: '#B1BBA8',
        border: '#A0AA9C',
    },
};

// Mixes a "#RRGGBB" color `amount` (0..1) of the way toward `toward`.
const mixHex = (hex, toward, amount) => {
    const channels = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [a, b] = [channels(hex), channels(toward)];
    return '#' + a.map((c, i) => Math.round(c + (b[i] - c) * amount).toString(16).padStart(2, '0')).join('');
};

// The read-only mini copy (see readOnly) keeps full color only on the open
// slice. Every other real slice is a washed-out tint of its own type color
// -- still telling Fixed from Frozen -- and placeholders (no data yet) a flat
// neutral grey, so the two don't read alike.
const WASHED_SLICE_STYLES = Object.fromEntries(
    Object.entries(SLICE_TYPE_STYLES).map(([type, styles]) => [
        type,
        {
            front: mixHex(styles.front, '#F4F5F6', 0.45),
            top: mixHex(styles.top, '#F4F5F6', 0.45),
            side: mixHex(styles.side, '#F4F5F6', 0.45),
            border: mixHex(styles.border, '#C3C8CD', 0.6),
        },
    ])
);
const DIMMED_PLACEHOLDER_STYLES = {
    front: '#DDE0E3',
    top: '#E6E8EA',
    side: '#D3D7DB',
    border: '#B9BFC5',
};

// The read-only mini copy's rendered width -- the popover's left column,
// which .aliquot-visualization--mini .aliquot-canvas fills (_item-pages.scss).
// Its slice numbers are sized against it, since the whole SVG is scaled down
// to fit and a plain 12px label would shrink to an unreadable ~4px.
const MINI_CANVAS_WIDTH_PX = 332;
// Frozen popover: the mini sits under the core plate at ~80% of the column
// (design review 2026-12) -- .aliquot-frozen-visuals in _item-pages.scss.
const MINI_CANVAS_WIDTH_FROZEN_PX = 266;
const MINI_SLICE_LABEL_PX = 12;
// A 3-digit label ("004") is ~1.6em wide in the mini's label font (weight
// 500, see .aliquot-visualization--mini) -- the numbers shrink (all together)
// until they fit the narrowest slice with a little room on each side.
const MINI_SLICE_LABEL_MAX_EM_PER_WIDTH = 0.5;

const DEFAULT_FROZEN_CORE_POSITIONS = ['A1', 'C2'];

const PATHOLOGY_REPORT_PROPTYPE = PropTypes.oneOfType([
    PropTypes.string,
    PropTypes.shape({
        '@id': PropTypes.string,
        display_title: PropTypes.string,
        accession: PropTypes.string,
        outcome: PropTypes.oneOf(['Acceptable', 'Unacceptable']),
        unacceptable_description: PropTypes.string,
    }),
]);

function buildSliceGeometry({
    heightPx,
    depthX,
    depthY,
    slices,
    // Where this run of slices starts along the width axis, and what global
    // index its first slice should carry -- both default to 0 for a single
    // continuous box, but a bivalved split (see enableBivalvedSplit) calls
    // this twice, once per half, with the second half's offsetX pushed past
    // the first half's own width plus a gap, and its startIndex continuing
    // on from the first half's slice count (so `index` still lines up with
    // normalizedSlices/selectedSliceIndex regardless of grouping).
    offsetX = 0,
    startIndex = 0,
    // Where this run's own *front* edge sits, in the shared coordinate
    // system -- defaults to (0, depthY), i.e. this run's front is the whole
    // box's true front (the normal case, and a bivalved half's case, since
    // both start a fresh box at the true front). A medial/lateral layer
    // (see enableMedialLateralLayers) isn't a fresh box, though -- the
    // Medial (back) layer's own front is the Lateral layer's own back (at
    // the box's half-depth midline), not the box's true front, so it passes
    // a different originX/originY while keeping its own depthX/depthY at
    // half the box's total depth. This is what lets one shared box be cut
    // into two depth-wise layers instead of two side-by-side ones.
    originX = 0,
    originY = depthY,
}) {
    let currentX = offsetX;
    return slices.map((slice, i) => {
        const index = startIndex + i;
        const width = slice.widthPx;
        const x0 = currentX;
        const x1 = currentX + width;
        currentX = x1;
        const frontX0 = x0 + originX;
        const frontX1 = x1 + originX;
        const frontY = originY;
        const backX0 = frontX0 + depthX;
        const backX1 = frontX1 + depthX;
        const backY = originY - depthY;

        return {
            ...slice,
            index,
            frontPoints: `${frontX0},${frontY} ${frontX1},${frontY} ${frontX1},${frontY + heightPx} ${frontX0},${frontY + heightPx}`,
            topPoints: `${frontX0},${frontY} ${backX0},${backY} ${backX1},${backY} ${frontX1},${frontY}`,
            sidePoints: `${frontX1},${frontY} ${backX1},${backY} ${backX1},${backY + heightPx} ${frontX1},${frontY + heightPx}`,
            frontLabelX: frontX0 + width / 2,
            frontLabelY: frontY + heightPx / 2,
            // Centroid of the top face's 4 corners -- only meaningful for a
            // slice with no visible front face of its own (a medial layer
            // slice, see hideFrontFace below), whose sequence number has to
            // sit on the top face instead. Nudged a few px right of the
            // exact arithmetic centroid -- the parallelogram's own skew
            // (front-left corner further left than the shape visually reads
            // as "centered" around) otherwise put the number right up
            // against the slice's left edge.
            topLabelX: (frontX0 + frontX1 + backX0 + backX1) / 4 + 6,
            topLabelY: (frontY + backY) / 2,
            x0: frontX0,
            x1: frontX1,
        };
    });
}

// A slice's own side face is normally left fully hidden behind the *next*
// slice's opaque top+front (only the true last-in-a-run slice ever shows
// its side face on its own) -- invisible, and fine, between two normally-
// colored slices, but that leaves no visible boundary where a real slice's
// data stops and a template placeholder (grey, no real aliquot yet) starts,
// reading as if the real slice had been swallowed by the grey one. Flags
// exactly that case (`needsSideCap`) so the render site can redraw just
// those slices' side faces in a second, later pass -- on top of everything,
// slightly transparent so it reads as a translucent edge cap rather than a
// second solid wall.
function markSideCaps(geometrySlices) {
    return geometrySlices.map((slice, i, arr) => {
        const next = arr[i + 1];
        return {
            ...slice,
            needsSideCap: !slice.isPlaceholder && !!next?.isPlaceholder,
        };
    });
}

function DimensionArrow({
    x1,
    y1,
    x2,
    y2,
    label,
    labelX,
    labelY,
    textAnchor = 'middle',
}) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / length;
    const uy = dy / length;
    const px = -uy;
    const py = ux;
    const arrowLength = 10;
    const arrowWidth = 4.5;
    const startArrowPoints = [
        `${x1},${y1}`,
        `${x1 + ux * arrowLength + px * arrowWidth},${y1 + uy * arrowLength + py * arrowWidth}`,
        `${x1 + ux * arrowLength - px * arrowWidth},${y1 + uy * arrowLength - py * arrowWidth}`,
    ].join(' ');
    const endArrowPoints = [
        `${x2},${y2}`,
        `${x2 - ux * arrowLength + px * arrowWidth},${y2 - uy * arrowLength + py * arrowWidth}`,
        `${x2 - ux * arrowLength - px * arrowWidth},${y2 - uy * arrowLength - py * arrowWidth}`,
    ].join(' ');

    return (
        <g className="aliquot-dimension">
            <line x1={x1} y1={y1} x2={x2} y2={y2} />
            <polygon points={startArrowPoints} />
            <polygon points={endArrowPoints} />
            <text x={labelX} y={labelY} textAnchor={textAnchor}>
                {label}
            </text>
        </g>
    );
}

function offsetLine(x1, y1, x2, y2, distance) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;

    return {
        x1: x1 + nx * distance,
        y1: y1 + ny * distance,
        x2: x2 + nx * distance,
        y2: y2 + ny * distance,
        nx,
        ny,
    };
}

function midpoint(x1, y1, x2, y2) {
    return {
        x: (x1 + x2) / 2,
        y: (y1 + y2) / 2,
    };
}

export default function AliquotVisualization({
    title = null,
    slices,
    dimensions = null,
    showSliceLabels = false,
    // Off for callers that already show their own Fixed/Frozen key
    // elsewhere (e.g. BrowseTissueVizWrapper.js's representative collection
    // diagram, which has its own Fixed/Frozen count boxes right below it).
    showLegend = true,
    className = null,
    idPrefix = null,
    // For bivalved tissues (Adrenal/Heart/Gonads -- see
    // isBivalvedAliquotLayout in helpers.js). `slices` is expected to
    // already be the tissue's full fixed Anterior/Posterior template
    // (helpers.js's buildBivalvedTemplateSlices), with each slice carrying
    // its own `bivalvedHalf` (0 or 1) and `isPlaceholder` (true for
    // template positions with no real aliquot yet). When true, this draws
    // the two halves as physically separate boxes with a real gap between
    // them (per Fig. 2a's "Anterior half"/"Posterior half"), and renders
    // placeholder slices as inert grey boxes.
    enableBivalvedSplit = false,
    // For medial/lateral tissues (Lung/Liver -- see
    // isMedialLateralAliquotLayout in helpers.js). Same idea as
    // enableBivalvedSplit, but the two portions aren't side-by-side pieces
    // -- Fig. 2a shows them as one continuous block cut into a Lateral
    // (front) and Medial (back) *depth* layer instead, so `slices` is
    // expected to be helpers.js's buildMedialLateralTemplateSlices output,
    // each slice carrying `medialLateralLayer` (0 or 1) and `isPlaceholder`.
    enableMedialLateralLayers = false,
    // Per real TissueSample external_id, the distinct "<Assay> - <Platform>"
    // combinations among its own Files (see TissueTypeView.js's
    // state of the same name for how this is built) -- shown per core position row below,
    // same label convention the Donor x Assay DataMatrix's own column
    // headers use.
    assayPlatformsBySampleName = {},
    // Shown on a slice's popover (see FrozenAliquotPopoverBody.js/
    // FixedAliquotPopoverBody.js) --
    // this component itself only knows the slices' own ids, not which
    // donor/tissue they belong to.
    donorLabel = null,
    tissueLabel = null,
    // Optional page-level handler for the popovers' pathology report links
    // (see helpers.js's openPathologyReport) -- returns true when it took
    // the report over, e.g. TissueTypeView.js opening it in its table.
    onPathologyReportClick = null,
    // Optional, both from TissueTypeView.js: the info card's Tissue lines
    // (one per TPC code, e.g. "3Q - Frozen Lung") in place of the plain
    // tissueLabel, and each pathology report's histology image @ids
    // (report @id -> [@id]) for the Frozen popover's Histology column, which
    // is left out without it.
    tissueCodeLabels = null,
    histologyImageIdsByReportId = null,
    // Optional { reportId: number } -- see TissueTypeView.js.
    findingCountByReportId = null,
    // Read-only mini copy (the slice popovers' "where is this slice" view):
    // slice numbers only (no dimension arrows, cm labels, click targets or
    // popover) -- only `highlightedSliceIndex` keeps its color, the rest is
    // flat grey.
    readOnly = false,
    highlightedSliceIndex = null,
    // readOnly only: the mini's rendered width, which its labels are sized for.
    miniCanvasWidthPx = MINI_CANVAS_WIDTH_PX,
}) {
    const [selectedSliceIndex, setSelectedSliceIndex] = useState(null);
    const [selectedTarget, setSelectedTarget] = useState(null);
    // Which core position (e.g. "A1") the pointer is currently over, in
    // either direction -- the plate dot or its matching row in the core
    // table (see FrozenAliquotPopoverBody.js) -- so hovering either one
    // highlights both, letting a reader trace a dot to its own row (or a row
    // back to its own dot) without hunting for it.
    const [hoveredCorePosition, setHoveredCorePosition] = useState(null);
    const popoverId = useId();
    function handleHidePopover() {
        setSelectedSliceIndex(null);
        setSelectedTarget(null);
        setHoveredCorePosition(null);
    }

    // `slices` can swap out from under an open popover -- e.g. the
    // illustrative fallback set while real TissueSamples are still loading,
    // then the real (differently-ordered/sized) set once they arrive. A
    // held-over index would then point at an unrelated slice in the new
    // array, so close the popover whenever the array changes -- but not on
    // the initial mount (the effect still fires once then, after commit,
    // and would otherwise clobber a popover opened by a very fast first
    // click before this effect gets to run).
    const isFirstSlicesRender = useRef(true);
    useEffect(() => {
        if (isFirstSlicesRender.current) {
            isFirstSlicesRender.current = false;
            return;
        }
        handleHidePopover();
    }, [slices]);

    // A hovered core position held over from the previous slice would
    // otherwise highlight a same-named row/dot pair in a popover it no
    // longer belongs to.
    useEffect(() => {
        setHoveredCorePosition(null);
    }, [selectedSliceIndex]);

    // Real aliquot block depth varies by tissue (SMaHT Tissue Recovery
    // Schema Fig. 2a: Lung/Liver ~3cm, bivalved organs ~1cm, everything
    // else ~1.5cm) -- scale the isometric depth edges by depthCm relative
    // to that 1.5cm baseline so the drawn box's proportions actually
    // reflect the real block, not just the printed "Depth" label.
    const { heightCm = 1, depthCm = 1.5 } = dimensions || {};
    const DEFAULT_DEPTH_CM = 1.5;
    const depthScale = depthCm / DEFAULT_DEPTH_CM;

    const heightPx = 172;
    const depthX = 72 * depthScale;
    const depthY = 58 * depthScale;
    const sliceBase = 86;
    const typeCounters = { pink: 0, yellow: 0 };
    const normalizedSlices = slices.map((slice) => {
        const type = slice.type === 'pink' ? 'pink' : 'yellow';
        const typeIndex = typeCounters[type]++;
        return {
            ...slice,
            type,
            typeIndex,
            // Prefer the slice's own real aliquot number (e.g. "002",
            // whatever it was actually submitted under) over this purely
            // positional "the Nth slice of this type" count -- the two can
            // disagree (e.g. a tissue whose only Frozen aliquot is really
            // "002" shouldn't get relabeled "001" just for being the first
            // Frozen slice rendered). Only demo/illustrative slices (no real
            // aliquotNumber) fall back to the positional count.
            sequenceLabel: slice.aliquotNumber || String(typeIndex + 1).padStart(3, '0'),
            widthCm: typeof slice.widthCm === 'number' ? slice.widthCm : 1,
            widthPx:
                (typeof slice.widthCm === 'number' ? slice.widthCm : 1) *
                sliceBase,
        };
    });
    // Each slice of a bivalved tissue's `slices` already carries its own
    // `bivalvedHalf` (0 = Anterior, 1 = Posterior -- a fixed protocol fact,
    // see helpers.js's getBivalvedTemplate/buildBivalvedTemplateSlices, not
    // derived from this donor's data), and always arrives in template order
    // (every Anterior position, then every Posterior one) -- so grouping is
    // just finding where that field changes, same approach as
    // BrowseTissueHeatmapTable.js's buildColumnGroups.
    const hasBivalvedSplit =
        enableBivalvedSplit &&
        normalizedSlices.some((slice) => typeof slice.bivalvedHalf === 'number');
    // Same idea for a medial/lateral tissue's `medialLateralLayer` (0 =
    // Lateral/front, 1 = Medial/back -- see
    // helpers.js's getMedialLateralTemplate/buildMedialLateralTemplateSlices).
    const hasMedialLateralLayers =
        enableMedialLateralLayers &&
        normalizedSlices.some((slice) => typeof slice.medialLateralLayer === 'number');
    // Lateral and Medial share the same width (both are the same 7-slice
    // strip, just at different depths -- see below), so summing every
    // slice's widthCm here would double it; medial/lateral's own totalWidthCm
    // is just the Lateral layer's.
    const totalWidthCm = hasMedialLateralLayers
        ? normalizedSlices
            .filter((slice) => slice.medialLateralLayer === 0)
            .reduce((sum, slice) => sum + slice.widthCm, 0)
        : normalizedSlices.reduce((sum, slice) => sum + slice.widthCm, 0);
    // A visible gap in pixel space only, not a real measured distance --
    // drawn so bivalved's two halves read as physically separate pieces
    // (per Fig. 2a's "Anterior half" / "Posterior half" boxes), not as one
    // block with a line through it. Also reused for medial/lateral's rare
    // "real aliquot outside the template's expected range" case below.
    const BIVALVED_SPLIT_GAP_PX = 56;
    const BIVALVED_HALF_LABELS = ['Anterior half', 'Posterior half'];

    let sliceGroups;
    let geometry;
    let widthPx;
    if (hasMedialLateralLayers) {
        // Unlike bivalved's two side-by-side pieces, Lateral/Medial are one
        // continuous physical block cut into a front (Lateral) and back
        // (Medial) *depth* layer -- so instead of positioning two groups
        // along the width axis with a gap, both layers share the same
        // width span and are positioned along the depth axis: Lateral runs
        // from the box's true front to its half-depth midline, Medial from
        // that midline to the box's true back (see buildSliceGeometry's
        // originX/originY). A real aliquot outside the template's expected
        // range (see buildMedialLateralTemplateSlices) still isn't dropped,
        // though -- it's appended past the main box instead, full depth,
        // its own gap, same as bivalved's identical edge case.
        const halfDepthX = depthX / 2;
        const halfDepthY = depthY / 2;
        const layerGroupBounds = [];
        normalizedSlices.forEach((slice, i) => {
            const lastGroup = layerGroupBounds[layerGroupBounds.length - 1];
            if (lastGroup && lastGroup.layer === slice.medialLateralLayer) {
                lastGroup.end = i + 1;
            } else {
                layerGroupBounds.push({ start: i, end: i + 1, layer: slice.medialLateralLayer });
            }
        });
        geometry = [];
        let mainWidthPx = 0;
        let extraCursorX = 0;
        layerGroupBounds.forEach((bounds) => {
            const groupSlices = normalizedSlices.slice(bounds.start, bounds.end);
            const groupWidthPx = groupSlices.reduce((sum, slice) => sum + slice.widthPx, 0);
            if (bounds.layer === 0) {
                mainWidthPx = groupWidthPx;
                geometry = geometry.concat(
                    markSideCaps(
                        buildSliceGeometry({
                            heightPx,
                            depthX: halfDepthX,
                            depthY: halfDepthY,
                            slices: groupSlices,
                            startIndex: bounds.start,
                            originX: 0,
                            originY: depthY,
                        })
                    )
                );
            } else if (bounds.layer === 1) {
                const layerGeometry = buildSliceGeometry({
                    heightPx,
                    depthX: halfDepthX,
                    depthY: halfDepthY,
                    slices: groupSlices,
                    startIndex: bounds.start,
                    originX: halfDepthX,
                    originY: halfDepthY,
                });
                geometry = geometry.concat(
                    layerGeometry.map((slice, i) => {
                        return {
                            ...slice,
                            hideFrontFace: true,
                            // Every other slice's side face is normally
                            // hidden by the *next* slice's front face
                            // (drawn later, on top -- see the box-outline
                            // comment above) -- but a Medial-layer slice
                            // has no front face to do that with, so its own
                            // side face (a thin diagonal sliver) would
                            // otherwise stay fully exposed for every slice,
                            // not just the true rightmost one, and read as
                            // a row of "stalactites" rather than one clean
                            // right edge.
                            hideSideFace: i < layerGeometry.length - 1,
                        };
                    })
                );
            } else {
                const startX = mainWidthPx + BIVALVED_SPLIT_GAP_PX + extraCursorX;
                geometry = geometry.concat(
                    buildSliceGeometry({
                        heightPx,
                        depthX,
                        depthY,
                        slices: groupSlices,
                        offsetX: startX,
                        startIndex: bounds.start,
                    })
                );
                extraCursorX += groupWidthPx;
            }
        });
        widthPx = mainWidthPx + (extraCursorX > 0 ? BIVALVED_SPLIT_GAP_PX + extraCursorX : 0);
        // One bounding outline for the whole (single, continuous) block --
        // see the box-outline render site, which draws one per sliceGroups
        // entry off its startX/widthPx regardless of which mode built it.
        sliceGroups = [{ startX: 0, widthPx, widthCm: totalWidthCm, geometry: [], halfLabel: null }];
    } else {
        const sliceGroupBounds = [];
        if (hasBivalvedSplit) {
            normalizedSlices.forEach((slice, i) => {
                const lastGroup = sliceGroupBounds[sliceGroupBounds.length - 1];
                if (lastGroup && lastGroup.half === slice.bivalvedHalf) {
                    lastGroup.end = i + 1;
                } else {
                    sliceGroupBounds.push({ start: i, end: i + 1, half: slice.bivalvedHalf });
                }
            });
        } else {
            sliceGroupBounds.push({ start: 0, end: normalizedSlices.length });
        }
        let cursorX = 0;
        sliceGroups = sliceGroupBounds.map((bounds, groupIndex) => {
            if (groupIndex > 0) cursorX += BIVALVED_SPLIT_GAP_PX;
            const groupSlices = normalizedSlices.slice(bounds.start, bounds.end);
            const groupWidthPx = groupSlices.reduce((sum, slice) => sum + slice.widthPx, 0);
            const groupWidthCm = groupSlices.reduce((sum, slice) => sum + slice.widthCm, 0);
            const startX = cursorX;
            const groupGeometry = markSideCaps(
                buildSliceGeometry({
                    heightPx,
                    depthX,
                    depthY,
                    slices: groupSlices,
                    offsetX: startX,
                    startIndex: bounds.start,
                })
            );
            cursorX += groupWidthPx;
            return {
                startX,
                widthPx: groupWidthPx,
                widthCm: groupWidthCm,
                geometry: groupGeometry,
                halfLabel: BIVALVED_HALF_LABELS[bounds.half] || null,
            };
        });
        geometry = sliceGroups.flatMap((group) => group.geometry);
        // The full drawn extent along the width axis, including any
        // bivalved gap -- viewBox and dimension arrows size/position off
        // this, so they still span edge-to-edge across both halves when
        // split, or just the one box's width when it isn't.
        widthPx = cursorX;
    }
    // Read-only drops the dimension arrows, so it only needs a stroke margin.
    const viewBoxMinX = readOnly ? -4 : -76;
    const viewBoxMinY = readOnly ? -4 : -42;
    const viewBoxWidth = widthPx + depthX + (readOnly ? 8 : 180);
    // Nothing is ever drawn below y = depthY + heightPx (the box's own
    // bottom edge) -- the height dimension arrow runs alongside the box,
    // not beneath it -- so this is just a bottom margin, kept modest like
    // viewBoxMinY's top margin rather than leaving a lot of dead space
    // beneath the diagram.
    const viewBoxHeight = heightPx + depthY + (readOnly ? 8 : 32);
    // In SVG units (text and slices scale together): MINI_SLICE_LABEL_PX on
    // screen, or smaller if needed to fit the narrowest slice.
    const miniSliceLabelFontSize = Math.min(
        (MINI_SLICE_LABEL_PX * viewBoxWidth) / miniCanvasWidthPx,
        ...geometry.map((slice) => slice.widthPx * MINI_SLICE_LABEL_MAX_EM_PER_WIDTH)
    );
    const {
        widthLabel = `${totalWidthCm} cm`,
        heightLabel = `${heightCm} cm`,
        depthLabel = `${depthCm} cm`,
    } = dimensions || {};

    const selectedSlice =
        selectedSliceIndex === null ? null : normalizedSlices[selectedSliceIndex];
    const selectedStyles = SLICE_TYPE_STYLES[selectedSlice?.type || 'yellow'];
    const selectedAliquotId = selectedSlice
        ? `${selectedSlice.idPrefix || idPrefix || selectedStyles.idPrefix}-${selectedSlice.sequenceLabel}`
        : null;
    const isSelectedSliceFrozen = selectedSlice?.type === 'yellow';
    // A Fixed slice's popover lists every Fixed sample the donor's Frozen
    // (sequenced) aliquots are linked to -- the same rows their own popovers
    // show -- plus the open slice itself if no Frozen aliquot links to it.
    const fixedSampleEntries =
        selectedSlice && !isSelectedSliceFrozen
            ? dedupePathologyReportEntries(
                normalizedSlices
                    .filter((slice) => slice.type === 'yellow')
                    .flatMap((slice) => slice.associatedPathologyReports || [])
                    .concat(
                        selectedSlice.description
                            ? [{
                                fixed_sample_external_id: selectedSlice.description,
                                pathology_reports: selectedSlice.pathologyReports || [],
                            }]
                            : []
                    )
            )
            : [];
    // The open slice's place in the whole block, inside its own popover.
    const positionViz =
        !readOnly && selectedSlice ? (
            <AliquotVisualization
                slices={slices}
                dimensions={dimensions}
                idPrefix={idPrefix}
                enableBivalvedSplit={enableBivalvedSplit}
                enableMedialLateralLayers={enableMedialLateralLayers}
                showLegend={false}
                className="aliquot-visualization--mini"
                readOnly
                highlightedSliceIndex={selectedSliceIndex}
                miniCanvasWidthPx={
                    selectedSlice.type === 'yellow' ? MINI_CANVAS_WIDTH_FROZEN_PX : MINI_CANVAS_WIDTH_PX
                }
            />
        ) : null;
    const selectedFrozenCorePositions =
        selectedSlice?.frozenCorePositions || DEFAULT_FROZEN_CORE_POSITIONS;
    // Only reachable for real data -- demo/illustrative slices never set
    // frozenCorePositions at all, so they fall through to
    // DEFAULT_FROZEN_CORE_POSITIONS (always non-empty) instead of landing
    // here. An empty array means this Frozen sample's own external_id
    // doesn't carry a core/well suffix yet (see
    // getCorePositionFromExternalId) -- i.e. it hasn't been split into
    // individual sequencing cores by a GCC yet, not a rendering problem --
    // shown so a blank grid doesn't read as broken.
    const showNoCorePositionsNote = isSelectedSliceFrozen && selectedFrozenCorePositions.length === 0;
    // Every core position submitted by the same GCC (the common case -- one
    // physical aliquot is usually processed by a single center) collapses
    // into one group instead of repeating that GCC's name once per
    // position. Grouped by center regardless of position order -- positions
    // from the same center aren't always adjacent.
    //
    // A single position can have more than one real submitting center (the
    // same physical core can get both a TPC procurement-level record and a
    // separate GCC-submitted record) -- so
    // `frozenCorePositionSubmissionCenters`/`...FilesHrefs` are arrays per
    // position, and one position can end up contributing a row to more than
    // one group here (once per distinct center), rather than only ever
    // showing its last-processed center.
    //
    // Grouped by submissionCenter alone -- NOT also by filesHref, even
    // though frozenCorePositionFilesHrefs is itself per-position (each
    // position's own href narrows down to just that position's files, via
    // sample_summary.sample_names). Keying on filesHref too would put every
    // position back in its own single-position group whenever two positions
    // under the same GCC have different (position-specific) hrefs, which is
    // always, defeating the grouping entirely. The group's own header link
    // (`filesHref` below) is instead the GCC-wide link for this whole
    // donor+tissue; each position's own row links to its own specific href
    // via `positionFilesHrefs`.
    const selectedFrozenCorePositionGroups = [];
    const groupIndexByKey = new Map();
    selectedFrozenCorePositions.forEach((corePosition) => {
        const submissionCenters = selectedSlice?.frozenCorePositionSubmissionCenters?.[
            corePosition
        ] || [null];
        const filesHrefs = selectedSlice?.frozenCorePositionFilesHrefs?.[corePosition] || [];
        const externalIds = selectedSlice?.frozenCorePositionExternalIds?.[corePosition] || [];
        const coreSizes = selectedSlice?.frozenCorePositionCoreSizes?.[corePosition] || [];
        submissionCenters.forEach((submissionCenter, centerIndex) => {
            if (isTpcSubmissionCenter(submissionCenter)) return;
            const filesHref = filesHrefs[centerIndex] || null;
            const externalId = externalIds[centerIndex] || null;
            const coreSize = coreSizes[centerIndex] || null;
            const key = submissionCenter || '';
            if (groupIndexByKey.has(key)) {
                const group = selectedFrozenCorePositionGroups[groupIndexByKey.get(key)];
                group.positions.push(corePosition);
                group.positionFilesHrefs[corePosition] = filesHref;
                group.positionExternalIds[corePosition] = externalId;
                group.positionCoreSizes[corePosition] = coreSize;
            } else {
                groupIndexByKey.set(key, selectedFrozenCorePositionGroups.length);
                selectedFrozenCorePositionGroups.push({
                    submissionCenter,
                    filesHref:
                        (submissionCenter &&
                            selectedSlice?.gccFilesHrefs?.[submissionCenter]) ||
                        null,
                    positions: [corePosition],
                    positionFilesHrefs: { [corePosition]: filesHref },
                    // The real TissueSample external_id behind this
                    // position's own row -- used to look up its Files' own
                    // assay/platform combos (assayPlatformsBySampleName),
                    // separate from `selectedAliquotId+corePosition` (a
                    // synthetic label, not always identical to the real id).
                    positionExternalIds: { [corePosition]: externalId },
                    // Each position's own `core_size` (mm), parallel to
                    // positionExternalIds -- shown in the popover's core
                    // table.
                    positionCoreSizes: { [corePosition]: coreSize },
                });
            }
        });
    });
    // A distinct, stable color per real submitting center in the currently
    // open popover -- assigned in first-encounter order so the same center
    // always gets the same color within one popover session, letting the
    // grid dots and the GCC rows below double as each other's legend
    // instead of needing a separate one. Positions with no known center
    // (demo/fallback data) fall back to CORE_DOT_DEFAULT_COLOR.
    const submissionCenterColors = new Map();
    selectedFrozenCorePositionGroups.forEach((group) => {
        const key = group.submissionCenter || null;
        if (key && !submissionCenterColors.has(key)) {
            submissionCenterColors.set(
                key,
                CORE_DOT_COLOR_PALETTE[submissionCenterColors.size % CORE_DOT_COLOR_PALETTE.length]
            );
        }
    });
    const topDepthOffset = 12;
    const rightOffset = -12;
    const topDimensionLine = offsetLine(
        depthX,
        0,
        depthX + widthPx,
        0,
        -topDepthOffset
    );
    const heightDimensionLine = offsetLine(
        widthPx + depthX,
        0,
        widthPx + depthX,
        heightPx,
        rightOffset
    );
    const depthDimensionLine = offsetLine(
        0,
        depthY,
        depthX,
        0,
        -topDepthOffset
    );
    const topMidpoint = midpoint(
        topDimensionLine.x1,
        topDimensionLine.y1,
        topDimensionLine.x2,
        topDimensionLine.y2
    );
    const heightMidpoint = midpoint(
        heightDimensionLine.x1,
        heightDimensionLine.y1,
        heightDimensionLine.x2,
        heightDimensionLine.y2
    );
    const depthMidpoint = midpoint(
        depthDimensionLine.x1,
        depthDimensionLine.y1,
        depthDimensionLine.x2,
        depthDimensionLine.y2
    );

    return (
        <div className={'aliquot-visualization' + (className ? ` ${className}` : '')}>
            {title && !readOnly ? <div className="aliquot-title">{title}</div> : null}
            <div className="aliquot-canvas-wrap">
                {/* Height/depth are one shared box-level dimension, identical
                    for every slice, so they're stated once in the canvas's
                    top-left corner (designer review 2026-12) rather than in
                    the legend or in each slice's popover. */}
                {showLegend && !readOnly ? (
                    <div className="aliquot-dimensions-note">
                        Height {heightCm} cm &middot; Depth {depthCm} cm
                    </div>
                ) : null}
                <svg
                    className="aliquot-canvas"
                    // These attributes give the svg an intrinsic size/aspect
                    // ratio (1 viewBox unit = 1px, matching sliceBase's fixed
                    // px-per-cm scale); CSS then only shrinks it to fit a
                    // narrower wrapper (see .aliquot-canvas's `max-width:
                    // 100%; height: auto`), never stretches it to fill one.
                    // Forcing `width: 100%` would inflate a diagram's height
                    // whenever it had too few slices to be width-constrained
                    // (viewBoxHeight is constant, so a narrower viewBox
                    // stretched to full width means a taller one) -- shrinking
                    // both dimensions together instead keeps the aspect ratio
                    // correct regardless of slice count.
                    width={viewBoxWidth}
                    height={viewBoxHeight}
                    viewBox={`${viewBoxMinX} ${viewBoxMinY} ${viewBoxWidth} ${viewBoxHeight}`}
                    role="img"
                    aria-label="Aliquot slice visualization">
                    {readOnly ? null : hasBivalvedSplit ? (
                        sliceGroups.map((group, groupIndex) => {
                            const groupTopLine = offsetLine(
                                depthX + group.startX,
                                0,
                                depthX + group.startX + group.widthPx,
                                0,
                                -topDepthOffset
                            );
                            const groupTopMidpoint = midpoint(
                                groupTopLine.x1,
                                groupTopLine.y1,
                                groupTopLine.x2,
                                groupTopLine.y2
                            );
                            return (
                                <DimensionArrow
                                    key={`width-${groupIndex}`}
                                    x1={groupTopLine.x1 + 8}
                                    y1={groupTopLine.y1}
                                    x2={groupTopLine.x2 - 8}
                                    y2={groupTopLine.y2}
                                    label={`${group.widthCm} cm`}
                                    labelX={groupTopMidpoint.x}
                                    labelY={groupTopMidpoint.y - 14}
                                />
                            );
                        })
                    ) : (
                        <DimensionArrow
                            x1={topDimensionLine.x1 + 8}
                            y1={topDimensionLine.y1}
                            x2={topDimensionLine.x2 - 8}
                            y2={topDimensionLine.y2}
                            label={widthLabel}
                            labelX={topMidpoint.x}
                            labelY={topMidpoint.y - 14}
                        />
                    )}
                    {readOnly ? null : (
                        <DimensionArrow
                            x1={depthDimensionLine.x1}
                            y1={depthDimensionLine.y1}
                            x2={depthDimensionLine.x2}
                            y2={depthDimensionLine.y2}
                            label={depthLabel}
                            // Centered (textAnchor="middle") and pushed along the
                            // line's own normal (depthDimensionLine.nx/ny, the
                            // same direction offsetLine already moved this line
                            // away from the box by) so the label stays symmetric
                            // around the line's midpoint with consistent
                            // clearance regardless of the depth diagonal's angle.
                            labelX={depthMidpoint.x - depthDimensionLine.nx * 20}
                            labelY={depthMidpoint.y - depthDimensionLine.ny * 20}
                            textAnchor="middle"
                        />
                    )}

                    {sliceGroups.map((group, groupIndex) => {
                        const groupX1 = group.startX + group.widthPx;
                        return (
                            <g className="aliquot-box-outline" key={`outline-${groupIndex}`}>
                                <polygon
                                    points={`${group.startX},${depthY} ${group.startX + depthX},0 ${groupX1 + depthX},0 ${groupX1},${depthY}`}
                                />
                                <polygon
                                    points={`${groupX1},${depthY} ${groupX1 + depthX},0 ${groupX1 + depthX},${heightPx} ${groupX1},${depthY + heightPx}`}
                                />
                            </g>
                        );
                    })}
                    {hasBivalvedSplit && !readOnly
                        ? sliceGroups.map((group, groupIndex) =>
                            group.halfLabel ? (
                                <text
                                    key={`half-label-${groupIndex}`}
                                    className="aliquot-bivalved-split-caption"
                                    x={group.startX + group.widthPx / 2 + depthX / 2}
                                    y={depthY + heightPx + 24}
                                    textAnchor="middle">
                                    {group.halfLabel}
                                </text>
                            ) : null
                        )
                        : null}

                    {geometry.map((slice) => {
                        const isDimmed = readOnly && slice.index !== highlightedSliceIndex;
                        let styles;
                        if (isDimmed) {
                            styles = slice.isPlaceholder
                                ? DIMMED_PLACEHOLDER_STYLES
                                : WASHED_SLICE_STYLES[slice.type];
                        } else {
                            styles = slice.isPlaceholder
                                ? PLACEHOLDER_SLICE_STYLES[slice.type]
                                : SLICE_TYPE_STYLES[slice.type];
                        }
                        // A Medial-layer slice (medial/lateral mode -- see
                        // enableMedialLateralLayers) has no visible front
                        // face of its own (it's the box's back half, hidden
                        // behind the Lateral layer sitting in front of it),
                        // so its click target and sequence label both move
                        // to its own top face instead of the usual front one.
                        const labelX = slice.hideFrontFace ? slice.topLabelX : slice.frontLabelX;
                        const labelY = slice.hideFrontFace ? slice.topLabelY : slice.frontLabelY;
                        const ariaLabel = `View details for ${slice.label || styles.label} slice ${slice.index + 1}`;
                        function handleSelect(event) {
                            setSelectedSliceIndex(slice.index);
                            setSelectedTarget(event.currentTarget);
                        }
                        return (
                            <g
                                key={slice.id || slice.index}
                                className={
                                    'aliquot-slice' +
                                    (slice.isPlaceholder ? ' is-placeholder' : '') +
                                    ((readOnly ? highlightedSliceIndex : selectedSliceIndex) === slice.index
                                        ? ' is-selected'
                                        : '')
                                }>
                                <polygon
                                    className="slice-face slice-top"
                                    points={slice.topPoints}
                                    fill={styles.top}
                                    stroke={styles.border}
                                />
                                {slice.hideSideFace ? null : (
                                    <polygon
                                        className="slice-face slice-side"
                                        points={slice.sidePoints}
                                        fill={styles.side}
                                        stroke={styles.border}
                                    />
                                )}
                                {slice.hideFrontFace ? null : (
                                    <polygon
                                        className="slice-face slice-front"
                                        points={slice.frontPoints}
                                        fill={styles.front}
                                        stroke={styles.border}
                                    />
                                )}
                                {slice.isPlaceholder || readOnly ? null : slice.hideFrontFace ? (
                                    // No front face to overlay a rectangular
                                    // foreignObject/button on (the top face
                                    // is a skewed parallelogram) -- a plain
                                    // polygon click target with manual
                                    // button semantics instead.
                                    <polygon
                                        className="aliquot-slice-hitarea-polygon"
                                        points={slice.topPoints}
                                        role="button"
                                        tabIndex={0}
                                        aria-label={ariaLabel}
                                        onClick={handleSelect}
                                        // eslint-disable-next-line react/jsx-no-bind
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter' || event.key === ' ') {
                                                event.preventDefault();
                                                handleSelect(event);
                                            }
                                        }}
                                    />
                                ) : (
                                    <foreignObject
                                        x={slice.x0}
                                        y={depthY}
                                        width={slice.widthPx}
                                        height={heightPx}>
                                        <button
                                            type="button"
                                            className="aliquot-slice-hitarea"
                                            onClick={handleSelect}
                                            aria-label={ariaLabel}>
                                            <span className="visually-hidden">
                                                {slice.label || styles.label}
                                            </span>
                                        </button>
                                    </foreignObject>
                                )}
                                <text
                                    className="slice-inline-label slice-sequence-label"
                                    x={labelX}
                                    y={showSliceLabels && !slice.hideFrontFace && !readOnly ? labelY - 10 : labelY}
                                    style={readOnly ? { fontSize: miniSliceLabelFontSize } : undefined}>
                                    {slice.sequenceLabel}
                                </text>
                                {showSliceLabels && !slice.hideFrontFace && !readOnly ? (
                                    <text
                                        className="slice-inline-label"
                                        x={labelX}
                                        y={labelY + 10}>
                                        {slice.widthCm} cm
                                    </text>
                                ) : null}
                            </g>
                        );
                    })}
                    {/* A second, later pass so these draw on top of
                        everything above -- see markSideCaps for why a real
                        slice immediately before a placeholder needs its own
                        side face redrawn instead of staying fully hidden
                        behind the placeholder's opaque top+front. */}
                    {geometry
                        .filter((slice) => slice.needsSideCap)
                        .map((slice) => (
                            <polygon
                                key={`side-cap-${slice.id || slice.index}`}
                                className="slice-face slice-side-cap"
                                points={slice.sidePoints}
                                fill={
                                    readOnly && slice.index !== highlightedSliceIndex
                                        ? WASHED_SLICE_STYLES[slice.type].side
                                        : SLICE_TYPE_STYLES[slice.type].side
                                }
                                stroke={
                                    readOnly && slice.index !== highlightedSliceIndex
                                        ? WASHED_SLICE_STYLES[slice.type].border
                                        : SLICE_TYPE_STYLES[slice.type].border
                                }
                                pointerEvents="none"
                            />
                        ))}
                    {/* Mini copy: the open slice's outline again, on top of
                        everything -- the next slice is drawn after it and its
                        own lighter border would otherwise cover this one's
                        right edge. */}
                    {readOnly
                        ? geometry
                            .filter((slice) => slice.index === highlightedSliceIndex)
                            .map((slice) => (
                                <g
                                    key={`highlight-outline-${slice.id || slice.index}`}
                                    className="aliquot-slice-highlight-outline"
                                    fill="none"
                                    stroke={SLICE_TYPE_STYLES[slice.type].border}
                                    pointerEvents="none">
                                    <polygon points={slice.topPoints} />
                                    {slice.hideFrontFace ? null : <polygon points={slice.frontPoints} />}
                                </g>
                            ))
                        : null}
                    {readOnly ? null : (
                        <DimensionArrow
                            x1={heightDimensionLine.x1}
                            y1={heightDimensionLine.y1 + 8}
                            x2={heightDimensionLine.x2}
                            y2={heightDimensionLine.y2 - 4}
                            label={heightLabel}
                            labelX={heightMidpoint.x + 14}
                            labelY={heightMidpoint.y}
                            textAnchor="start"
                        />
                    )}
                </svg>
                {readOnly ? null : (
                    <Overlay
                        show={!!selectedSlice && !!selectedTarget}
                        target={selectedTarget}
                        placement="right"
                        popperConfig={ALIQUOT_POPOVER_POPPER_CONFIG}
                        rootClose
                        rootCloseEvent="mousedown"
                        // eslint-disable-next-line react/jsx-no-bind
                        onHide={handleHidePopover}>
                        {/* Overlay requires a render prop here. */}
                        {/* eslint-disable-next-line react/jsx-no-bind */}
                        {(overlayProps) => (
                            <Popover
                                {...overlayProps}
                                id={`${popoverId}-slice-popover`}
                                className={
                                    'aliquot-popover aliquot-popover--wide' +
                                (isSelectedSliceFrozen
                                    ? ' aliquot-popover--frozen'
                                    : ' aliquot-popover--fixed')
                                }>
                                <PopoverHeader as="h3">
                                    {selectedAliquotId} - {selectedStyles.label} Tissue
                                </PopoverHeader>
                                <PopoverBody>
                                    {isSelectedSliceFrozen ? (
                                        <FrozenAliquotPopoverBody
                                            slice={selectedSlice}
                                            aliquotId={selectedAliquotId}
                                            sequenceLabel={selectedSlice?.sequenceLabel}
                                            donorLabel={donorLabel}
                                            tissueLabel={tissueLabel}
                                            highlightedPositions={selectedFrozenCorePositions}
                                            groups={selectedFrozenCorePositionGroups}
                                            centerColors={submissionCenterColors}
                                            showNoCorePositionsNote={showNoCorePositionsNote}
                                            assayPlatformsBySampleName={assayPlatformsBySampleName}
                                            hoveredPosition={hoveredCorePosition}
                                            onHoverPosition={setHoveredCorePosition}
                                            onPathologyReportClick={onPathologyReportClick}
                                            tissueCodeLabels={tissueCodeLabels}
                                            histologyImageIdsByReportId={histologyImageIdsByReportId}
                                            findingCountByReportId={findingCountByReportId}
                                            positionViz={positionViz}
                                        />
                                    ) : (
                                        <FixedAliquotPopoverBody
                                            sequenceLabel={selectedSlice?.sequenceLabel}
                                            donorLabel={donorLabel}
                                            tissueLabel={tissueLabel}
                                            fixedSampleEntries={fixedSampleEntries}
                                            selectedExternalId={selectedSlice?.description || null}
                                            onPathologyReportClick={onPathologyReportClick}
                                            tissueCodeLabels={tissueCodeLabels}
                                            histologyImageIdsByReportId={histologyImageIdsByReportId}
                                            findingCountByReportId={findingCountByReportId}
                                            positionViz={positionViz}
                                        />
                                    )}
                                </PopoverBody>
                            </Popover>
                        )}
                    </Overlay>
                )}
            </div>
            {showLegend && !readOnly ? (
                <div className="aliquot-legend">
                    {Object.entries(SLICE_TYPE_STYLES).map(([key, styles]) => (
                        <div className="aliquot-legend-item" key={key}>
                            <span
                                className={`legend-swatch ${key}`}
                                style={{ backgroundColor: styles.front }}
                            />
                            <span>
                                <strong>{styles.label}</strong>
                                {key === 'pink' ? ' = 0.5-1 cm' : ' = 1-2 cm'}
                            </span>
                        </div>
                    ))}
                    {/* Placeholder slices (template positions with no aliquot
                        yet). Their Fixed/Frozen greys differ only by a faint
                        tint, so one swatch stands for both. */}
                    {geometry.some((slice) => slice.isPlaceholder) ? (
                        <div className="aliquot-legend-item">
                            <span
                                className="legend-swatch no-data"
                                style={{ backgroundColor: PLACEHOLDER_SLICE_STYLES.yellow.front }}
                            />
                            <span>
                                <strong>No data</strong>
                            </span>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

AliquotVisualization.propTypes = {
    title: PropTypes.string,
    showSliceLabels: PropTypes.bool,
    showLegend: PropTypes.bool,
    className: PropTypes.string,
    idPrefix: PropTypes.string,
    enableBivalvedSplit: PropTypes.bool,
    enableMedialLateralLayers: PropTypes.bool,
    assayPlatformsBySampleName: PropTypes.objectOf(PropTypes.arrayOf(PropTypes.string)),
    donorLabel: PropTypes.string,
    tissueLabel: PropTypes.string,
    onPathologyReportClick: PropTypes.func,
    tissueCodeLabels: PropTypes.arrayOf(PropTypes.string),
    histologyImageIdsByReportId: PropTypes.objectOf(PropTypes.arrayOf(PropTypes.string)),
    findingCountByReportId: PropTypes.objectOf(PropTypes.number),
    readOnly: PropTypes.bool,
    highlightedSliceIndex: PropTypes.number,
    miniCanvasWidthPx: PropTypes.number,
    dimensions: PropTypes.shape({
        heightCm: PropTypes.number,
        depthCm: PropTypes.number,
        widthLabel: PropTypes.string,
        heightLabel: PropTypes.string,
        depthLabel: PropTypes.string,
    }),
    slices: PropTypes.arrayOf(
        PropTypes.shape({
            id: PropTypes.string,
            type: PropTypes.oneOf(['pink', 'yellow']).isRequired,
            label: PropTypes.string,
            description: PropTypes.string,
            widthCm: PropTypes.number,
            frozenCorePositions: PropTypes.arrayOf(PropTypes.string),
            associatedPathologyReports: PropTypes.arrayOf(
                PropTypes.shape({
                    fixed_sample_external_id: PropTypes.string,
                    pathology_reports: PropTypes.arrayOf(PATHOLOGY_REPORT_PROPTYPE),
                })
            ),
            pathologyReports: PropTypes.arrayOf(PATHOLOGY_REPORT_PROPTYPE),
            frozenCorePositionSubmissionCenters: PropTypes.objectOf(
                PropTypes.arrayOf(PropTypes.string)
            ),
            frozenCorePositionFilesHrefs: PropTypes.objectOf(PropTypes.arrayOf(PropTypes.string)),
            // Generic (non-core-specific) href per submitting center --
            // used for a popover group's own header link, distinct from
            // each position's own frozenCorePositionFilesHrefs entry.
            gccFilesHrefs: PropTypes.objectOf(PropTypes.string),
            idPrefix: PropTypes.string,
            aliquotNumber: PropTypes.string,
            // Bivalved tissues only (enableBivalvedSplit) -- see
            // helpers.js's buildBivalvedTemplateSlices.
            bivalvedHalf: PropTypes.number,
            // Medial/lateral tissues only (enableMedialLateralLayers) --
            // see helpers.js's buildMedialLateralTemplateSlices.
            medialLateralLayer: PropTypes.number,
            isPlaceholder: PropTypes.bool,
        })
    ).isRequired,
};

