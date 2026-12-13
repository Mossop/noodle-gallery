import { AssetFileType, JobStatus, SourceType } from 'src/enum.js';
import { PersonService } from 'src/services/person.service.js';
import { AssetFaceFactory } from 'test/factories/asset-face.factory.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { PersonGroupFactory } from 'test/factories/person-group.factory.js';
import { PersonFactory } from 'test/factories/person.factory.js';
import { getForDetectedFaces, getForFaceSearch, getForFacialRecognitionJob } from 'test/mappers.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

// Chloë in 260627-115003.jpg: a square EXIF region over a 2160x1440 preview's taller detection. Their
// intersection over union is 0.44, but 86% of the EXIF region lies in the detection.
const exifFace = () =>
  AssetFaceFactory.create({
    sourceType: SourceType.Exif,
    imageWidth: 4929,
    imageHeight: 3286,
    boundingBoxX1: 2112,
    boundingBoxY1: 841,
    boundingBoxX2: 2451,
    boundingBoxY2: 1182,
  });
const detected = { x1: 947, y1: 345, x2: 1106, y2: 597 };

// Gallery hooks in PersonService, tested beside upstream's person.service.spec.ts.
describe(PersonService.name, () => {
  let sut: PersonService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(PersonService));
    mocks.sharedSpace.getSpaceIdsForAsset.mockResolvedValue([]);
    mocks.faceIdentity.ensurePersonIdentity.mockResolvedValue({ id: 'identity-1' } as any);
  });

  /** Recognises one face, with video face detection on and `createPeople` as given. */
  const recognise = async ({ createPeople, isVideo }: { createPeople: boolean; isVideo: boolean }) => {
    const asset = AssetFactory.create();
    const face = AssetFaceFactory.create({ assetId: asset.id });
    const group = PersonGroupFactory.create();
    mocks.systemMetadata.get.mockResolvedValue({
      machineLearning: { facialRecognition: { minFaces: 1, video: { enabled: true, createPeople } } },
    });
    mocks.person.getFaceForFacialRecognitionJob.mockResolvedValue(getForFacialRecognitionJob(face, asset));
    mocks.search.searchFaces.mockResolvedValueOnce([getForFaceSearch(face, 0)]).mockResolvedValueOnce([]);
    mocks.videoFace.isVideoFace.mockResolvedValue(isVideo);
    mocks.person.createGroup.mockResolvedValue(group);
    mocks.person.create.mockResolvedValue(PersonFactory.create({ personGroupId: group.id }));

    await sut.handleRecognizeFaces({ id: face.id, deferred: true });
  };

  /** Recognises one video face whose best sighting has `score`, with `minRecognitionScore` as given. */
  const recogniseScored = async ({ score, minRecognitionScore }: { score?: number; minRecognitionScore?: number }) => {
    const asset = AssetFactory.create();
    const face = AssetFaceFactory.create({ assetId: asset.id });
    const group = PersonGroupFactory.create();
    mocks.systemMetadata.get.mockResolvedValue({
      machineLearning: {
        facialRecognition: { minFaces: 1, video: { enabled: true, createPeople: true, minRecognitionScore } },
      },
    });
    mocks.person.getFaceForFacialRecognitionJob.mockResolvedValue(getForFacialRecognitionJob(face, asset));
    mocks.search.searchFaces.mockResolvedValueOnce([getForFaceSearch(face, 0)]).mockResolvedValueOnce([]);
    mocks.videoFace.isVideoFace.mockResolvedValue(true);
    mocks.videoFace.getBestSightingScore.mockResolvedValue(score);
    mocks.person.createGroup.mockResolvedValue(group);
    mocks.person.create.mockResolvedValue(PersonFactory.create({ personGroupId: group.id }));

    return sut.handleRecognizeFaces({ id: face.id, deferred: true });
  };

  describe('getAll', () => {
    // #1417: the People page's order must reach the paged query, or each page is sorted on its own.
    it.each(['photoCount', 'name', undefined] as const)(
      'forwards sortBy=%s to the identity resolver',
      async (sortBy) => {
        const auth = AuthFactory.create();
        const faceIdentity = mocks.faceIdentity as any;
        mocks.user.getMetadata.mockResolvedValue([]);
        faceIdentity.getAccessiblePeople ??= vi.fn();
        faceIdentity.getAccessiblePeople.mockResolvedValue({ total: 0, hidden: 0, hasNextPage: false, people: [] });

        await sut.getAll(auth, { withHidden: false, withSharedSpaces: true, page: 2, size: 150, sortBy });

        expect(faceIdentity.getAccessiblePeople).toHaveBeenCalledWith(
          auth.user.id,
          expect.objectContaining({ page: 2, size: 150, sortBy }),
        );
      },
    );
  });

  /** Detects one face matching a stored `sourceType` face over a half-size preview. */
  const detect = async (sourceType: SourceType) => {
    const face = AssetFaceFactory.create({
      sourceType,
      imageWidth: 1000,
      imageHeight: 800,
      boundingBoxX1: 200,
      boundingBoxY1: 160,
      boundingBoxX2: 500,
      boundingBoxY2: 400,
    });
    const asset = AssetFactory.from({ id: face.assetId })
      .face(face)
      .file({ type: AssetFileType.Preview, path: '/preview.jpg' })
      .exif()
      .build();
    mocks.assetJob.getForDetectFacesJob.mockResolvedValue(getForDetectedFaces(asset));
    // half-size preview: (180, 180)-(520, 380) in the original, IoU 0.6 with the stored box
    mocks.machineLearning.detectFaces.mockResolvedValue({
      imageWidth: 500,
      imageHeight: 400,
      faces: [{ boundingBox: { x1: 90, y1: 90, x2: 260, y2: 190 }, embedding: '[1, 2, 3, 4]', score: 0.99 }],
    });

    await expect(sut.handleDetectFaces({ id: asset.id })).resolves.toBe(JobStatus.Success);
    expect(mocks.person.refreshFaces).toHaveBeenCalledWith([], [], [{ faceId: face.id, embedding: '[1, 2, 3, 4]' }]);
    return face;
  };

  /** Detects `boxes` on a 2160x1440 preview of the asset holding `faces`. */
  const detectBoxes = async (
    faces: ReturnType<typeof AssetFaceFactory.create>[],
    boxes: { x1: number; y1: number; x2: number; y2: number }[],
  ) => {
    const builder = AssetFactory.from({ id: faces[0].assetId });
    for (const face of faces) {
      builder.face(face);
    }
    const asset = builder.file({ type: AssetFileType.Preview, path: '/preview.jpg' }).exif().build();
    mocks.assetJob.getForDetectFacesJob.mockResolvedValue(getForDetectedFaces(asset));
    mocks.machineLearning.detectFaces.mockResolvedValue({
      imageWidth: 2160,
      imageHeight: 1440,
      faces: boxes.map((boundingBox, i) => ({ boundingBox, embedding: `[${i}]`, score: 0.99 })),
    });

    await expect(sut.handleDetectFaces({ id: asset.id })).resolves.toBe(JobStatus.Success);
  };

  describe('handleDetectFaces', () => {
    it('widens a matched metadata face to cover the detected box', async () => {
      const face = await detect(SourceType.Exif);

      expect(mocks.galleryPerson.updateFaceBoxes).toHaveBeenCalledWith([
        { id: face.id, boundingBoxX1: 180, boundingBoxY1: 160, boundingBoxX2: 520, boundingBoxY2: 400 },
      ]);
    });

    it('keeps the box of a matched manual face', async () => {
      await detect(SourceType.Manual);

      expect(mocks.galleryPerson.updateFaceBoxes).toHaveBeenCalledWith([]);
    });

    describe('a metadata face drawn differently from the detection', () => {
      it('is matched and widened instead of gaining a separate detected face', async () => {
        const face = exifFace();
        await detectBoxes([face], [detected]);

        expect(mocks.person.refreshFaces).toHaveBeenCalledWith([], [], [{ faceId: face.id, embedding: '[0]' }]);
        expect(mocks.crypto.randomUUID).not.toHaveBeenCalled();
        expect(mocks.galleryPerson.updateFaceBoxes).toHaveBeenCalledWith([
          { id: face.id, boundingBoxX1: 2112, boundingBoxY1: 787, boundingBoxX2: 2524, boundingBoxY2: 1363 },
        ]);
      });

      it('replaces the detected face an earlier run kept beside it', async () => {
        const face = exifFace();
        const stale = AssetFaceFactory.create({
          assetId: face.assetId,
          sourceType: SourceType.MachineLearning,
          imageWidth: 2160,
          imageHeight: 1440,
          boundingBoxX1: detected.x1,
          boundingBoxY1: detected.y1,
          boundingBoxX2: detected.x2,
          boundingBoxY2: detected.y2,
        });
        await detectBoxes([face, stale], [detected]);

        expect(mocks.person.refreshFaces).toHaveBeenCalledWith([], [stale.id], [{ faceId: face.id, embedding: '[0]' }]);
        expect(mocks.faceIdentity.unlinkFaces).toHaveBeenCalledWith([stale.id]);
      });

      it('goes to the detection that overlaps it best, and the other detection becomes a new face', async () => {
        const face = exifFace();
        // lies wholly inside the EXIF region, so overlaps it better than `detected` does
        const inside = { x1: 960, y1: 380, x2: 1090, y2: 500 };
        mocks.crypto.randomUUID.mockReturnValue('new-face');
        await detectBoxes([face], [detected, inside]);

        expect(mocks.person.refreshFaces).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              id: 'new-face',
              boundingBoxX1: detected.x1,
              boundingBoxY1: detected.y1,
              boundingBoxX2: detected.x2,
              boundingBoxY2: detected.y2,
            }),
          ],
          [],
          [
            { faceId: 'new-face', embedding: '[0]' },
            { faceId: face.id, embedding: '[1]' },
          ],
        );
      });
    });
  });

  describe('handleRecognizeFaces', () => {
    it('leaves the other faces of the same video out of both recognition searches (issue 1306)', async () => {
      const asset = AssetFactory.create();
      const face = AssetFaceFactory.create({ assetId: asset.id });
      const group = PersonGroupFactory.create();
      mocks.systemMetadata.get.mockResolvedValue({ machineLearning: { facialRecognition: { minFaces: 1 } } });
      mocks.person.getFaceForFacialRecognitionJob.mockResolvedValue(getForFacialRecognitionJob(face, asset));
      mocks.search.searchFaces.mockResolvedValueOnce([getForFaceSearch(face, 0)]).mockResolvedValueOnce([]);
      mocks.person.createGroup.mockResolvedValue(group);
      mocks.person.create.mockResolvedValue(PersonFactory.create({ personGroupId: group.id }));

      await sut.handleRecognizeFaces({ id: face.id });

      expect(mocks.search.searchFaces).toHaveBeenCalledTimes(2);
      expect(mocks.search.searchFaces).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ excludeOtherFacesOfVideo: face.id }),
      );
      expect(mocks.search.searchFaces).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ hasPerson: true, excludeOtherFacesOfVideo: face.id }),
      );
    });

    describe('minRecognitionScore', () => {
      it('leaves a video face below the score unassigned, without searching (default 0.75)', async () => {
        await expect(recogniseScored({ score: 0.74 })).resolves.toBe(JobStatus.Skipped);

        expect(mocks.search.searchFaces).not.toHaveBeenCalled();
        expect(mocks.person.createGroup).not.toHaveBeenCalled();
        expect(mocks.person.reassignFaces).not.toHaveBeenCalled();
      });

      it('recognises a video face at or above the score', async () => {
        await recogniseScored({ score: 0.75 });

        expect(mocks.search.searchFaces).toHaveBeenCalled();
        expect(mocks.person.createGroup).toHaveBeenCalled();
      });

      it('recognises every video face when set to 0', async () => {
        await recogniseScored({ score: 0.2, minRecognitionScore: 0 });

        expect(mocks.videoFace.getBestSightingScore).not.toHaveBeenCalled();
        expect(mocks.person.createGroup).toHaveBeenCalled();
      });

      it('recognises photo faces and unscored faces as before', async () => {
        await recogniseScored({ score: undefined });

        expect(mocks.person.createGroup).toHaveBeenCalled();
      });
    });

    describe('createPeople', () => {
      it('lets a video face start a new person by default', async () => {
        await recognise({ createPeople: true, isVideo: true });

        expect(mocks.person.createGroup).toHaveBeenCalled();
      });

      it('never starts a person from a video face when off', async () => {
        await recognise({ createPeople: false, isVideo: true });

        expect(mocks.person.createGroup).not.toHaveBeenCalled();
      });

      it('still starts people from photo faces when off', async () => {
        await recognise({ createPeople: false, isVideo: false });

        expect(mocks.person.createGroup).toHaveBeenCalled();
      });
    });
  });

  // Person covers (specs/2026-11-21-person-cover-quality-design.md).
  describe('person covers', () => {
    it('records a featured photo set through PUT /people/:id as hand-picked', async () => {
      const auth = AuthFactory.create();
      const person = PersonFactory.create();
      const face = AssetFaceFactory.create({ personGroupId: person.personGroupId });
      mocks.person.getByGroupIdOnly.mockResolvedValue(person);
      mocks.person.update.mockResolvedValue(person);
      mocks.person.getForFeatureFaceUpdate.mockResolvedValue(face);
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([face.assetId]));
      mocks.access.galleryPerson.checkOwnerAccess.mockResolvedValue(new Set([person.personGroupId]));

      await sut.update(auth, person.personGroupId, { featureFaceAssetId: face.assetId });

      expect(mocks.personCover.recordHandPick).toHaveBeenCalledWith(person.personGroupId, face.id);
    });

    it('records nothing for an update that leaves the cover alone', async () => {
      const auth = AuthFactory.create();
      const person = PersonFactory.create();
      mocks.person.getByGroupIdOnly.mockResolvedValue(person);
      mocks.person.update.mockResolvedValue(person);
      mocks.access.galleryPerson.checkOwnerAccess.mockResolvedValue(new Set([person.personGroupId]));

      await sut.update(auth, person.personGroupId, { name: 'Ada' });

      expect(mocks.personCover.recordHandPick).not.toHaveBeenCalled();
    });
  });
});
