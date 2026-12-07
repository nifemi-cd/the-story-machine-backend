import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Types } from 'mongoose';
import { CommentService } from './comment.service.js';
import { CreateCommentDto } from './dto/create-comment.dto.js';
import { UpdateCommentDto } from './dto/update-comment.dto.js';
import { CommentResponseDto } from './dto/comment-response.dto.js';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto.js';
import { ResponseMessage } from '../common/decorators/response-message.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import {
  ApiEnvelope,
  ApiError,
} from '../common/swagger/api-response.decorators.js';
import { ApiObjectIdParam } from '../common/swagger/api-param.decorators.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { UserDocument } from '../user/entities/user.entity.js';

// anyone can read a published story's comments, everything else needs a login
@ApiTags('Comments')
@ApiObjectIdParam('Story', 'storyId')
@Controller({ path: 'story/:storyId/comment', version: '1' })
export class CommentController {
  constructor(private readonly commentService: CommentService) {}

  // posts a comment as the logged in user and returns it
  @Post()
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Comment posted')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Post a comment',
    description:
      "Only published stories can be commented on, so even the author can't comment on a draft.",
  })
  @ApiEnvelope(CommentResponseDto, {
    status: 201,
    description: 'Comment posted',
  })
  @ApiError(400, 'Invalid storyId, or text is missing, empty or too long')
  @ApiError(401, 'Login required')
  @ApiError(403, 'Comments are only available on published stories')
  @ApiError(404, 'Story not found')
  create(
    @Param('storyId', ParseObjectIdPipe) storyId: Types.ObjectId,
    @CurrentUser() user: UserDocument,
    @Body() createCommentDto: CreateCommentDto,
  ) {
    return this.commentService.create(storyId, user._id, createCommentDto);
  }

  // returns one page of the story's comments
  @Get()
  @ResponseMessage('Comments fetched')
  @ApiOperation({
    summary: "List a story's comments",
    description: 'Newest comments first. Only for published stories.',
  })
  @ApiEnvelope(CommentResponseDto, {
    description: 'Comments fetched',
    paginated: true,
  })
  @ApiError(400, 'Invalid storyId, or a query parameter is invalid')
  @ApiError(403, 'Comments are only available on published stories')
  @ApiError(404, 'Story not found')
  findAll(
    @Param('storyId', ParseObjectIdPipe) storyId: Types.ObjectId,
    @Query() query: PaginationQueryDto,
  ) {
    return this.commentService.findAll(storyId, query);
  }

  // edits a comment and returns the updated comment, only for who posted it
  @Patch(':commentId')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Comment updated')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Edit a comment',
    description:
      "Replaces the text and sets editedAt. Only the user who posted the comment can do this, not the story's author. The story has to be published.",
  })
  @ApiObjectIdParam('Comment', 'commentId')
  @ApiEnvelope(CommentResponseDto, { description: 'Comment updated' })
  @ApiError(
    400,
    'Invalid storyId or commentId, or text is missing, empty or too long',
  )
  @ApiError(401, 'Login required')
  @ApiError(
    403,
    'The story is not published, or someone else posted this comment',
  )
  @ApiError(404, 'Story not found, or comment not found in this story')
  update(
    @Param('storyId', ParseObjectIdPipe) storyId: Types.ObjectId,
    @Param('commentId', ParseObjectIdPipe) commentId: Types.ObjectId,
    @CurrentUser() user: UserDocument,
    @Body() updateCommentDto: UpdateCommentDto,
  ) {
    return this.commentService.update(
      storyId,
      commentId,
      user._id,
      updateCommentDto,
    );
  }

  // deletes a comment, returns nothing. only for who posted it
  @Delete(':commentId')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Comment deleted')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete a comment',
    description:
      "Permanently deletes the comment. This cannot be undone. Only the user who posted the comment can do this, not the story's author. The story has to be published.",
  })
  @ApiObjectIdParam('Comment', 'commentId')
  @ApiEnvelope(null, { description: 'Comment deleted' })
  @ApiError(400, 'Invalid storyId or commentId')
  @ApiError(401, 'Login required')
  @ApiError(
    403,
    'The story is not published, or someone else posted this comment',
  )
  @ApiError(404, 'Story not found, or comment not found in this story')
  remove(
    @Param('storyId', ParseObjectIdPipe) storyId: Types.ObjectId,
    @Param('commentId', ParseObjectIdPipe) commentId: Types.ObjectId,
    @CurrentUser() user: UserDocument,
  ) {
    return this.commentService.remove(storyId, commentId, user._id);
  }
}
