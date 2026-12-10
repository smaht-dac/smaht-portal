import React, { useEffect, useRef, useState } from 'react';
import { getTileSourceMicronsPerPixel } from './slideCalibration';

const INFO_FIELDS = [
    { key: 'donorId', label: 'Donor ID' },
    { key: 'tissueType', label: 'Tissue Type' },
    { key: 'stain', label: 'Stain' },
    { key: 'magnification', label: 'Magnification' },
    { key: 'micronsPerPixel', label: 'Microns / Pixel', suffix: ' µm' },
    { key: 'collectionDate', label: 'Collection Date' },
    { key: 'notes', label: 'Notes' },
];

// "Nice" round scale-bar lengths (microns) to choose from as the user zooms.
const SCALE_BAR_STEPS_UM = [
    1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000,
    100000,
];
const SCALE_BAR_MAX_WIDTH_PX = 150;

function formatScaleBarLabel(microns) {
    if (microns >= 1000) {
        return `${microns / 1000} mm`;
    }
    return `${microns} µm`;
}

function pickScaleBarStepUm(micronsPerScreenPixel) {
    let [chosen] = SCALE_BAR_STEPS_UM;
    for (const step of SCALE_BAR_STEPS_UM) {
        if (step / micronsPerScreenPixel <= SCALE_BAR_MAX_WIDTH_PX) {
            chosen = step;
        } else {
            break;
        }
    }
    return chosen;
}

// Allows a query string or fragment after the extension, as on presigned S3 URLs
function isTiffUrl(source) {
    return typeof source === 'string' && /\.tiff?(?:[?#]|$)/i.test(source);
}

/**
 * Deep-zoom slide viewer (OpenSeadragon) with zoom/reset/expand controls, a
 * navigator and a scale bar
 * @param {Object} props
 * @param {string|Object} props.tileSource DZI or tiled TIFF URL, or an OpenSeadragon tile source
 * @param {Object} props.tissueInfo values for the default "Sample Details" panel. Its micronsPerPixel, if set, takes precedence over a TIFF's resolution tags.
 * @param {JSX.Element} props.panel replaces the default details panel, shown over the left of the slide
 */
export const TissueHistologyBrowser = ({
    tileSource,
    tissueInfo = {},
    panel = null,
}) => {
    const viewerRef = useRef(null);
    const osdInstance = useRef(null);
    // OpenSeadragon draws the navigator into an element by id, inside the toolbar
    const navigatorId = useRef(
        `histology-navigator-${Math.random().toString(36).slice(2)}`
    );
    const [isFullPage, setIsFullPage] = useState(false);
    const [viewerState, setViewerState] = useState({
        canZoomIn: true,
        canZoomOut: true,
        isHome: true,
    });
    // Screen pixels per full-resolution image pixel at the current zoom
    const [screenPxPerImagePx, setScreenPxPerImagePx] = useState(null);
    // Calibration read from a tiled TIFF's resolution tags, null for DZI sources
    const [fileMicronsPerPixel, setFileMicronsPerPixel] = useState(null);
    const [loadError, setLoadError] = useState(null);

    // Without a known calibration the scale bar is hidden rather than guessed
    const micronsPerPixel =
        tissueInfo.micronsPerPixel || fileMicronsPerPixel || null;
    const displayInfo = { ...tissueInfo, micronsPerPixel };

    let scaleBar = null;
    if (micronsPerPixel && screenPxPerImagePx > 0) {
        const micronsPerScreenPx = micronsPerPixel / screenPxPerImagePx;
        const stepUm = pickScaleBarStepUm(micronsPerScreenPx);
        scaleBar = {
            widthPx: stepUm / micronsPerScreenPx,
            label: formatScaleBarLabel(stepUm),
        };
    }

    useEffect(() => {
        let isMounted = true;

        async function initViewer() {
            const OpenSeadragon = (await import('openseadragon')).default;

            let tileSources = tileSource;
            if (isTiffUrl(tileSource)) {
                const { enableTiffTileSource } = await import(
                    './geotiffTileSource'
                );
                enableTiffTileSource(OpenSeadragon);
                // The first source is the slide itself. Scanner files can also
                // carry label/macro images as extra sources, not wanted here.
                const [slideSource] =
                    await OpenSeadragon.GeoTIFFTileSource.getAllTileSources(
                        tileSource,
                        { logLatency: false }
                    );
                tileSources = slideSource;
                if (isMounted) {
                    setFileMicronsPerPixel(
                        getTileSourceMicronsPerPixel(slideSource)
                    );
                }
            }

            if (!isMounted || !viewerRef.current) return;

            osdInstance.current = OpenSeadragon({
                element: viewerRef.current,
                prefixUrl:
                    'https://openseadragon.github.io/openseadragon/images/',
                tileSources,
                showNavigator: true,
                navigatorId: navigatorId.current,
                showNavigationControl: false,
            });

            const viewer = osdInstance.current;

            // OpenSeadragon has no built-in scale bar or zoom-limit-aware button
            // state, so both are derived here from its viewport API, recomputed
            // on every pan/zoom/resize via 'update-viewport'.
            const updateViewerState = () => {
                const { viewport } = viewer;
                if (!viewport) return;

                const zoom = viewport.getZoom();
                const minZoom = viewport.getMinZoom();
                const maxZoom = viewport.getMaxZoom();
                const homeZoom = viewport.getHomeZoom();
                const homeBounds = viewport.getHomeBounds();
                const bounds = viewport.getBounds();

                const isHome =
                    Math.abs(zoom - homeZoom) < homeZoom * 0.001 &&
                    Math.abs(bounds.x - homeBounds.x) <
                        homeBounds.width * 0.001 &&
                    Math.abs(bounds.y - homeBounds.y) <
                        homeBounds.width * 0.001;

                setViewerState({
                    canZoomIn: zoom < maxZoom * 0.999,
                    canZoomOut: zoom > minZoom * 1.001,
                    isHome,
                });

                const p0 = viewport.imageToViewerElementCoordinates(
                    new OpenSeadragon.Point(0, 0)
                );
                const p1 = viewport.imageToViewerElementCoordinates(
                    new OpenSeadragon.Point(1, 0)
                );
                setScreenPxPerImagePx(Math.abs(p1.x - p0.x));
            };

            viewer.addHandler('open', updateViewerState);
            viewer.addHandler('update-viewport', updateViewerState);
        }

        setLoadError(null);
        setFileMicronsPerPixel(null);
        setScreenPxPerImagePx(null);
        // Opening a TIFF fetches its header before the viewer exists, so a missing
        // file or a blocked cross-origin request (e.g. S3 CORS) surfaces here
        initViewer().catch((error) => {
            console.error('Could not load slide', tileSource, error);
            if (isMounted) setLoadError(error);
        });

        return () => {
            isMounted = false;
            if (osdInstance.current) {
                osdInstance.current.destroy();
                osdInstance.current = null;
            }
        };
    }, [tileSource]);

    // Full page mode is a CSS class that pins the viewer over the window.
    // OpenSeadragon's own full page mode moves only its canvas and toolbar to
    // <body> and hides the rest of the page, so the toolbar loses its scoped
    // styles and the scale bar and details panel disappear. OpenSeadragon
    // notices the new container size by itself. While active, the page behind
    // stops scrolling and Esc exits.
    useEffect(() => {
        if (!isFullPage) return;

        const { overflow } = document.body.style;
        document.body.style.overflow = 'hidden';

        const onKeyDown = (event) => {
            if (event.key === 'Escape') setIsFullPage(false);
        };
        document.addEventListener('keydown', onKeyDown);

        return () => {
            document.body.style.overflow = overflow;
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [isFullPage]);

    const onZoomIn = () => osdInstance.current?.viewport.zoomBy(1.2);
    const onZoomOut = () => osdInstance.current?.viewport.zoomBy(0.8);
    const onGoHome = () => osdInstance.current?.viewport.goHome();
    const onToggleFullPage = () => setIsFullPage((fullPage) => !fullPage);

    return (
        <div
            className={
                'histology-viewer' + (isFullPage ? ' is-full-page' : '')
            }>
            <div className="histology-viewer-main">
                <div className="histology-viewer-toolbar">
                    <div
                        className="histology-viewer-controls"
                        role="group"
                        aria-label="Tissue histology viewer controls">
                        <button
                            type="button"
                            className="viewer-control"
                            title="Reset view"
                            disabled={viewerState.isHome}
                            onClick={onGoHome}>
                            <i className="icon icon-fw fas icon-rotate-left" />
                            Reset
                        </button>
                        <div className="viewer-control viewer-control-group">
                            <span>Zoom</span>
                            <button
                                type="button"
                                className="viewer-control-icon"
                                title="Zoom in"
                                disabled={!viewerState.canZoomIn}
                                onClick={onZoomIn}>
                                <i className="icon icon-fw fas icon-plus" />
                            </button>
                            <button
                                type="button"
                                className="viewer-control-icon"
                                title="Zoom out"
                                disabled={!viewerState.canZoomOut}
                                onClick={onZoomOut}>
                                <i className="icon icon-fw fas icon-minus" />
                            </button>
                        </div>
                        <button
                            type="button"
                            className="viewer-control"
                            title={isFullPage ? 'Exit full page' : 'Full page'}
                            onClick={onToggleFullPage}>
                            <i
                                className={
                                    'icon icon-fw fas ' +
                                    (isFullPage
                                        ? 'icon-compress'
                                        : 'icon-expand')
                                }
                            />
                            {isFullPage ? 'Exit' : 'Expand'}
                        </button>
                    </div>
                    <div
                        id={navigatorId.current}
                        className="histology-viewer-navigator"
                    />
                </div>
                <div ref={viewerRef} className="histology-viewer-osd" />
                {loadError && (
                    <div className="histology-viewer-error" role="alert">
                        <h4>Could not load this slide</h4>
                        <p>{loadError.message || String(loadError)}</p>
                    </div>
                )}
                {scaleBar && (
                    <div className="histology-viewer-scalebar">
                        <div
                            className="scalebar-line"
                            style={{ width: `${scaleBar.widthPx}px` }}
                        />
                        <div className="scalebar-label">
                            {scaleBar.label}
                        </div>
                    </div>
                )}
                {panel ? (
                    <div className="histology-viewer-panel">{panel}</div>
                ) : (
                    <div className="histology-viewer-info">
                        <h4>Sample Details</h4>
                        <dl>
                            {INFO_FIELDS.map(({ key, label, suffix = '' }) => (
                                <div className="info-field" key={key}>
                                    <dt>{label}</dt>
                                    <dd>
                                        {displayInfo[key]
                                            ? `${displayInfo[key]}${suffix}`
                                            : '-'}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                )}
            </div>
        </div>
    );
};
