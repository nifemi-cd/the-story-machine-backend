import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  Schema as MongooseSchema,
  type HydratedDocument,
  type Types,
} from 'mongoose';
import { User } from '../../user/entities/user.entity.js';
import { StoryStatus } from '../enums/story-status.enum.js';

// basically the table of contents. we copy the title in here so we can show
// the list of chapters without loading every chapter
@Schema({ _id: false })
export class ChapterRef {
  // 'Chapter' as a string because importing the class would be a circular import
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Chapter', required: true })
  chapterId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  title: string;
}

export const ChapterRefSchema = SchemaFactory.createForClass(ChapterRef);

// the limits of the frontend's picture editor, see placement.ts there
export const MAX_OFFSET = 100;
export const MIN_ZOOM = 50;
export const MAX_ZOOM = 300;

// a picture and where it sits in its box, shared by emotions and backgrounds.
// not a schema of its own, Emotion and Background extend it so the fields
// stay flat like the story JSON contract has them
export class Picture {
  // the url POST /story/:id/asset returned, null until one is added. always
  // one of this story's images, the story service checks that
  @Prop({ type: String, default: null })
  image: string | null;

  // how far the picture is moved sideways and down, as a % of its box
  // (0 = centred)
  @Prop({ type: Number, default: 0, min: -MAX_OFFSET, max: MAX_OFFSET })
  portrait_x: number;

  @Prop({ type: Number, default: 0, min: -MAX_OFFSET, max: MAX_OFFSET })
  portrait_y: number;

  // how big the picture is, as a % (100 = fits its box)
  @Prop({ type: Number, default: 100, min: MIN_ZOOM, max: MAX_ZOOM })
  zoom: number;
}

// one of a character's portraits
@Schema({ _id: false })
export class Emotion extends Picture {
  @Prop({ required: true, trim: true })
  emotion: string;
}

export const EmotionSchema = SchemaFactory.createForClass(Emotion);

// a picture behind the story, switched to by background lines in a script
@Schema({ _id: false })
export class Background extends Picture {
  // the name the author types to pick it, e.g. "Cabin interior"
  @Prop({ required: true, trim: true })
  background: string;
}

export const BackgroundSchema = SchemaFactory.createForClass(Background);

// The contract has characters as an object keyed by name, but mongo keys
// can't have a "." in them (Dr. Smith would break), so we store a list and
// turn it into the object when sending it back.
@Schema({ _id: false })
export class Character {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ type: String, default: null })
  description: string | null;

  // always has "default" in it, see toCharacters in the story service
  @Prop({ type: [EmotionSchema], default: [] })
  emotions: Emotion[];
}

export const CharacterSchema = SchemaFactory.createForClass(Character);

// id: false because turning on virtuals for toJSON (below) would also add an
// "id" copy of _id to every story
@Schema({ timestamps: true, id: false })
export class Story {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: User.name, required: true })
  authorId: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  title: string;

  @Prop({ trim: true, maxlength: 2000, default: '' })
  description: string;

  @Prop({
    type: String,
    enum: StoryStatus,
    default: StoryStatus.Draft,
  })
  status: StoryStatus;

  // url of the uploaded .txt in azure, null until something is uploaded
  @Prop({ type: String, default: null })
  draftUrl: string | null;

  // names of the uploaded images in the assets container, e.g.
  // "<storyId>/<uuid>.png", so deleting the story can delete them too.
  // names instead of urls since deleting a file needs its name.
  // left out of responses, see toJSON below
  @Prop({ type: [String], default: [] })
  assets: string[];

  // set when published, goes back to null if it's moved back to draft
  @Prop({ type: Date, default: null })
  publishedAt: Date | null;

  // only the chapter routes change this, never the story PATCH
  @Prop({ type: [ChapterRefSchema], default: [] })
  chapterOrder: ChapterRef[];

  // on the story instead of each chapter so all chapters share the same cast
  @Prop({ type: [CharacterSchema], default: [] })
  characters: Character[];

  // shared by all chapters like characters, background lines pick one by name
  @Prop({ type: [BackgroundSchema], default: [] })
  backgrounds: Background[];

  // stored as numbers so story cards don't have to count everything
  // (likes and reads aren't built yet)
  @Prop({ default: 0, min: 0 })
  likeCount: number;

  @Prop({ default: 0, min: 0 })
  commentCount: number;

  @Prop({ default: 0, min: 0 })
  readCount: number;

  createdAt: Date;
  updatedAt: Date;

  // not saved, filled in by .populate('author'), see the virtual below
  author?: Pick<User, 'displayName'> & { _id: Types.ObjectId };
}

export type StoryDocument = HydratedDocument<Story>;
export const StorySchema = SchemaFactory.createForClass(Story);

// for the "my stories" page
StorySchema.index({ authorId: 1, createdAt: -1 });
// for the published feed
StorySchema.index({ status: 1, createdAt: -1 });

// the author's user, found through authorId. a virtual instead of populating
// authorId itself, so authorId stays a plain id in the response and the
// author only checks can keep comparing it to the logged in user's id
StorySchema.virtual('author', {
  ref: User.name,
  localField: 'authorId',
  foreignField: '_id',
  justOne: true,
});

// virtuals: true so a populated author is sent back with the story.
// assets is only for cleaning up, the frontend gets each asset's url when
// it's uploaded, so it's left out of responses.
// hasPendingChanges is only set (in $locals, so it's never saved) when the
// author is the one asking, so nobody else is told about unpublished changes.
// emotions saved before pictures could be placed have null positions, sent
// as 0 (centred) so the frontend always gets numbers
StorySchema.set('toJSON', {
  versionKey: false,
  virtuals: true,
  transform: (doc, ret) => {
    const { assets: _assets, ...rest } = ret;
    // ret is a fresh copy made for this response, so changing it is safe
    for (const { emotions } of rest.characters ?? []) {
      for (const emotion of emotions) {
        emotion.portrait_x ??= 0;
        emotion.portrait_y ??= 0;
      }
    }
    const pending = doc.$locals?.hasPendingChanges;
    return typeof pending === 'boolean'
      ? { ...rest, hasPendingChanges: pending }
      : rest;
  },
});
