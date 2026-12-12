import { SourceType } from 'src/enum.js';
import { unionMetadataFaceBox } from 'src/gallery/utils/face-box-union.js';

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
