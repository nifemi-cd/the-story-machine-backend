import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { AppException } from '../common/exceptions/app.exception.js';
import { StoryService } from '../story/story.service.js';
import { CommentService } from './comment.service.js';
import { Comment } from './entities/comment.entity.js';

// mongoose queries are awaited through .exec() so the mocks need it too
const execResolving = (value: unknown) => ({
  exec: () => Promise.resolve(value),
});

// the happy paths run against a real mongo in comment.e2e-spec.ts, these are
// the cases that are hard to trigger there
describe('CommentService', () => {
  let service: CommentService;
  const storyId = new Types.ObjectId();
  const commentId = new Types.ObjectId();
  const userId = new Types.ObjectId();
  const commentModel = {
    create: vi.fn(),
    deleteOne: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
  };
  const storyService = {
    ensurePublished: vi.fn(),
    changeCommentCount: vi.fn(),
  };

  // returns the error a promise rejects with
  const errorFrom = (promise: Promise<unknown>) =>
    promise.catch((e: unknown) => e) as Promise<AppException>;

  beforeEach(async () => {
    vi.clearAllMocks();
    storyService.ensurePublished.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommentService,
        { provide: getModelToken(Comment.name), useValue: commentModel },
        { provide: StoryService, useValue: storyService },
      ],
    }).compile();

    service = module.get<CommentService>(CommentService);
  });

  it('touches no comments when the story is not published', async () => {
    const forbidden = AppException.forbidden('not published');
    storyService.ensurePublished.mockRejectedValue(forbidden);

    await expect(service.create(storyId, userId, { text: 'Hi' })).rejects.toBe(
      forbidden,
    );
    await expect(service.findAll(storyId, { page: 1, limit: 20 })).rejects.toBe(
      forbidden,
    );
    await expect(
      service.update(storyId, commentId, userId, { text: 'Hi' }),
    ).rejects.toBe(forbidden);

    await expect(service.remove(storyId, commentId, userId)).rejects.toBe(
      forbidden,
    );

    expect(commentModel.create).not.toHaveBeenCalled();
    expect(commentModel.deleteOne).not.toHaveBeenCalled();
    expect(commentModel.find).not.toHaveBeenCalled();
    expect(commentModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('removes the new comment when the story is deleted while posting', async () => {
    commentModel.create.mockResolvedValue({ _id: commentId });
    commentModel.deleteOne.mockReturnValue(execResolving({}));
    storyService.changeCommentCount.mockResolvedValue(false);

    const error = await errorFrom(
      service.create(storyId, userId, { text: 'Hi' }),
    );

    expect(error.getStatus()).toBe(404);
    expect(commentModel.deleteOne).toHaveBeenCalledWith({ _id: commentId });
  });

  it('does not lower the count twice when two deletes race', async () => {
    commentModel.findOne.mockReturnValue(execResolving({ authorId: userId }));
    commentModel.deleteOne.mockReturnValue(execResolving({ deletedCount: 0 }));

    const error = await errorFrom(service.remove(storyId, commentId, userId));

    expect(error.getStatus()).toBe(404);
    expect(storyService.changeCommentCount).not.toHaveBeenCalled();
  });

  it('throws a 404 when the comment is deleted while editing', async () => {
    commentModel.findOne.mockReturnValue(execResolving({ authorId: userId }));
    commentModel.findOneAndUpdate.mockReturnValue({
      populate: () => execResolving(null),
    });

    const error = await errorFrom(
      service.update(storyId, commentId, userId, { text: 'Hi' }),
    );

    expect(error.getStatus()).toBe(404);
  });
});
