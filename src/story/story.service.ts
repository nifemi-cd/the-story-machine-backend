import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type QueryFilter } from 'mongoose';
import { AppException } from '../common/exceptions/app.exception.js';
import type { PaginatedResult } from '../common/interfaces/api-response.interface.js';
import { MailService } from '../mail/mail.service.js';
import { User, type UserDocument } from '../user/entities/user.entity.js';
import { Chapter } from '../chapter/entities/chapter.entity.js';
import { Comment } from '../comment/entities/comment.entity.js';
import { StorageService } from '../storage/storage.service.js';
import { detectImageType } from '../common/files/image-type.js';
import { checkScript, type StoryCast } from '../chapter/check-script.js';
import type { ChapterDocument } from '../chapter/entities/chapter.entity.js';
import type { ScriptDto } from '../chapter/dto/script.dto.js';
import { DraftService } from './draft.service.js';
import type { DraftDocument } from './entities/draft.entity.js';
import type { BackgroundDto } from './dto/background.dto.js';
import type { CharacterDto } from './dto/character.dto.js';
import type { PictureDto } from './dto/picture.dto.js';
import { CreateStoryDto } from './dto/create-story.dto.js';
import { ListStoriesQueryDto } from './dto/list-stories-query.dto.js';
import { UpdateStoryDto } from './dto/update-story.dto.js';
import {
  Story,
  type Background,
  type Character,
  type StoryDocument,
} from './entities/story.entity.js';
import { StoryStatus } from './enums/story-status.enum.js';

// which author fields the GET routes send with each story
// only the display name, so nothing private about the user ends up in a story.
// -_id because authorId already has it, mongoose still matches the users to
// their stories without it
const AUTHOR_FIELDS = { path: 'author', select: 'displayName -_id' };

// returns the error for a draft the viewer can't see: a 401 if they aren't
// logged in, since logging in might fix it, otherwise a 403
function draftDenied(viewerId?: Types.ObjectId): AppException {
  return viewerId
    ? AppException.forbidden('Only the author can see their drafts')
    : AppException.unauthorized('Login required');
}

// throws if the story is a draft and the viewer isn't its author
// used for the story itself and for its chapters, so both follow the same rule
function assertCanRead(
  story: Pick<Story, 'status' | 'authorId'>,
  viewerId?: Types.ObjectId,
): void {
  if (
    story.status !== StoryStatus.Published &&
    !viewerId?.equals(story.authorId)
  ) {
    throw draftDenied(viewerId);
  }
}

@Injectable()
export class StoryService {
  constructor(
    @InjectModel(Story.name) private readonly storyModel: Model<Story>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(Chapter.name) private readonly chapterModel: Model<Chapter>,
    @InjectModel(Comment.name) private readonly commentModel: Model<Comment>,
    private readonly storage: StorageService,
    private readonly mailService: MailService,
    private readonly drafts: DraftService,
  ) {}

  // creates a draft story written by this user and returns it
  // authorId comes from the login token, so JwtAuthGuard already checked
  // the user exists
  async create(
    authorId: Types.ObjectId,
    createStoryDto: CreateStoryDto,
  ): Promise<StoryDocument> {
    const { characters, backgrounds, ...fields } = createStoryDto;
    // nothing can be uploaded to a story before it exists, so any image here
    // isn't one of its own
    this.assertOwnImages(characters, backgrounds, []);
    return await this.storyModel.create({
      ...fields,
      authorId,
      ...(characters && { characters: toCharacters(characters) }),
      ...(backgrounds && { backgrounds: toBackgrounds(backgrounds) }),
    });
  }

  // returns one page of stories, newest first, plus the pagination info
  // viewerId is the logged in user, undefined when nobody is logged in.
  // drafts are only listed for their own author
  async findAll(
    { page, limit, authorId, status }: ListStoriesQueryDto,
    viewerId?: Types.ObjectId,
  ): Promise<PaginatedResult<StoryDocument>> {
    const isOwnList = !!authorId && !!viewerId?.equals(authorId);
    if (status === StoryStatus.Draft && !isOwnList) {
      throw draftDenied(viewerId);
    }

    const filter: QueryFilter<Story> = {};
    if (authorId) filter.authorId = new Types.ObjectId(authorId);
    if (status) {
      filter.status = status;
    } else if (!isOwnList) {
      // no status means everything, which is only ok for your own stories
      filter.status = StoryStatus.Published;
    }

    const [items, total] = await Promise.all([
      this.storyModel
        .find(filter)
        // sorting by _id too so stories with the same createdAt don't jump between pages
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        // one extra query for the whole page, not one per story
        .populate(AUTHOR_FIELDS)
        .exec(),
      this.storyModel.countDocuments(filter).exec(),
    ]);

    // your own list shows your unpublished changes. one query for the page
    if (isOwnList) {
      const drafts = await this.drafts.findForStories(items.map((s) => s._id));
      for (const story of items) {
        withDraft(story, drafts.get(story._id.toString()) ?? null);
      }
    }

    return {
      items,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  // returns one story with its author's display name, or throws a 404
  // a draft is only returned to its author, viewerId works like in findAll.
  // the author gets their unpublished changes, everyone else the live story
  async findOne(
    id: Types.ObjectId,
    viewerId?: Types.ObjectId,
  ): Promise<StoryDocument> {
    const story = await this.storyModel
      .findById(id)
      .populate(AUTHOR_FIELDS)
      .exec();
    if (!story) {
      throw AppException.notfound('Story not found');
    }
    assertCanRead(story, viewerId);
    if (viewerId?.equals(story.authorId)) {
      withDraft(story, await this.drafts.find(id));
    }
    return story;
  }

  // returns the story and its author's username
  // the chapter routes show the author's username instead of their id
  // a draft is only returned to its author, viewerId works like in findAll.
  // for the author, the story includes their unpublished changes and draft
  // is where they're kept (null if there aren't any), so the chapter routes
  // can show the draft's chapters. draft is always null for everyone else
  async findWithAuthorName(
    id: Types.ObjectId,
    viewerId?: Types.ObjectId,
  ): Promise<{
    story: StoryDocument;
    author: string;
    draft: DraftDocument | null;
  }> {
    const story = await this.findStoryById(id);
    assertCanRead(story, viewerId);
    const isAuthor = !!viewerId?.equals(story.authorId);
    const [user, draft] = await Promise.all([
      this.userModel.findById(story.authorId).select('username').exec(),
      isAuthor ? this.drafts.find(id) : null,
    ]);
    if (isAuthor) withDraft(story, draft);
    // users can't be deleted yet so this should always find someone
    return { story, author: user?.username ?? '', draft };
  }

  // updates the fields that were sent and returns the updated story, as the
  // author sees it. only the story's author can do this
  // A story that isn't published is changed straight away, nobody else can
  // see it. A published one keeps its changes in a draft until it's
  // published again, see updatePublished. Publishing first checks every
  // chapter's script against the story's characters, and the first time it
  // emails the author
  async update(
    id: Types.ObjectId,
    user: UserDocument,
    updateStoryDto: UpdateStoryDto,
  ): Promise<StoryDocument> {
    const story = await this.findOwnStory(id, user._id);

    const { characters, backgrounds, status, ...fields } = updateStoryDto;
    this.assertOwnImages(characters, backgrounds, story.assets);
    const changes: Record<string, unknown> = withoutUndefined(fields);
    if (characters) changes.characters = toCharacters(characters);
    if (backgrounds) changes.backgrounds = toBackgrounds(backgrounds);

    if (story.status === StoryStatus.Published) {
      return await this.updatePublished(story, changes, status);
    }

    if (status === StoryStatus.Published) {
      const chapters = await this.chapterModel
        .find({ storyId: id })
        .sort({ order: 1 })
        .exec();
      assertScriptsMatch(
        {
          characters:
            (changes.characters as Character[] | undefined) ?? story.characters,
          backgrounds:
            (changes.backgrounds as Background[] | undefined) ??
            story.backgrounds,
        },
        chapters,
      );
      changes.status = status;
      changes.publishedAt = new Date();
    }

    const updated = await this.storyModel
      .findByIdAndUpdate(id, changes, {
        returnDocument: 'after',
        // schema rules like maxlength don't run on updates unless we ask
        runValidators: true,
      })
      .exec();
    // could happen if the story got deleted after we found it above
    if (!updated) {
      throw AppException.notfound('Story not found');
    }

    if (changes.status === StoryStatus.Published) {
      // not awaited so publishing doesn't wait for the email
      void this.mailService.sendTemplate(user.email, 'story-published', {
        username: user.username,
        title: updated.title,
      });
    }
    // a story that wasn't published has no draft
    return withDraft(updated, null);
  }

  // PATCH on a published story. changed fields go into its draft, so readers
  // don't see them yet. status published makes the draft live, status draft
  // makes it live too (nobody else can see it after that) and unpublishes.
  // returns the story as the author sees it
  private async updatePublished(
    story: StoryDocument,
    changes: Record<string, unknown>,
    status?: StoryStatus,
  ): Promise<StoryDocument> {
    let draft = Object.keys(changes).length
      ? await this.drafts.saveFields(story._id, changes)
      : await this.drafts.find(story._id);

    if (status === StoryStatus.Published && draft) {
      // check the scripts readers are about to get against the characters and
      // backgrounds they're about to get. withDraft on a copy so story stays
      // the live one
      const next = withDraft(this.storyModel.hydrate(story.toObject()), draft);
      assertScriptsMatch(next, this.drafts.chapterDocs(draft));
      await this.drafts.apply(draft);
      draft = null;
    } else if (status === StoryStatus.Draft) {
      const unpublish = { status: StoryStatus.Draft, publishedAt: null };
      if (draft) {
        await this.drafts.apply(draft, unpublish);
        draft = null;
      } else {
        await this.storyModel.updateOne({ _id: story._id }, unpublish).exec();
      }
    }

    return withDraft(await this.findStoryById(story._id), draft);
  }

  // throws a 400 listing every emotion or background whose image isn't one
  // this story uploaded (assets are its storage names), so a story can't make
  // readers load pictures from anywhere else
  private assertOwnImages(
    characters: CharacterDto[] = [],
    backgrounds: BackgroundDto[] = [],
    assets: string[],
  ): void {
    const isOwn = (url: string) => {
      const name = this.storage.nameFromUrl(url, 'assets');
      return !!name && assets.includes(name);
    };
    const pictures = [
      ...characters.flatMap(({ emotions = [] }, i) =>
        emotions.map((e, j) => ({
          field: `characters.${i}.emotions.${j}.image`,
          image: e.image,
        })),
      ),
      ...backgrounds.map((b, i) => ({
        field: `backgrounds.${i}.image`,
        image: b.image,
      })),
    ];
    const errors = pictures
      .filter(({ image }) => image != null && !isOwn(image))
      .map(({ field }) => ({
        field,
        message: `${field} must be an image uploaded to this story`,
        success: false,
      }));
    if (errors.length) {
      throw AppException.validation(errors, 'Image not found in this story');
    }
  }

  // throws away the unpublished changes to a published story, returns nothing
  // only the story's author can do this
  async discardDraft(
    id: Types.ObjectId,
    userId: Types.ObjectId,
  ): Promise<void> {
    await this.findOwnStory(id, userId);
    await this.drafts.discard(id);
  }

  // deletes the story along with its chapters, comments, file and images, returns nothing
  // only the story's author can do this
  // deletes the story first, so if cleaning up the rest fails
  // we're left with leftovers nobody can see instead of a broken story
  async remove(id: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
    await this.findOwnStory(id, userId);

    const story = await this.storyModel.findByIdAndDelete(id).exec();
    if (!story) {
      throw AppException.notfound('Story not found');
    }
    await this.chapterModel.deleteMany({ storyId: id }).exec();
    await this.commentModel.deleteMany({ storyId: id }).exec();
    await this.drafts.removeForStory(id);
    await this.storage.delete(draftFileName(id));
    // storage.delete logs failures instead of throwing, so one stuck image
    // can't stop the rest from being deleted
    await Promise.all(
      story.assets.map((name) => this.storage.delete(name, 'assets')),
    );
  }

  // saves an image for the story and returns its url, which anyone can open
  // only the story's author can do this
  async uploadAsset(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    file?: Express.Multer.File,
  ): Promise<{ url: string }> {
    // the type comes from the file's first bytes, not the type the client
    // sent, so a script or html file labelled image/png is turned away
    const type = file && detectImageType(file.buffer);
    if (!file || !type) {
      throw AppException.badRequest('A PNG, JPEG or WebP image is required', [
        {
          field: 'file',
          message: 'file must be a PNG, JPEG or WebP image',
          success: false,
        },
      ]);
    }
    // check before uploading so we don't store images for stories that don't
    // exist or that belong to someone else
    const story = await this.findOwnStory(id, userId);

    // a new name every time so a story can have many images. the extension
    // comes from the real type, never from the name the client sent
    const name = `${id.toString()}/${randomUUID()}.${type.extension}`;
    const url = await this.storage.upload(
      name,
      file.buffer,
      type.mimeType,
      'assets',
    );
    const { matchedCount } = await this.storyModel
      .updateOne({ _id: id }, { $push: { assets: name } })
      .exec();
    // the story got deleted while the upload was running, remove the image
    // again so it isn't left in storage with nothing pointing to it
    if (matchedCount === 0) {
      await this.storage.delete(name, 'assets');
      throw AppException.notfound('Story not found');
    }
    // on a published story it's part of the unpublished changes, so throwing
    // them away deletes it again
    if (story.status === StoryStatus.Published) {
      await this.drafts.addAsset(id, name);
    }
    return { url };
  }

  // deletes one of the story's images by its url, returns nothing
  // only the story's author can do this
  // takes it off the story first, so if deleting the file fails we're left
  // with a leftover file nobody can see instead of a story with a broken image
  // on a published story readers may still be using it, so the draft decides
  // when it's really deleted (see DraftService.removeAsset)
  async deleteAsset(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    url: string,
  ): Promise<void> {
    const story = await this.findOwnStory(id, userId);

    // only images recorded on this story can be deleted here, so a url for
    // another story's image, or any other file, is turned away
    const name = this.storage.nameFromUrl(url, 'assets');
    if (!name || !story.assets.includes(name)) {
      throw AppException.notfound('Asset not found');
    }
    if (story.status === StoryStatus.Published) {
      await this.drafts.removeAsset(id, name);
      return;
    }

    await this.storyModel
      .updateOne({ _id: id }, { $pull: { assets: name } })
      .exec();
    await this.storage.delete(name, 'assets');
  }

  // saves the txt file to storage and returns the story with draftUrl set
  // only the story's author can do this
  async uploadFile(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    file?: Express.Multer.File,
  ): Promise<StoryDocument> {
    if (!file || file.mimetype !== 'text/plain') {
      throw AppException.badRequest('A .txt file is required', [
        {
          field: 'file',
          message: 'file must be a plain text (.txt) file',
          success: false,
        },
      ]);
    }
    // check before uploading so we don't store files for stories that don't
    // exist or that belong to someone else
    await this.findOwnStory(id, userId);

    const url = await this.storage.upload(
      draftFileName(id),
      file.buffer,
      'text/plain; charset=utf-8',
    );
    const story = await this.storyModel
      .findByIdAndUpdate(id, { draftUrl: url }, { returnDocument: 'after' })
      .exec();
    // could happen if the story got deleted while the upload was running
    if (!story) {
      throw AppException.notfound('Story not found');
    }
    return story;
  }

  // returns the contents of the story's file
  // only the story's author can do this, even once the story is published
  async getFile(id: Types.ObjectId, userId: Types.ObjectId): Promise<Buffer> {
    const story = await this.findOwnStory(
      id,
      userId,
      "Only the author can download this story's file",
    );
    if (!story.draftUrl) {
      throw AppException.notfound('This story has no file yet');
    }
    return await this.storage.download(draftFileName(id));
  }

  // returns the story if this user is its author
  // throws a 404 if it doesn't exist, or a 403 if someone else wrote it.
  // the chapter routes use this too, since only the author can change chapters
  async findOwnStory(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    forbiddenMessage = 'Only the author can change this story',
  ): Promise<StoryDocument> {
    const story = await this.findStoryById(id);
    if (!story.authorId.equals(userId)) {
      throw AppException.forbidden(forbiddenMessage);
    }
    return story;
  }

  // returns the story with the author's unpublished changes on it, plus the
  // draft they're kept in (null if there isn't one). only a published story
  // can have a draft. throws like findOwnStory. the chapter routes use this
  async findOwnWithDraft(
    id: Types.ObjectId,
    userId: Types.ObjectId,
  ): Promise<{ story: StoryDocument; draft: DraftDocument | null }> {
    const story = await this.findOwnStory(id, userId);
    const draft =
      story.status === StoryStatus.Published
        ? await this.drafts.find(id)
        : null;
    return { story: withDraft(story, draft), draft };
  }

  // throws a 404 if the story doesn't exist, returns nothing
  async ensureExists(id: Types.ObjectId): Promise<void> {
    if (!(await this.storyModel.exists({ _id: id }))) {
      throw AppException.notfound('Story not found');
    }
  }

  // throws a 404 if the story doesn't exist, or a 403 if it's still a draft,
  // returns nothing. the comment routes use this
  async ensurePublished(id: Types.ObjectId): Promise<void> {
    const story = await this.findStoryById(id);
    if (story.status !== StoryStatus.Published) {
      throw AppException.forbidden(
        'Comments are only available on published stories',
      );
    }
  }

  // adds this to the story's commentCount (1 for a new comment, -1 for a
  // deleted one), returns false if the story is gone
  // $inc so two comments posted at the same time are both counted
  async changeCommentCount(id: Types.ObjectId, by: 1 | -1): Promise<boolean> {
    const { matchedCount } = await this.storyModel
      .updateOne(
        { _id: id },
        { $inc: { commentCount: by } },
        // a comment isn't a change to the story, so leave updatedAt alone
        { timestamps: false },
      )
      .exec();
    return matchedCount > 0;
  }

  // returns the new chapter's position. $push does it in one step so two
  // chapters added at the same time can't end up with the same position
  async addChapter(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
    title: string,
  ): Promise<number> {
    const story = await this.storyModel
      .findByIdAndUpdate(
        storyId,
        { $push: { chapterOrder: { chapterId, title } } },
        { returnDocument: 'after', projection: { chapterOrder: 1 } },
      )
      .exec();
    if (!story) {
      throw AppException.notfound('Story not found');
    }
    return story.chapterOrder.findIndex((ref) =>
      ref.chapterId.equals(chapterId),
    );
  }

  // updates the chapter's title in chapterOrder
  async renameChapter(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
    title: string,
  ): Promise<void> {
    await this.storyModel
      .updateOne(
        { _id: storyId, 'chapterOrder.chapterId': chapterId },
        // the $ means "whichever chapterOrder entry matched the filter"
        { $set: { 'chapterOrder.$.title': title } },
      )
      .exec();
  }

  // removes the chapter from chapterOrder
  async removeChapter(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
  ): Promise<void> {
    await this.storyModel
      .updateOne({ _id: storyId }, { $pull: { chapterOrder: { chapterId } } })
      .exec();
  }

  // returns the story or throws a 404
  private async findStoryById(id: Types.ObjectId): Promise<StoryDocument> {
    const story = await this.storyModel.findById(id).exec();
    if (!story) {
      throw AppException.notfound('Story not found');
    }
    return story;
  }
}

// puts the draft's changes on the story for the author to see, without saving
// them, and marks whether there were any. returns the same story
function withDraft(
  story: StoryDocument,
  draft: DraftDocument | null,
): StoryDocument {
  if (draft) {
    story.set(draft.fields);
    story.set(
      'chapterOrder',
      draft.chapters.map(({ chapterId, title }) => ({ chapterId, title })),
    );
  }
  story.$locals.hasPendingChanges = !!draft;
  return story;
}

// throws a 400 listing every problem if a chapter's script doesn't fit these
// characters and backgrounds, e.g. it has dialogue for a character that was
// removed
function assertScriptsMatch(
  cast: StoryCast,
  chapters: ChapterDocument[],
): void {
  const errors = chapters.flatMap((chapter, index) => {
    const { script } = chapter.toJSON() as { script: ScriptDto | null };
    return script
      ? checkScript(script, cast).map((e) => ({
          ...e,
          field: `chapters.${index}.story.${e.field}`,
        }))
      : [];
  });
  if (errors.length) {
    throw AppException.validation(
      errors,
      "A chapter's script doesn't match the story's characters or backgrounds",
    );
  }
}

// returns the picture fields in the shape we save, with the defaults (no
// picture, centred, 100% zoom) for anything that wasn't sent
function toPicture({ image, portrait_x, portrait_y, zoom }: PictureDto) {
  return {
    image: image ?? null,
    portrait_x: portrait_x ?? 0,
    portrait_y: portrait_y ?? 0,
    zoom: zoom ?? 100,
  };
}

// returns the characters in the shape we save
// every character gets a "default" emotion so dialogue lines without a
// portrait still have something to show
function toCharacters(characters: CharacterDto[]): Character[] {
  return characters.map(({ name, description, emotions = [] }) => {
    const all = emotions.some((e) => e.emotion === 'default')
      ? emotions
      : [{ emotion: 'default' }, ...emotions];
    return {
      name,
      description: description ?? null,
      emotions: all.map((e) => ({ emotion: e.emotion, ...toPicture(e) })),
    };
  });
}

// returns the backgrounds in the shape we save
function toBackgrounds(backgrounds: BackgroundDto[]): Background[] {
  return backgrounds.map((b) => ({
    background: b.background,
    ...toPicture(b),
  }));
}

// returns where the story's file is kept in storage
function draftFileName(id: Types.ObjectId): string {
  return `drafts/${id.toString()}.txt`;
}

// returns the object without the undefined fields
// so a PATCH doesn't overwrite fields the client didn't send
function withoutUndefined(object: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(object).filter(([, value]) => value !== undefined),
  );
}
