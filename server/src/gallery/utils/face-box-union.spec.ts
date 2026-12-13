import { SourceType } from 'src/enum.js';
import { matchMetadataFaces, overlapOfSmaller, unionMetadataFaceBox } from 'src/gallery/utils/face-box-union.js';

const face = (overrides: Partial<Parameters<typeof unionMetadataFaceBox>[0]> = {}) => ({
  id: 'face-1',
  sourceType: SourceType.Exif,
  imageWidth: 1000,
  imageHeight: 800,
  boundingBoxX1: 200,
  boundingBoxY1: 160,
  boundingBoxX2: 500,
  boundingBoxY2: 400,
  ...overrides,
});

describe(unionMetadataFaceBox.name, () => {
  it('covers both boxes, scaling the detected one into the stored dimensions', () => {
    // preview is half size: (90, 90)-(260, 190) is (180, 180)-(520, 380) in the original
    expect(unionMetadataFaceBox(face(), { x1: 90, y1: 90, x2: 260, y2: 190 }, 500, 400)).toEqual({
      id: 'face-1',
      boundingBoxX1: 180,
      boundingBoxY1: 160,
      boundingBoxX2: 520,
      boundingBoxY2: 400,
    });
  });

  it('rounds the detected box outwards', () => {
    expect(unionMetadataFaceBox(face(), { x1: 99.7, y1: 80, x2: 250.2, y2: 200 }, 500, 400)).toEqual({
      id: 'face-1',
      boundingBoxX1: 199,
      boundingBoxY1: 160,
      boundingBoxX2: 501,
      boundingBoxY2: 400,
    });
  });

  it('clamps the detected box to the image', () => {
    const stored = face({ boundingBoxX1: 10, boundingBoxY1: 10, boundingBoxX2: 300, boundingBoxY2: 300 });
    expect(unionMetadataFaceBox(stored, { x1: -20, y1: -5, x2: 600, y2: 450 }, 500, 400)).toEqual({
      id: 'face-1',
      boundingBoxX1: 0,
      boundingBoxY1: 0,
      boundingBoxX2: 1000,
      boundingBoxY2: 800,
    });
  });

  it('returns nothing when the stored box already covers the detected one', () => {
    expect(unionMetadataFaceBox(face(), { x1: 110, y1: 90, x2: 240, y2: 190 }, 500, 400)).toBeUndefined();
  });

  it.each([SourceType.MachineLearning, SourceType.Manual])('leaves %s faces alone', (sourceType) => {
    expect(unionMetadataFaceBox(face({ sourceType }), { x1: 0, y1: 0, x2: 500, y2: 400 }, 500, 400)).toBeUndefined();
  });
});

describe(overlapOfSmaller.name, () => {
  it('is 1 when the detected box lies inside a larger metadata box', () => {
    // (220, 200)-(480, 360) in the original
    expect(overlapOfSmaller(face(), { x1: 110, y1: 100, x2: 240, y2: 180 }, 500, 400)).toBe(1);
  });

  it('measures against the metadata box when it is the smaller one', () => {
    // the metadata box (200, 160)-(500, 400) has its left half inside (0, 0)-(350, 800) in the original
    expect(overlapOfSmaller(face(), { x1: 0, y1: 0, x2: 175, y2: 400 }, 500, 400)).toBeCloseTo(0.5);
  });

  it('is 0 for boxes that do not touch', () => {
    expect(overlapOfSmaller(face(), { x1: 300, y1: 300, x2: 400, y2: 400 }, 500, 400)).toBe(0);
  });
});

describe(matchMetadataFaces.name, () => {
  // Chloë in 260627-115003.jpg: a square metadata region and a taller detection (intersection over union 0.44)
  const chloe = face({
    imageWidth: 4929,
    imageHeight: 3286,
    boundingBoxX1: 2112,
    boundingBoxY1: 841,
    boundingBoxX2: 2451,
    boundingBoxY2: 1182,
  });
  const detected = { x1: 947, y1: 345, x2: 1106, y2: 597 };

  it('matches a detection to the metadata face it mostly covers', () => {
    expect(matchMetadataFaces([chloe], [detected], 2160, 1440)).toEqual(new Map([[0, chloe]]));
  });

  it('gives a metadata face to its best detection only', () => {
    const inside = { x1: 960, y1: 380, x2: 1090, y2: 500 };
    const matched = matchMetadataFaces([chloe], [detected, inside], 2160, 1440);

    expect(matched).toEqual(new Map([[1, chloe]]));
  });

  it('matches detections below half overlap to nothing', () => {
    // like 231225-100353.jpg: a small detection well away from the region
    expect(matchMetadataFaces([chloe], [{ x1: 1940, y1: 148, x2: 2017, y2: 246 }], 2160, 1440).size).toBe(0);
  });

  it.each([SourceType.MachineLearning, SourceType.Manual])('ignores %s faces', (sourceType) => {
    expect(matchMetadataFaces([{ ...chloe, sourceType }], [detected], 2160, 1440).size).toBe(0);
  });

  it('ignores pet faces', () => {
    expect(matchMetadataFaces([{ ...chloe, isPet: true }], [detected], 2160, 1440).size).toBe(0);
  });
});
