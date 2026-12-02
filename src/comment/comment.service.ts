import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PaginationQueryDto } from '../common/dto/pagination-query.dto.js';
import { AppException } from '../common/exceptions/app.exception.js';
import type { PaginatedResult } from '../common/interfaces/api-response.interface.js';
import { StoryService } from '../story/story.service.js';
import type { CreateCommentDto } from './dto/create-comment.dto.js';
import type { UpdateCommentDto } from './dto/update-comment.dto.js';
import { Comment, type CommentDocument } from './entities/comment.entity.js';

// only the display name, same as the author sent with each story
const AUTHOR_FIELDS = { path: 'author', select: 'displayName -_id' };

// Comments only work on published stories, so every method checks that first.
// That includes the story's own author, who can't comment on their drafts.
@Injectable()
export class CommentService {
  constructor(
    @InjectModel(Comment.name) private readonly commentModel: Model<Comment>,
    private readonly storyService: StoryService,
  ) {}

  // posts a comment as this user and returns it
  async create(
    storyId: Types.ObjectId,
    userId: Types.ObjectId,
    { text }: CreateCommentDto,
  ): Promise<CommentDocument> {
    await this.storyService.ensurePublished(storyId);

    const comment = await this.commentModel.create({
      storyId,
      authorId: userId,
      text,
    });
    // the story got deleted while we were saving, remove the comment again so
    // it isn't left behind with no story
    if (!(await this.storyService.changeCommentCount(storyId, 1))) {
      await this.commentModel.deleteOne({ _id: comment._id }).exec();
      throw AppException.notfound('Story not found');
    }
    return await comment.populate(AUTHOR_FIELDS);
  }

  // returns one page of the story's comments, newest first, plus the pagination info
  async findAll(
    storyId: Types.ObjectId,
    { page, limit }: PaginationQueryDto,
  ): Promise<PaginatedResult<CommentDocument>> {
    await this.storyService.ensurePublished(storyId);

    const [items, total] = await Promise.all([
      this.commentModel
        .find({ storyId })
        // sorting by _id too so comments with the same createdAt don't jump between pages
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate(AUTHOR_FIELDS)
        .exec(),
      this.commentModel.countDocuments({ storyId }).exec(),
    ]);

    return {
      items,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  // changes the comment's text, sets editedAt and returns the updated comment
  // only the user who posted it can do this, not even the story's author
  async update(
    storyId: Types.ObjectId,
    commentId: Types.ObjectId,
    userId: Types.ObjectId,
    { text }: UpdateCommentDto,
  ): Promise<CommentDocument> {
    await this.storyService.ensurePublished(storyId);

    await this.ensureOwnComment(storyId, commentId, userId);

    const updated = await this.commentModel
      .findOneAndUpdate(
        { _id: commentId, storyId },
        { text, editedAt: new Date() },
        { returnDocument: 'after', runValidators: true },
      )
      .populate(AUTHOR_FIELDS)
      .exec();
    // could happen if the comment got deleted after we found it above
    if (!updated) {
      throw AppException.notfound('Comment not found');
    }
    return updated;
  }

  // deletes the comment and takes it off the story's commentCount, returns nothing
  // only the user who posted it can do this, same as editing
  async remove(
    storyId: Types.ObjectId,
    commentId: Types.ObjectId,
    userId: Types.ObjectId,
  ): Promise<void> {
    await this.storyService.ensurePublished(storyId);
    await this.ensureOwnComment(storyId, commentId, userId);

    const { deletedCount } = await this.commentModel
      .deleteOne({ _id: commentId, storyId })
      .exec();
    // another request deleted it first, stop here so it isn't taken off the
    // count twice
    if (deletedCount === 0) {
      throw AppException.notfound('Comment not found');
    }
    await this.storyService.changeCommentCount(storyId, -1);
  }

  // throws a 404 if the comment isn't on this story, or a 403 if someone else
  // posted it, returns nothing
  // filtering by storyId too means you can't change a comment through some
  // other story's url
  private async ensureOwnComment(
    storyId: Types.ObjectId,
    commentId: Types.ObjectId,
    userId: Types.ObjectId,
  ): Promise<void> {
    const comment = await this.commentModel
      .findOne({ _id: commentId, storyId })
      .exec();
    if (!comment) {
      throw AppException.notfound('Comment not found');
    }
    if (!comment.authorId.equals(userId)) {
      throw AppException.forbidden(
        'Only the user who posted this comment can change it',
      );
    }
  }
}
