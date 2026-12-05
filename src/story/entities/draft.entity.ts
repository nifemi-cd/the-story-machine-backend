import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  Schema as MongooseSchema,
  type HydratedDocument,
  type Types,
} from 'mongoose';
import { Script, ScriptSchema } from '../../chapter/entities/script.entity.js';

// one chapter as the author left it in the draft
@Schema({ _id: false })
export class DraftChapter {
  // the id the chapter has (or will get) once it's live, so the frontend's
  // chapter_id doesn't change when the story is published
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  chapterId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  title: string;

  @Prop({ type: ScriptSchema, default: null })
  script: Script | null;
}

export const DraftChapterSchema = SchemaFactory.createForClass(DraftChapter);

// Unpublished changes to a published story, so readers keep seeing the live
// version until the author publishes. Only exists while there are changes:
// created by the first change and deleted when the story is published or the
// changes are thrown away. Stories that aren't published don't get one, their
// changes are saved straight onto the story since nobody else can see them.
// minimize: false keeps fields as {} instead of dropping it when it's empty
@Schema({ timestamps: true, minimize: false })
export class Draft {
  // 'Story' as a string because importing the class would be a circular import
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Story',
    required: true,
    unique: true,
  })
  storyId: Types.ObjectId;

  // story fields changed through PATCH /story/:id, e.g. { title, characters }.
  // not a fixed list on purpose: whatever UpdateStoryDto accepts ends up here,
  // so a new field there needs no change here. it's checked by the DTO when
  // saved and by the story schema when published
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  fields: Record<string, unknown>;

  // every chapter in reading order, copied from the live story when the draft
  // is made, then changed by the chapter routes
  @Prop({ type: [DraftChapterSchema], default: [] })
  chapters: DraftChapter[];

  // images uploaded while editing (names as in story.assets). they're already
  // on story.assets, so deleting the story still deletes them. thrown away
  // with the draft, kept when it's published
  @Prop({ type: [String], default: [] })
  addedAssets: string[];

  // live images the author deleted while editing. the files stay until the
  // story is published so readers' images keep working, and stay for good if
  // the draft is thrown away
  @Prop({ type: [String], default: [] })
  removedAssets: string[];

  createdAt: Date;
  updatedAt: Date;
}

export type DraftDocument = HydratedDocument<Draft>;
export const DraftSchema = SchemaFactory.createForClass(Draft);

DraftSchema.set('toJSON', { versionKey: false });
