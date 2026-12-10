// TIFF ResolutionUnit (tag 296) values that carry a physical length
const MICRONS_PER_RESOLUTION_UNIT = {
    2: 25400, // inch
    3: 10000, // centimeter
};

// Bounds for a believable slide scan. Files saved without calibration still
// carry a default resolution, e.g. 72 pixels/inch (about 353 µm/px) or the
// 1 pixel/mm that vips writes (1000 µm/px), which these reject.
const MIN_MICRONS_PER_PIXEL = 0.01;
const MAX_MICRONS_PER_PIXEL = 50;

// geotiff.js stores a RATIONAL tag as a [numerator, denominator] array
function rationalToNumber(value) {
    if (typeof value === 'number') return value;
    if (value && value.length === 2 && value[1]) return value[0] / value[1];
    return null;
}

/**
 * Microns per pixel of a TIFF image, read from its XResolution and
 * ResolutionUnit tags
 * @param {Object} image a geotiff.js GeoTIFFImage
 * @returns {number|null} null when the tags are missing or not a plausible slide calibration
 */
export function getImageMicronsPerPixel(image) {
    const fileDirectory = image?.fileDirectory;
    if (!fileDirectory) return null;

    const pixelsPerUnit = rationalToNumber(fileDirectory.XResolution);
    // TIFF treats a missing ResolutionUnit as inches
    const micronsPerUnit =
        MICRONS_PER_RESOLUTION_UNIT[fileDirectory.ResolutionUnit ?? 2];
    if (!pixelsPerUnit || !micronsPerUnit) return null;

    const micronsPerPixel = micronsPerUnit / pixelsPerUnit;
    if (
        micronsPerPixel < MIN_MICRONS_PER_PIXEL ||
        micronsPerPixel > MAX_MICRONS_PER_PIXEL
    ) {
        return null;
    }
    // Scanners report microns per pixel to 4 decimal places (SVS "MPP = 0.5032"),
    // and converting it to pixels per centimeter adds float noise
    return Math.round(micronsPerPixel * 10000) / 10000;
}

/**
 * Microns per pixel of the full-resolution level of a geotiff-tilesource tile source
 * @param {Object} tileSource an OpenSeadragon.GeoTIFFTileSource
 * @returns {number|null}
 */
export function getTileSourceMicronsPerPixel(tileSource) {
    const images =
        tileSource?.GeoTIFFImages || tileSource?.GeoTIFFAllImages || [];
    let widest = null;
    for (const image of images) {
        if (!widest || image.getWidth() > widest.getWidth()) widest = image;
    }
    return getImageMicronsPerPixel(widest);
}
