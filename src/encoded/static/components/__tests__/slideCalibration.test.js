import {
    getImageMicronsPerPixel,
    getTileSourceMicronsPerPixel,
} from '../item-pages/components/slideCalibration';

// Minimal stand-in for a geotiff.js GeoTIFFImage
const makeImage = (fileDirectory, width = 1000) => ({
    fileDirectory,
    getWidth: () => width,
});

describe('getImageMicronsPerPixel', () => {
    test('reads pixels per centimeter stored as a RATIONAL array', () => {
        // How GDAL writes the demo slides' 19872.814 pixels/cm (0.5032 µm/px)
        const image = makeImage({
            XResolution: Uint32Array.from([19872814, 1000]),
            ResolutionUnit: 3,
        });
        expect(getImageMicronsPerPixel(image)).toBe(0.5032);
    });

    test('reads pixels per inch, the TIFF default unit', () => {
        // 0.25 µm/px is 101600 pixels/inch
        expect(
            getImageMicronsPerPixel(makeImage({ XResolution: [101600, 1] }))
        ).toBe(0.25);
        expect(
            getImageMicronsPerPixel(
                makeImage({ XResolution: 101600, ResolutionUnit: 2 })
            )
        ).toBe(0.25);
    });

    test('ignores default resolutions written by files without calibration', () => {
        // 72 pixels/inch
        expect(
            getImageMicronsPerPixel(
                makeImage({ XResolution: [72, 1], ResolutionUnit: 2 })
            )
        ).toBeNull();
        // vips's 1 pixel/mm
        expect(
            getImageMicronsPerPixel(
                makeImage({ XResolution: [254, 10], ResolutionUnit: 2 })
            )
        ).toBeNull();
    });

    test('returns null for missing tags or a unitless resolution', () => {
        expect(getImageMicronsPerPixel(null)).toBeNull();
        expect(getImageMicronsPerPixel(makeImage({}))).toBeNull();
        expect(
            getImageMicronsPerPixel(makeImage({ XResolution: [19872814, 0] }))
        ).toBeNull();
        expect(
            getImageMicronsPerPixel(
                makeImage({ XResolution: [19872814, 1000], ResolutionUnit: 1 })
            )
        ).toBeNull();
    });
});

describe('getTileSourceMicronsPerPixel', () => {
    test('uses the widest (full-resolution) level', () => {
        const fullResolution = makeImage(
            { XResolution: [19872814, 1000], ResolutionUnit: 3 },
            40000
        );
        // Overview levels describe the same area with fewer, larger pixels
        const overview = makeImage(
            { XResolution: [4968204, 1000], ResolutionUnit: 3 },
            10000
        );
        expect(
            getTileSourceMicronsPerPixel({
                GeoTIFFImages: [overview, fullResolution],
            })
        ).toBe(0.5032);
    });

    test('returns null without images', () => {
        expect(getTileSourceMicronsPerPixel(null)).toBeNull();
        expect(getTileSourceMicronsPerPixel({ GeoTIFFImages: [] })).toBeNull();
    });
});
