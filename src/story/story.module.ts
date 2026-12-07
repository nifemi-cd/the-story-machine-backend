import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StoryService } from './story.service.js';
import { StoryController } from './story.controller.js';
import { DraftService } from './draft.service.js';
import { Draft, DraftSchema } from './entities/draft.entity.js';
import { Story, StorySchema } from './entities/story.entity.js';
import { User, UserSchema } from '../user/entities/user.entity.js';
import { Chapter, ChapterSchema } from '../chapter/entities/chapter.entity.js';
import { Comment, CommentSchema } from '../comment/entities/comment.entity.js';
import { StorageModule } from '../storage/storage.module.js';
import { MailModule } from '../mail/mail.module.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    // User is needed for the author's username and by JwtAuthGuard, Chapter
    // and Comment so deleting a story can delete those too
    MongooseModule.forFeature([
      { name: Story.name, schema: StorySchema },
      // unpublished changes to published stories
      { name: Draft.name, schema: DraftSchema },
      { name: User.name, schema: UserSchema },
      { name: Chapter.name, schema: ChapterSchema },
      { name: Comment.name, schema: CommentSchema },
    ]),
    StorageModule,
    // sends the story published email
    MailModule,
    // for JwtAuthGuard, creating and changing stories needs a login
    AuthModule,
  ],
  controllers: [StoryController],
  providers: [StoryService, DraftService],
  // ChapterService uses it to keep chapterOrder up to date, CommentService to
  // check the story is published and keep commentCount up to date.
  // DraftService so the chapter routes can save into a story's draft
  exports: [StoryService, DraftService],
})
export class StoryModule {}
