import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CommentService } from './comment.service.js';
import { CommentController } from './comment.controller.js';
import { Comment, CommentSchema } from './entities/comment.entity.js';
import { StoryModule } from '../story/story.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { User, UserSchema } from '../user/entities/user.entity.js';

@Module({
  imports: [
    // User is only here for JwtAuthGuard, which looks up the logged in user
    MongooseModule.forFeature([
      { name: Comment.name, schema: CommentSchema },
      { name: User.name, schema: UserSchema },
    ]),
    // for StoryService
    StoryModule,
    // for JwtAuthGuard, posting and changing comments needs a login
    AuthModule,
  ],
  controllers: [CommentController],
  providers: [CommentService],
})
export class CommentModule {}
