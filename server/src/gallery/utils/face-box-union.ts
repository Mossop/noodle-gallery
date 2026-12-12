import { SourceType } from 'src/enum.js';
import type { BoundingBox } from 'src/repositories/machine-learning.repository.js';

type StoredFaceBox = {
  sourceType: SourceType;
  imageWidth: number;
  imageHeight: number;
  boundingBoxX1: number;
  boundingBoxY1: number;
  boundingBoxX2: number;
  boundingBoxY2: number;
};

export type FaceBoxUpdate = {
  id: string;
  boundingBoxX1: number;
  boundingBoxY1: number;
  boundingBoxX2: number;
  boundingBoxY2: number;
};

/**
When face detection matches a face imported from EXIF or a sidecar, the face keeps its metadata identity but grows to
cover both regions: metadata regions are often drawn tighter or looser than the detector's. The detected box is
scaled into the stored face's image dimensions (metadata faces use the original's, detection the preview's), the
detected box is rounded outwards and clamped to the image. Returns undefined for any other source, or when the stored box
already covers the detected one.
*/
export const unionMetadataFaceBox = (
  face: StoredFaceBox & { id: string },
  box: BoundingBox,
  imageWidth: number,
  imageHeight: number,
): FaceBoxUpdate | undefined => {
  if (face.sourceType !== SourceType.Exif) {
    return;
  }

  const scaleX = face.imageWidth / imageWidth;
  const scaleY = face.imageHeight / imageHeight;
  const x1 = Math.min(face.boundingBoxX1, Math.max(0, Math.floor(box.x1 * scaleX)));
  const y1 = Math.min(face.boundingBoxY1, Math.max(0, Math.floor(box.y1 * scaleY)));
  const x2 = Math.max(face.boundingBoxX2, Math.min(face.imageWidth, Math.ceil(box.x2 * scaleX)));
  const y2 = Math.max(face.boundingBoxY2, Math.min(face.imageHeight, Math.ceil(box.y2 * scaleY)));

  if (
    x1 === face.boundingBoxX1 &&
    y1 === face.boundingBoxY1 &&
    x2 === face.boundingBoxX2 &&
    y2 === face.boundingBoxY2
  ) {
    return;
  }

  return { id: face.id, boundingBoxX1: x1, boundingBoxY1: y1, boundingBoxX2: x2, boundingBoxY2: y2 };
};
