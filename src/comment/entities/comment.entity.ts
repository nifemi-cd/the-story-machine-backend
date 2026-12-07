import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  Schema as MongooseSchema,
  type HydratedDocument,
  type Types,
} from 'mongoose';
import { Story } from '../../story/entities/story.entity.js';
import { User } from '../../user/entities/user.entity.js';

// id: false for the same reason as Story, so there's no "id" copy of _id
@Schema({ timestamps: true, id: false })
export class Comment {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: Story.name,
    required: true,
  })
  storyId: Types.ObjectId;

  // who posted the comment, not the story's author
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: User.name, required: true })
  authorId: Types.ObjectId;

  // the max length is only checked in the DTO. mongoose counts an emoji as 2
  // or more characters and the DTO counts it as 1, so a maxlength here would
  // turn some comments the DTO accepted into a 500
  @Prop({ required: true, trim: true })
  text: string;

  // null until the comment is edited, then the time of the last edit
  @Prop({ type: Date, default: null })
  editedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;

  // not saved, filled in by .populate('author'), see the virtual below
  author?: Pick<User, 'displayName'>;
}

export type CommentDocument = HydratedDocument<Comment>;
export const CommentSchema = SchemaFactory.createForClass(Comment);

// for loading a story's comments, newest first
CommentSchema.index({ storyId: 1, createdAt: -1, _id: -1 });

// the user who posted it, found through authorId. a virtual so authorId stays
// a plain id, same as on Story
CommentSchema.virtual('author', {
  ref: User.name,
  localField: 'authorId',
  foreignField: '_id',
  justOne: true,
});

// virtuals: true so the populated author is sent back with the comment
CommentSchema.set('toJSON', { versionKey: false, virtuals: true });
