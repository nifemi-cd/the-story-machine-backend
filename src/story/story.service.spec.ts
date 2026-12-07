import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { AppException } from '../common/exceptions/app.exception.js';
import { MailService } from '../mail/mail.service.js';
import { User, type UserDocument } from '../user/entities/user.entity.js';
import { Chapter } from '../chapter/entities/chapter.entity.js';
import { Comment } from '../comment/entities/comment.entity.js';
import { StorageService } from '../storage/storage.service.js';
import { StoryService } from './story.service.js';
import { DraftService } from './draft.service.js';
import { Story } from './entities/story.entity.js';
import { StoryStatus } from './enums/story-status.enum.js';

// mongoose queries are awaited through .exec() so the mocks need it too
const execResolving = (value: unknown) => ({
  exec: () => Promise.resolve(value),
});

describe('StoryService', () => {
  let service: StoryService;
  const authorId = new Types.ObjectId().toString();
  // the logged in user, who wrote the stories below unless a test says otherwise
  const userId = new Types.ObjectId(authorId);
  const user = {
    _id: userId,
    username: 'ada_writes',
    email: 'ada@example.com',
  } as UserDocument;
  const someoneElse = new Types.ObjectId();
  // find() is chained (sort, skip, limit, populate) so each step returns the same mock
  const query = {
    sort: vi.fn(() => query),
    skip: vi.fn(() => query),
    limit: vi.fn(() => query),
    populate: vi.fn(() => query),
    exec: vi.fn(),
  };
  // what the GET routes ask mongoose to fill in for each story
  const authorFields = { path: 'author', select: 'displayName -_id' };
  const storyModel = {
    create: vi.fn(),
    find: vi.fn(() => query),
    countDocuments: vi.fn(),
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
    findByIdAndDelete: vi.fn(),
    exists: vi.fn(),
    updateOne: vi.fn(),
  };
  const userModel = { exists: vi.fn(), findById: vi.fn() };
  // find is only used to check the chapters' scripts when publishing
  const chapterModel = {
    deleteMany: vi.fn(),
    find: vi.fn(() => ({ sort: () => execResolving([]) })),
  };
  const commentModel = { deleteMany: vi.fn() };
  // fake storage so unit tests never upload anything to azure
  const storage = {
    upload: vi.fn(),
    download: vi.fn(),
    delete: vi.fn(),
    nameFromUrl: vi.fn(),
  };

  const mailService = { sendTemplate: vi.fn() };
  // no story has unpublished changes unless a test says otherwise
  const drafts = {
    find: vi.fn(),
    findForStories: vi.fn(),
    saveFields: vi.fn(),
    apply: vi.fn(),
    discard: vi.fn(),
    removeForStory: vi.fn(),
    chapterDocs: vi.fn(),
    addAsset: vi.fn(),
    removeAsset: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    storyModel.create.mockImplementation((doc: object) =>
      Promise.resolve({ _id: 'new-id', ...doc }),
    );
    storyModel.updateOne.mockReturnValue(execResolving({}));
    drafts.find.mockResolvedValue(null);
    drafts.findForStories.mockResolvedValue(new Map());

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StoryService,
        { provide: getModelToken(Story.name), useValue: storyModel },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(Chapter.name), useValue: chapterModel },
        { provide: getModelToken(Comment.name), useValue: commentModel },
        { provide: StorageService, useValue: storage },
        { provide: MailService, useValue: mailService },
        { provide: DraftService, useValue: drafts },
      ],
    }).compile();

    service = module.get<StoryService>(StoryService);
  });

  // returns a findById mock result for a story with these fields
  // written by the logged in user unless authorId is overridden
  // $locals is where the service marks hasPendingChanges on a real document
  const storyFound = (fields: object = {}) =>
    execResolving({ authorId: userId, $locals: {}, ...fields });

  // a story from the logged in user's own list, which gets checked for drafts
  const ownStory = () => ({
    _id: new Types.ObjectId(),
    title: 'a',
    $locals: {},
  });

  // returns the error a promise rejects with
  const errorFrom = (promise: Promise<unknown>) =>
    promise.catch((e: unknown) => e) as Promise<AppException>;

  describe('create', () => {
    const dto = { title: 'The Lighthouse Keeper' };

    it('saves the story with the logged in user as the author', async () => {
      await service.create(userId, { ...dto });

      expect(storyModel.create).toHaveBeenCalledWith({
        ...dto,
        authorId: userId,
      });
    });

    it('keeps a sent default emotion where it is instead of adding another', async () => {
      await service.create(userId, {
        ...dto,
        characters: [
          {
            name: 'Cindy',
            description: 'A light sleeper',
            emotions: [{ emotion: 'worried' }, { emotion: 'default' }],
          },
        ],
      });

      expect(storyModel.create).toHaveBeenCalledWith({
        ...dto,
        authorId: userId,
        characters: [
          {
            name: 'Cindy',
            description: 'A light sleeper',
            emotions: [
              {
                emotion: 'worried',
                image: null,
                portrait_x: 0,
                portrait_y: 0,
                zoom: 100,
              },
              {
                emotion: 'default',
                image: null,
                portrait_x: 0,
                portrait_y: 0,
                zoom: 100,
              },
            ],
          },
        ],
      });
    });
  });

  describe('findAll', () => {
    beforeEach(() => {
      query.exec.mockResolvedValue([{ title: 'a' }]);
      storyModel.countDocuments.mockReturnValue(execResolving(21));
    });

    it('returns the page of stories with pagination meta', async () => {
      const result = await service.findAll({ page: 2, limit: 20 });

      expect(result).toEqual({
        items: [{ title: 'a' }],
        meta: { page: 2, limit: 20, total: 21, totalPages: 2 },
      });
      expect(query.skip).toHaveBeenCalledWith(20);
      expect(query.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    });

    it('lists only published stories when no filters are given', async () => {
      await service.findAll({ page: 1, limit: 20 });

      const filter = { status: StoryStatus.Published };
      expect(storyModel.find).toHaveBeenCalledWith(filter);
      expect(storyModel.countDocuments).toHaveBeenCalledWith(filter);
    });

    it("lists only an author's published stories for anyone else", async () => {
      await service.findAll(
        { page: 1, limit: 20, authorId },
        new Types.ObjectId(),
      );

      expect(storyModel.find).toHaveBeenCalledWith({
        authorId: new Types.ObjectId(authorId),
        status: StoryStatus.Published,
      });
    });

    it('lists all of your own stories when no status is given', async () => {
      query.exec.mockResolvedValue([ownStory()]);

      await service.findAll(
        { page: 1, limit: 20, authorId },
        new Types.ObjectId(authorId),
      );

      expect(storyModel.find).toHaveBeenCalledWith({
        authorId: new Types.ObjectId(authorId),
      });
    });

    it('lists your own drafts', async () => {
      query.exec.mockResolvedValue([ownStory()]);

      await service.findAll(
        { page: 1, limit: 20, authorId, status: StoryStatus.Draft },
        new Types.ObjectId(authorId),
      );

      expect(storyModel.find).toHaveBeenCalledWith({
        authorId: new Types.ObjectId(authorId),
        status: StoryStatus.Draft,
      });
    });

    it.each([
      ['nobody is logged in', authorId, undefined, 401],
      ['the author is someone else', authorId, new Types.ObjectId(), 403],
      ['no author is given', undefined, new Types.ObjectId(), 403],
    ])(
      'refuses to list drafts when %s',
      async (_label, author, viewerId, status) => {
        const error = await service
          .findAll(
            {
              page: 1,
              limit: 20,
              authorId: author,
              status: StoryStatus.Draft,
            },
            viewerId,
          )
          .catch((e: unknown) => e);

        expect((error as AppException).getStatus()).toBe(status);
        expect(storyModel.find).not.toHaveBeenCalled();
      },
    );

    it('filters by author and status, counting with the same filter', async () => {
      await service.findAll({
        page: 1,
        limit: 20,
        authorId,
        status: StoryStatus.Published,
      });

      const filter = {
        authorId: new Types.ObjectId(authorId),
        status: StoryStatus.Published,
      };
      expect(storyModel.find).toHaveBeenCalledWith(filter);
      expect(storyModel.countDocuments).toHaveBeenCalledWith(filter);
    });

    it("fills in each story's author with only their display name", async () => {
      await service.findAll({ page: 1, limit: 20 });

      expect(query.populate).toHaveBeenCalledWith(authorFields);
    });
  });

  describe('findOne', () => {
    const id = new Types.ObjectId();

    // findById(...).populate(...).exec()
    const storyPopulated = (value: unknown) => {
      const populate = vi.fn(() => execResolving(value));
      storyModel.findById.mockReturnValue({ populate });
      return populate;
    };

    it("returns the story with its author's display name filled in", async () => {
      const story = {
        _id: id,
        title: 'a',
        status: StoryStatus.Published,
        author: { _id: userId, displayName: 'Ada Writes' },
      };
      const populate = storyPopulated(story);

      await expect(service.findOne(id)).resolves.toBe(story);
      expect(storyModel.findById).toHaveBeenCalledWith(id);
      expect(populate).toHaveBeenCalledWith(authorFields);
    });

    it('returns a draft to its author', async () => {
      const draft = {
        _id: id,
        authorId: userId,
        status: StoryStatus.Draft,
        $locals: {},
      };
      storyPopulated(draft);

      await expect(service.findOne(id, userId)).resolves.toBe(draft);
    });

    it.each([
      ['nobody is logged in', undefined, 401],
      ['someone else is logged in', new Types.ObjectId(), 403],
    ])(
      'refuses to return a draft when %s',
      async (_label, viewerId, status) => {
        storyPopulated({
          _id: id,
          authorId: userId,
          status: StoryStatus.Draft,
        });

        const error = await service
          .findOne(id, viewerId)
          .catch((e: unknown) => e);

        expect((error as AppException).getStatus()).toBe(status);
      },
    );

    it('throws a 404 when the story does not exist', async () => {
      storyPopulated(null);

      const error = await service.findOne(id).catch((e: unknown) => e);

      expect((error as AppException).getStatus()).toBe(404);
    });
  });

  describe('findWithAuthorName', () => {
    const id = new Types.ObjectId();

    it("returns the story with its author's username", async () => {
      const story = { _id: id, authorId, status: StoryStatus.Published };
      storyModel.findById.mockReturnValue(execResolving(story));
      const select = vi.fn(() => execResolving({ username: 'mock-author' }));
      userModel.findById.mockReturnValue({ select });

      await expect(service.findWithAuthorName(id)).resolves.toEqual({
        story,
        author: 'mock-author',
        // only the author gets their draft
        draft: null,
      });
      expect(userModel.findById).toHaveBeenCalledWith(authorId);
      expect(select).toHaveBeenCalledWith('username');
    });

    it('returns a draft to its author', async () => {
      const draft = {
        _id: id,
        authorId: userId,
        status: StoryStatus.Draft,
        $locals: {},
      };
      storyModel.findById.mockReturnValue(execResolving(draft));
      userModel.findById.mockReturnValue({
        select: () => execResolving({ username: 'mock-author' }),
      });

      await expect(
        service.findWithAuthorName(id, userId),
      ).resolves.toMatchObject({ story: draft });
    });

    it.each([
      ['nobody is logged in', undefined, 401],
      ['someone else is logged in', new Types.ObjectId(), 403],
    ])(
      'refuses to return a draft when %s',
      async (_label, viewerId, status) => {
        storyModel.findById.mockReturnValue(
          execResolving({
            _id: id,
            authorId: userId,
            status: StoryStatus.Draft,
          }),
        );

        const error = await service
          .findWithAuthorName(id, viewerId)
          .catch((e: unknown) => e);

        expect((error as AppException).getStatus()).toBe(status);
        expect(userModel.findById).not.toHaveBeenCalled();
      },
    );

    it('throws a 404 when the story does not exist', async () => {
      storyModel.findById.mockReturnValue(execResolving(null));

      const error = await service
        .findWithAuthorName(id)
        .catch((e: unknown) => e);

      expect((error as AppException).getStatus()).toBe(404);
      expect(userModel.findById).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    const id = new Types.ObjectId();
    const updated = { _id: id, title: 'New', $locals: {} };

    beforeEach(() => {
      storyModel.findById.mockReturnValue(
        storyFound({ status: StoryStatus.Draft }),
      );
      storyModel.findByIdAndUpdate.mockReturnValue(execResolving(updated));
    });

    const sentChanges = () =>
      storyModel.findByIdAndUpdate.mock.calls[0][1] as Record<string, unknown>;

    it('applies only the sent fields and returns the updated story', async () => {
      await expect(
        service.update(id, user, { title: 'New', description: undefined }),
      ).resolves.toBe(updated);

      expect(storyModel.findByIdAndUpdate).toHaveBeenCalledWith(
        id,
        { title: 'New' },
        { returnDocument: 'after', runValidators: true },
      );
    });

    it('rejects a story someone else wrote with a 403 and changes nothing', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ authorId: someoneElse }),
      );

      const error = await errorFrom(service.update(id, user, { title: 'X' }));

      expect(error).toBeInstanceOf(AppException);
      expect(error.getStatus()).toBe(403);
      expect(storyModel.findByIdAndUpdate).not.toHaveBeenCalled();
    });

    it('replaces the characters, adding the default emotion', async () => {
      await service.update(id, user, {
        characters: [{ name: 'Dave', emotions: [{ emotion: 'angry' }] }],
      });

      expect(sentChanges()).toEqual({
        characters: [
          {
            name: 'Dave',
            description: null,
            emotions: [
              {
                emotion: 'default',
                image: null,
                portrait_x: 0,
                portrait_y: 0,
                zoom: 100,
              },
              {
                emotion: 'angry',
                image: null,
                portrait_x: 0,
                portrait_y: 0,
                zoom: 100,
              },
            ],
          },
        ],
      });
    });

    describe('pictures', () => {
      const images = 'https://example.blob.core.windows.net/images';
      const own = `${id.toString()}/dave.png`;

      beforeEach(() => {
        storyModel.findById.mockReturnValue(
          storyFound({ status: StoryStatus.Draft, assets: [own] }),
        );
        // like the real one: the name after the container, or null
        storage.nameFromUrl.mockImplementation((url: string) =>
          url.startsWith(`${images}/`) ? url.slice(images.length + 1) : null,
        );
      });

      it('saves pictures and backgrounds, filling in what was left out', async () => {
        await service.update(id, user, {
          characters: [
            {
              name: 'Dave',
              emotions: [
                {
                  emotion: 'default',
                  image: `${images}/${own}`,
                  portrait_x: -12.5,
                  zoom: 150,
                },
              ],
            },
          ],
          backgrounds: [
            { background: 'Cabin interior', image: `${images}/${own}` },
          ],
        });

        expect(sentChanges()).toEqual({
          characters: [
            {
              name: 'Dave',
              description: null,
              emotions: [
                {
                  emotion: 'default',
                  image: `${images}/${own}`,
                  portrait_x: -12.5,
                  portrait_y: 0,
                  zoom: 150,
                },
              ],
            },
          ],
          backgrounds: [
            {
              background: 'Cabin interior',
              image: `${images}/${own}`,
              portrait_x: 0,
              portrait_y: 0,
              zoom: 100,
            },
          ],
        });
      });

      it("rejects images that aren't this story's, naming each one, and saves nothing", async () => {
        const error = await errorFrom(
          service.update(id, user, {
            characters: [
              {
                name: 'Dave',
                emotions: [
                  { emotion: 'default', image: `${images}/${own}` },
                  { emotion: 'angry', image: 'https://tracker.example/x.png' },
                ],
              },
            ],
            backgrounds: [
              {
                background: 'Cabin',
                image: `${images}/other-story/cabin.png`,
              },
            ],
          }),
        );

        expect(error.getStatus()).toBe(400);
        expect(error.errors?.map((e) => e.field)).toEqual([
          'characters.0.emotions.1.image',
          'backgrounds.0.image',
        ]);
        expect(storyModel.findByIdAndUpdate).not.toHaveBeenCalled();
      });

      it('rejects any image on a new story, since nothing is uploaded to it yet', async () => {
        const error = await errorFrom(
          service.create(userId, {
            title: 'New',
            backgrounds: [{ background: 'Cabin', image: `${images}/${own}` }],
          }),
        );

        expect(error.getStatus()).toBe(400);
        expect(error.errors?.map((e) => e.field)).toEqual([
          'backgrounds.0.image',
        ]);
        expect(storyModel.create).not.toHaveBeenCalled();
      });
    });

    it('sets publishedAt and emails the author when a draft is published', async () => {
      await service.update(id, user, { status: StoryStatus.Published });

      expect(sentChanges()).toEqual({
        status: StoryStatus.Published,
        publishedAt: expect.any(Date),
      });
      expect(mailService.sendTemplate).toHaveBeenCalledExactlyOnceWith(
        user.email,
        'story-published',
        { username: user.username, title: 'New' },
      );
    });

    it('clears publishedAt when a story goes back to draft', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ _id: id, status: StoryStatus.Published }),
      );

      await service.update(id, user, { status: StoryStatus.Draft });

      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: id },
        { status: StoryStatus.Draft, publishedAt: null },
      );
      expect(mailService.sendTemplate).not.toHaveBeenCalled();
    });

    it('changes nothing when re-sending published with no unpublished changes', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ status: StoryStatus.Published }),
      );

      await service.update(id, user, { status: StoryStatus.Published });

      expect(storyModel.findByIdAndUpdate).not.toHaveBeenCalled();
      expect(storyModel.updateOne).not.toHaveBeenCalled();
      expect(drafts.apply).not.toHaveBeenCalled();
      expect(mailService.sendTemplate).not.toHaveBeenCalled();
    });

    it('throws a 404 when the story does not exist', async () => {
      storyModel.findById.mockReturnValue(execResolving(null));

      const error = await errorFrom(service.update(id, user, { title: 'X' }));

      expect(error.getStatus()).toBe(404);
      expect(storyModel.findByIdAndUpdate).not.toHaveBeenCalled();
    });

    it('throws a 404 when the story is deleted while updating', async () => {
      storyModel.findByIdAndUpdate.mockReturnValue(execResolving(null));

      const error = await errorFrom(service.update(id, user, { title: 'X' }));

      expect(error.getStatus()).toBe(404);
    });
  });

  describe('remove', () => {
    const id = new Types.ObjectId();

    const assets = [`${id.toString()}/a.png`, `${id.toString()}/b.webp`];

    beforeEach(() => {
      storyModel.findById.mockReturnValue(storyFound({ _id: id }));
      storyModel.findByIdAndDelete.mockReturnValue(
        execResolving({ _id: id, assets }),
      );
      chapterModel.deleteMany.mockReturnValue(execResolving({}));
      commentModel.deleteMany.mockReturnValue(execResolving({}));
    });

    it('deletes the story, then its chapters, comments and draft file', async () => {
      await expect(service.remove(id, userId)).resolves.toBeUndefined();
      expect(storyModel.findByIdAndDelete).toHaveBeenCalledWith(id);
      expect(chapterModel.deleteMany).toHaveBeenCalledWith({ storyId: id });
      expect(commentModel.deleteMany).toHaveBeenCalledWith({ storyId: id });
      expect(storage.delete).toHaveBeenCalledWith(
        `drafts/${id.toString()}.txt`,
      );
    });

    it("deletes each of the story's images from the assets bucket", async () => {
      await service.remove(id, userId);

      expect(storage.delete).toHaveBeenCalledWith(assets[0], 'assets');
      expect(storage.delete).toHaveBeenCalledWith(assets[1], 'assets');
    });

    it.each([
      ['a 404 when the story does not exist', null, 404],
      [
        'a 403 when someone else wrote the story',
        { authorId: someoneElse },
        403,
      ],
    ])('throws %s and deletes nothing', async (_label, found, status) => {
      storyModel.findById.mockReturnValue(execResolving(found));

      const error = await errorFrom(service.remove(id, userId));

      expect(error.getStatus()).toBe(status);
      expect(storyModel.findByIdAndDelete).not.toHaveBeenCalled();
      expect(chapterModel.deleteMany).not.toHaveBeenCalled();
      expect(commentModel.deleteMany).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    });
  });

  describe('ensurePublished', () => {
    const id = new Types.ObjectId();

    it('accepts a published story', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ status: StoryStatus.Published }),
      );

      await expect(service.ensurePublished(id)).resolves.toBeUndefined();
    });

    it.each([
      ['a 403 for a draft', { status: StoryStatus.Draft }, 403],
      ['a 404 when the story does not exist', null, 404],
    ])('throws %s', async (_label, found, status) => {
      storyModel.findById.mockReturnValue(execResolving(found));

      const error = await errorFrom(service.ensurePublished(id));

      expect(error.getStatus()).toBe(status);
    });
  });

  describe('changeCommentCount', () => {
    it.each([
      ['true when the story was updated', 1, 1, true],
      ['true when taking one off', -1, 1, true],
      ['false when the story is gone', 1, 0, false],
    ] as const)('returns %s', async (_label, by, matchedCount, expected) => {
      const id = new Types.ObjectId();
      storyModel.updateOne.mockReturnValue(execResolving({ matchedCount }));

      await expect(service.changeCommentCount(id, by)).resolves.toBe(expected);
      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: id },
        { $inc: { commentCount: by } },
        { timestamps: false },
      );
    });
  });

  describe('uploadFile', () => {
    const id = new Types.ObjectId();
    const textFile = {
      mimetype: 'text/plain',
      buffer: Buffer.from('Once upon a time...'),
    } as Express.Multer.File;
    const url = `https://example.blob.core.windows.net/stories/drafts/${id.toString()}.txt`;

    beforeEach(() => {
      storyModel.findById.mockReturnValue(storyFound({ _id: id }));
      storage.upload.mockResolvedValue(url);
      storyModel.findByIdAndUpdate.mockReturnValue(
        execResolving({ _id: id, draftUrl: url }),
      );
    });

    it('uploads the file and saves its URL as draftUrl', async () => {
      const story = await service.uploadFile(id, userId, textFile);

      expect(storage.upload).toHaveBeenCalledWith(
        `drafts/${id.toString()}.txt`,
        textFile.buffer,
        'text/plain; charset=utf-8',
      );
      expect(storyModel.findByIdAndUpdate).toHaveBeenCalledWith(
        id,
        { draftUrl: url },
        { returnDocument: 'after' },
      );
      expect(story.draftUrl).toBe(url);
    });

    it.each([
      ['no file is sent', undefined],
      [
        'the file is not plain text',
        { ...textFile, mimetype: 'image/png' } as Express.Multer.File,
      ],
    ])('throws a 400 naming the file field when %s', async (_, file) => {
      const error = await service
        .uploadFile(id, userId, file)
        .catch((e: unknown) => e);

      expect((error as AppException).getStatus()).toBe(400);
      expect((error as AppException).errors?.[0].field).toBe('file');
      expect(storage.upload).not.toHaveBeenCalled();
    });

    it.each([
      ['a 404 when the story does not exist', null, 404],
      [
        'a 403 when someone else wrote the story',
        { authorId: someoneElse },
        403,
      ],
    ])('throws %s and uploads nothing', async (_label, found, status) => {
      storyModel.findById.mockReturnValue(execResolving(found));

      const error = await errorFrom(service.uploadFile(id, userId, textFile));

      expect(error.getStatus()).toBe(status);
      expect(storage.upload).not.toHaveBeenCalled();
    });
  });

  describe('uploadAsset', () => {
    const id = new Types.ObjectId();
    // a png's first bytes, the service only looks at these
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
    ]);
    const image = (buffer: Buffer, mimetype = 'image/png') =>
      ({ buffer, mimetype }) as Express.Multer.File;
    const url = 'https://example.blob.core.windows.net/images/x.png';
    // <storyId>/<uuid>.png
    const assetName = new RegExp(`^${id.toString()}/[0-9a-f-]{36}\\.png$`);

    beforeEach(() => {
      storyModel.findById.mockReturnValue(storyFound({ _id: id }));
      storage.upload.mockResolvedValue(url);
      storyModel.updateOne.mockReturnValue(execResolving({ matchedCount: 1 }));
    });

    it('uploads the image to the assets bucket, records it and returns its url', async () => {
      await expect(
        service.uploadAsset(id, userId, image(pngBytes)),
      ).resolves.toEqual({ url });

      expect(storage.upload).toHaveBeenCalledWith(
        expect.stringMatching(assetName),
        pngBytes,
        'image/png',
        'assets',
      );
      const name = storage.upload.mock.calls[0][0] as string;
      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: id },
        { $push: { assets: name } },
      );
      // not published, so there's no draft to throw it away with
      expect(drafts.addAsset).not.toHaveBeenCalled();
    });

    it("also records the image on a published story's draft", async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ _id: id, status: StoryStatus.Published }),
      );

      await service.uploadAsset(id, userId, image(pngBytes));

      const name = storage.upload.mock.calls[0][0] as string;
      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: id },
        { $push: { assets: name } },
      );
      expect(drafts.addAsset).toHaveBeenCalledWith(id, name);
    });

    it('takes the type from the bytes, not the type the client sent', async () => {
      await service.uploadAsset(id, userId, image(pngBytes, 'image/jpeg'));

      expect(storage.upload).toHaveBeenCalledWith(
        expect.stringMatching(/\.png$/),
        pngBytes,
        'image/png',
        'assets',
      );
    });

    it('gives every upload a new name', async () => {
      await service.uploadAsset(id, userId, image(pngBytes));
      await service.uploadAsset(id, userId, image(pngBytes));

      const [first, second] = storage.upload.mock.calls.map((c) => c[0]);
      expect(first).not.toBe(second);
    });

    it.each([
      ['no file is sent', undefined],
      ['the file is plain text', image(Buffer.from('Once upon'), 'text/plain')],
      [
        'an html file is labelled image/png',
        image(Buffer.from('<html><script></script></html>')),
      ],
    ])('throws a 400 naming the file field when %s', async (_, file) => {
      const error = await errorFrom(service.uploadAsset(id, userId, file));

      expect(error.getStatus()).toBe(400);
      expect(error.errors?.[0].field).toBe('file');
      expect(storage.upload).not.toHaveBeenCalled();
    });

    it.each([
      ['a 404 when the story does not exist', null, 404],
      [
        'a 403 when someone else wrote the story',
        { authorId: someoneElse },
        403,
      ],
    ])('throws %s and uploads nothing', async (_label, found, status) => {
      storyModel.findById.mockReturnValue(execResolving(found));

      const error = await errorFrom(
        service.uploadAsset(id, userId, image(pngBytes)),
      );

      expect(error.getStatus()).toBe(status);
      expect(storage.upload).not.toHaveBeenCalled();
    });

    it('deletes the image again and throws a 404 if the story is deleted during the upload', async () => {
      storyModel.updateOne.mockReturnValue(execResolving({ matchedCount: 0 }));

      const error = await errorFrom(
        service.uploadAsset(id, userId, image(pngBytes)),
      );

      expect(error.getStatus()).toBe(404);
      const name = storage.upload.mock.calls[0][0] as string;
      expect(storage.delete).toHaveBeenCalledWith(name, 'assets');
    });
  });

  describe('deleteAsset', () => {
    const id = new Types.ObjectId();
    const name = `${id.toString()}/cover.png`;
    const url = `https://example.blob.core.windows.net/images/${name}`;

    beforeEach(() => {
      storyModel.findById.mockReturnValue(
        storyFound({ _id: id, assets: [name] }),
      );
      storage.nameFromUrl.mockReturnValue(name);
      storyModel.updateOne.mockReturnValue(execResolving({}));
    });

    it('takes the image off the story, then deletes the file', async () => {
      await expect(
        service.deleteAsset(id, userId, url),
      ).resolves.toBeUndefined();

      expect(storage.nameFromUrl).toHaveBeenCalledWith(url, 'assets');
      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: id },
        { $pull: { assets: name } },
      );
      expect(storage.delete).toHaveBeenCalledWith(name, 'assets');
      expect(drafts.removeAsset).not.toHaveBeenCalled();
    });

    it('leaves deleting to the draft on a published story', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ _id: id, assets: [name], status: StoryStatus.Published }),
      );

      await service.deleteAsset(id, userId, url);

      expect(drafts.removeAsset).toHaveBeenCalledWith(id, name);
      expect(storyModel.updateOne).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['the url is not in the assets container', null],
      ['the image belongs to another story', 'other-story/cover.png'],
    ])(
      'throws a 404 and deletes nothing when %s',
      async (_label, foundName) => {
        storage.nameFromUrl.mockReturnValue(foundName);

        const error = await errorFrom(service.deleteAsset(id, userId, url));

        expect(error.getStatus()).toBe(404);
        expect(error.message).toBe('Asset not found');
        expect(storyModel.updateOne).not.toHaveBeenCalled();
        expect(storage.delete).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['a 404 when the story does not exist', null, 404],
      [
        'a 403 when someone else wrote the story',
        { authorId: someoneElse, assets: [name] },
        403,
      ],
    ])('throws %s and deletes nothing', async (_label, found, status) => {
      storyModel.findById.mockReturnValue(execResolving(found));

      const error = await errorFrom(service.deleteAsset(id, userId, url));

      expect(error.getStatus()).toBe(status);
      expect(storyModel.updateOne).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    });
  });

  describe('getFile', () => {
    const id = new Types.ObjectId();

    it('returns the draft file contents', async () => {
      const content = Buffer.from('Once upon a time...');
      storyModel.findById.mockReturnValue(
        storyFound({ _id: id, draftUrl: 'https://example/draft.txt' }),
      );
      storage.download.mockResolvedValue(content);

      await expect(service.getFile(id, userId)).resolves.toBe(content);
      expect(storage.download).toHaveBeenCalledWith(
        `drafts/${id.toString()}.txt`,
      );
    });

    it('throws a 403 when someone else wrote the story and downloads nothing', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({
          authorId: someoneElse,
          draftUrl: 'https://example/draft.txt',
        }),
      );

      const error = await errorFrom(service.getFile(id, userId));

      expect(error.getStatus()).toBe(403);
      expect(storage.download).not.toHaveBeenCalled();
    });

    it('throws a 404 when the story has no file yet', async () => {
      storyModel.findById.mockReturnValue(
        storyFound({ _id: id, draftUrl: null }),
      );

      const error = await service.getFile(id, userId).catch((e: unknown) => e);

      expect((error as AppException).getStatus()).toBe(404);
      expect(storage.download).not.toHaveBeenCalled();
    });
  });

  describe('chapterOrder helpers', () => {
    const storyId = new Types.ObjectId();
    const chapterId = new Types.ObjectId();

    it('appends a chapter and returns its position', async () => {
      storyModel.findByIdAndUpdate.mockReturnValue(
        execResolving({
          chapterOrder: [
            { chapterId: new Types.ObjectId(), title: 'One' },
            { chapterId, title: 'Two' },
          ],
        }),
      );

      await expect(service.addChapter(storyId, chapterId, 'Two')).resolves.toBe(
        1,
      );
      expect(storyModel.findByIdAndUpdate).toHaveBeenCalledWith(
        storyId,
        { $push: { chapterOrder: { chapterId, title: 'Two' } } },
        { returnDocument: 'after', projection: { chapterOrder: 1 } },
      );
    });

    it('throws a 404 when adding to a missing story', async () => {
      storyModel.findByIdAndUpdate.mockReturnValue(execResolving(null));

      const error = await service
        .addChapter(storyId, chapterId, 'Two')
        .catch((e: unknown) => e);

      expect((error as AppException).getStatus()).toBe(404);
    });

    it('renames the matching chapterOrder entry', async () => {
      await service.renameChapter(storyId, chapterId, 'Renamed');

      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: storyId, 'chapterOrder.chapterId': chapterId },
        { $set: { 'chapterOrder.$.title': 'Renamed' } },
      );
    });

    it('removes a chapter from chapterOrder', async () => {
      await service.removeChapter(storyId, chapterId);

      expect(storyModel.updateOne).toHaveBeenCalledWith(
        { _id: storyId },
        { $pull: { chapterOrder: { chapterId } } },
      );
    });

    it('ensureExists throws a 404 for a missing story', async () => {
      storyModel.exists.mockResolvedValue(null);

      const error = await service
        .ensureExists(storyId)
        .catch((e: unknown) => e);

      expect((error as AppException).getStatus()).toBe(404);
    });
  });
});
