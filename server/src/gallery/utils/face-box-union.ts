import type { SqlBool } from 'kysely';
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

/** A detected face matches a metadata face when at least this much of the smaller of the two boxes lies in both. */
const METADATA_MATCH_OVERLAP = 0.5;

const normalized = (face: StoredFaceBox) => ({
  x1: face.boundingBoxX1 / face.imageWidth,
  y1: face.boundingBoxY1 / face.imageHeight,
  x2: face.boundingBoxX2 / face.imageWidth,
  y2: face.boundingBoxY2 / face.imageHeight,
});

/**
How much of the smaller of a stored face and a detected box lies inside the other, after scaling both to the image.
Metadata regions are drawn by people and tools that frame a face differently from the detector, often a looser box
around the whole head or a tight square over the features, so one box usually sits inside the other while their
intersection over union stays below 0.5.
*/
export const overlapOfSmaller = (
  face: StoredFaceBox,
  box: BoundingBox,
  imageWidth: number,
  imageHeight: number,
): number => {
  const a = normalized(face);
  const b = { x1: box.x1 / imageWidth, y1: box.y1 / imageHeight, x2: box.x2 / imageWidth, y2: box.y2 / imageHeight };
  const intersection =
    Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const smaller = Math.min((a.x2 - a.x1) * (a.y2 - a.y1), (b.x2 - b.x1) * (b.y2 - b.y1));
  return smaller > 0 ? intersection / smaller : 0;
};

/**
Pairs detected boxes with the metadata (EXIF or sidecar) faces they show, by `overlapOfSmaller`, best overlap first, so
each face and each detection is used once. Returns the matched face for each detection's index.
*/
export const matchMetadataFaces = <T extends StoredFaceBox & { id: string; isPet?: SqlBool }>(
  faces: T[],
  boxes: BoundingBox[],
  imageWidth: number,
  imageHeight: number,
): Map<number, T> => {
  const candidates: { face: T; index: number; overlap: number }[] = [];
  for (const face of faces) {
    if (face.sourceType !== SourceType.Exif || face.isPet) {
      continue;
    }
    for (const [index, box] of boxes.entries()) {
      const overlap = overlapOfSmaller(face, box, imageWidth, imageHeight);
      if (overlap >= METADATA_MATCH_OVERLAP) {
        candidates.push({ face, index, overlap });
      }
    }
  }

  const matched = new Map<number, T>();
  const used = new Set<string>();
  for (const { face, index } of candidates.sort((a, b) => b.overlap - a.overlap)) {
    if (matched.has(index) || used.has(face.id)) {
      continue;
    }
    matched.set(index, face);
    used.add(face.id);
  }
  return matched;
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
