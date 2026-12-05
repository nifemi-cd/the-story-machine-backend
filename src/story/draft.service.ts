import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/exceptions/app.exception.js';
import {
  Chapter,
  type ChapterDocument,
} from '../chapter/entities/chapter.entity.js';
import type { Script } from '../chapter/entities/script.entity.js';
import { StorageService } from '../storage/storage.service.js';
import { Draft, type DraftDocument } from './entities/draft.entity.js';
import { Story } from './entities/story.entity.js';

// Keeps the unpublished changes to a published story (see Draft). The story
// and chapter services decide when to use a draft, this does the saving.
@Injectable()
export class DraftService {
  constructor(
    @InjectModel(Draft.name) private readonly draftModel: Model<Draft>,
    @InjectModel(Story.name) private readonly storyModel: Model<Story>,
    @InjectModel(Chapter.name) private readonly chapterModel: Model<Chapter>,
    @InjectConnection() private readonly connection: Connection,
    private readonly storage: StorageService,
  ) {}

  // returns the story's draft, or null if it has no unpublished changes
  async find(storyId: Types.ObjectId): Promise<DraftDocument | null> {
    return await this.draftModel.findOne({ storyId }).exec();
  }

  // returns the drafts of these stories keyed by story id, in one query
  // instead of one per story
  async findForStories(
    storyIds: Types.ObjectId[],
  ): Promise<Map<string, DraftDocument>> {
    const drafts = await this.draftModel
      .find({ storyId: { $in: storyIds } })
      .exec();
    return new Map(drafts.map((d) => [d.storyId.toString(), d]));
  }

  // saves these story fields into the draft and returns the draft
  // changes is what PATCH /story/:id accepted, e.g. { title, characters }
  async saveFields(
    storyId: Types.ObjectId,
    changes: Record<string, unknown>,
  ): Promise<DraftDocument> {
    await this.ensure(storyId);
    // fields.title etc, so fields that weren't sent keep their draft value
    const set = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [`fields.${key}`, value]),
    );
    return await this.update({ storyId }, { $set: set });
  }

  // adds a chapter to the end of the draft and returns the draft
  async addChapter(
    storyId: Types.ObjectId,
    chapter: { chapterId: Types.ObjectId; title: string; script: unknown },
  ): Promise<DraftDocument> {
    await this.ensure(storyId);
    return await this.update({ storyId }, { $push: { chapters: chapter } });
  }

  // renames a chapter in the draft and returns the draft, or throws a 404
  async renameChapter(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
    title: string,
  ): Promise<DraftDocument> {
    return await this.changeChapter(storyId, chapterId, {
      $set: { 'chapters.$.title': title },
    });
  }

  // saves a chapter's script in the draft and returns the draft, or throws a 404
  async saveChapterScript(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
    script: unknown,
  ): Promise<DraftDocument> {
    return await this.changeChapter(storyId, chapterId, {
      $set: { 'chapters.$.script': script },
    });
  }

  // takes a chapter out of the draft, or throws a 404. it's only deleted for
  // real when the story is published
  async removeChapter(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
  ): Promise<void> {
    await this.changeChapter(storyId, chapterId, {
      $pull: { chapters: { chapterId } },
    });
  }

  // remembers an image uploaded while editing, so throwing the draft away
  // deletes it again. name is as in story.assets, where it's already been added
  async addAsset(storyId: Types.ObjectId, name: string): Promise<void> {
    await this.ensure(storyId);
    await this.update({ storyId }, { $addToSet: { addedAssets: name } });
  }

  // the author deleted one of the story's images while editing. name is one
  // of story.assets
  // an image uploaded during this draft is deleted straight away since readers
  // never saw it. a live image is only marked, and deleted once the story is
  // published. marking it twice is a 404, like deleting it twice
  async removeAsset(storyId: Types.ObjectId, name: string): Promise<void> {
    const added = await this.draftModel
      .findOneAndUpdate(
        { storyId, addedAssets: name },
        { $pull: { addedAssets: name } },
      )
      .exec();
    if (added) {
      await this.storyModel
        .updateOne({ _id: storyId }, { $pull: { assets: name } })
        .exec();
      await this.storage.delete(name, 'assets');
      return;
    }

    await this.ensure(storyId);
    const { modifiedCount } = await this.draftModel
      .updateOne(
        { storyId, removedAssets: { $ne: name } },
        { $push: { removedAssets: name } },
      )
      .exec();
    if (modifiedCount === 0) {
      throw AppException.notfound('Asset not found');
    }
  }

  // makes the draft live and deletes it, all in one transaction so readers
  // see either the old story or the new one, never half of each.
  // extra is more story fields to set at the same time, e.g. a new status
  // images the author deleted are deleted after the transaction, since a
  // deleted file can't be put back if the transaction fails
  async apply(
    draft: DraftDocument,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const { storyId, removedAssets } = draft;
    // toJSON so each script's flags are a plain object again
    const chapters = draft.toJSON().chapters;
    const ids = chapters.map((c) => c.chapterId);
    const safeDraftFields = this.toSafeSetFields(
      draft.fields as Record<string, unknown>,
    );
    const safeExtra = this.toSafeSetFields(extra);

    await this.connection.transaction(async (session) => {
      await this.storyModel
        .updateOne(
          { _id: storyId },
          {
            $set: {
              ...safeDraftFields,
              ...safeExtra,
              chapterOrder: chapters.map(({ chapterId, title }) => ({
                chapterId,
                title,
              })),
            },
            $pull: { assets: { $in: removedAssets } },
          },
          // the story schema checks the fields, e.g. a title that's too long
          { session, runValidators: true },
        )
        .exec();
      // chapters taken out of the draft
      await this.chapterModel
        .deleteMany({ storyId, _id: { $nin: ids } }, { session })
        .exec();
      // every chapter in the draft, new ones are created with their draft id
      if (chapters.length) {
        await this.chapterModel.bulkWrite(
          chapters.map(({ chapterId, title, script }, order) => ({
            updateOne: {
              filter: { _id: chapterId, storyId },
              update: { $set: { title, order, script } },
              upsert: true,
            },
          })),
          { session },
        );
      }
      await this.draftModel.deleteOne({ _id: draft._id }, { session }).exec();
    });
    await this.deleteAssetFiles(removedAssets);
  }

  private toSafeSetFields(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (
        key.startsWith('$') ||
        key.includes('.') ||
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype'
      ) {
        continue;
      }
      safe[key] = value;
    }
    return safe;
  }

  // throws the unpublished changes away, or a 404 if there aren't any
  // images uploaded while editing are deleted too, live images the author
  // deleted are kept since the live story still uses them
  async discard(storyId: Types.ObjectId): Promise<void> {
    const draft = await this.draftModel.findOneAndDelete({ storyId }).exec();
    if (!draft) {
      throw AppException.notfound('This story has no unpublished changes');
    }
    const { addedAssets } = draft;
    if (addedAssets.length) {
      await this.storyModel
        .updateOne(
          { _id: storyId },
          { $pull: { assets: { $in: addedAssets } } },
        )
        .exec();
      await this.deleteAssetFiles(addedAssets);
    }
  }

  // storage.delete logs failures instead of throwing, so one stuck image
  // can't stop the rest from being deleted
  private async deleteAssetFiles(names: string[]): Promise<void> {
    await Promise.all(names.map((name) => this.storage.delete(name, 'assets')));
  }

  // deletes the draft if there is one, for when the story is deleted
  async removeForStory(storyId: Types.ObjectId): Promise<void> {
    await this.draftModel.deleteOne({ storyId }).exec();
  }

  // returns the draft's chapters as (unsaved) chapter documents, so they can
  // be sent back the same way as live chapters
  chapterDocs(draft: DraftDocument): ChapterDocument[] {
    return draft.toJSON().chapters.map(
      ({ chapterId, title, script }, order) =>
        new this.chapterModel({
          _id: chapterId,
          storyId: draft.storyId,
          order,
          title,
          script,
        }),
    );
  }

  // makes a draft from the live chapters if the story doesn't have one yet
  // returns true if it made one
  private async ensure(storyId: Types.ObjectId): Promise<boolean> {
    if (await this.draftModel.exists({ storyId })) {
      return false;
    }
    const live = await this.chapterModel
      .find({ storyId })
      .sort({ order: 1 })
      .exec();
    const chapters = live.map((c) => ({
      chapterId: c._id,
      title: c.title,
      script: (c.toJSON() as { script: Script | null }).script,
    }));
    // $setOnInsert with upsert only creates it if it still doesn't exist, so
    // two requests at once can't make two drafts
    const { upsertedCount } = await this.draftModel
      .updateOne(
        { storyId },
        { $setOnInsert: { fields: {}, chapters } },
        { upsert: true },
      )
      .exec();
    return upsertedCount > 0;
  }

  // changes one chapter in the draft and returns the draft, or throws a 404
  // if the draft has no such chapter. a draft made just for this is deleted
  // again, so a bad chapter id doesn't leave changes behind that aren't real
  private async changeChapter(
    storyId: Types.ObjectId,
    chapterId: Types.ObjectId,
    change: object,
  ): Promise<DraftDocument> {
    const created = await this.ensure(storyId);
    const draft = await this.draftModel
      .findOneAndUpdate({ storyId, 'chapters.chapterId': chapterId }, change, {
        returnDocument: 'after',
        runValidators: true,
      })
      .exec();
    if (!draft) {
      if (created) await this.removeForStory(storyId);
      throw AppException.notfound('Chapter not found');
    }
    return draft;
  }

  // runs the update on the draft and returns it
  private async update(filter: object, change: object): Promise<DraftDocument> {
    const draft = await this.draftModel
      .findOneAndUpdate(filter, change, {
        returnDocument: 'after',
        runValidators: true,
      })
      .exec();
    // ensure() just made it, so this only happens if it was published or
    // thrown away at the same moment
    if (!draft) {
      throw AppException.notfound('Story not found');
    }
    return draft;
  }
}
