import {
  Controller,
  Delete,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Types } from 'mongoose';
import { StoryService } from './story.service.js';
import { CreateStoryDto } from './dto/create-story.dto.js';
import { UpdateStoryDto } from './dto/update-story.dto.js';
import { ListStoriesQueryDto } from './dto/list-stories-query.dto.js';
import { StoryResponseDto } from './dto/story-response.dto.js';
import { AssetResponseDto } from './dto/asset-response.dto.js';
import { DeleteAssetQueryDto } from './dto/delete-asset-query.dto.js';
import { ResponseMessage } from '../common/decorators/response-message.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import {
  ApiEnvelope,
  ApiError,
} from '../common/swagger/api-response.decorators.js';
import { ApiObjectIdParam } from '../common/swagger/api-param.decorators.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { UserDocument } from '../user/entities/user.entity.js';

// 10 MB
const MAX_FILE_SIZE = 10 * 1024 * 1024;
// 5 MB, plenty for an image on a story page
const MAX_ASSET_SIZE = 5 * 1024 * 1024;

@ApiTags('Stories')
@Controller({ path: 'story', version: '1' })
export class StoryController {
  constructor(private readonly storyService: StoryService) {}

  // creates a new story written by the logged in user and returns it
  @Post()
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Story created')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create a story',
    description:
      'Creates a draft with no chapters. The logged in user is the author.',
  })
  @ApiEnvelope(StoryResponseDto, { status: 201, description: 'Story created' })
  @ApiError(400, 'A field failed validation, or an unknown field was sent')
  @ApiError(401, 'Login required')
  create(
    @CurrentUser() user: UserDocument,
    @Body() createStoryDto: CreateStoryDto,
  ) {
    return this.storyService.create(user._id, createStoryDto);
  }

  // returns one page of stories, drafts only for their own author
  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @ResponseMessage('Stories fetched')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List stories',
    description:
      'Newest stories first. Filter by author and/or status. Login is optional: without it only published stories are listed. To list your own drafts, log in and send your own id as authorId with status=draft, or leave status out to get all your stories (published and drafts).',
  })
  @ApiEnvelope(StoryResponseDto, {
    description: 'Stories fetched',
    paginated: true,
  })
  @ApiError(400, 'A query parameter is invalid')
  @ApiError(401, 'Asked for drafts without logging in, or the login is invalid')
  @ApiError(403, 'Asked for drafts without your own id as authorId')
  findAll(
    @Query() query: ListStoriesQueryDto,
    @CurrentUser() user?: UserDocument,
  ) {
    return this.storyService.findAll(query, user?._id);
  }

  // returns one story, a draft only to its author
  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ResponseMessage('Story fetched')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get a story by id',
    description:
      'Published stories are public. A draft is only returned to its author. The author of a published story gets it with their unpublished changes and hasPendingChanges; everyone else gets the live version.',
  })
  @ApiObjectIdParam('Story')
  @ApiEnvelope(StoryResponseDto, { description: 'Story fetched' })
  @ApiError(400, 'The id is not a valid 24-character hex string')
  @ApiError(
    401,
    'The story is a draft and you are not logged in, or the login is invalid',
  )
  @ApiError(403, 'The story is a draft by someone else')
  @ApiError(404, 'Story not found')
  findOne(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user?: UserDocument,
  ) {
    return this.storyService.findOne(id, user?._id);
  }

  // updates a story and returns the updated story, author only
  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Story updated')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update a story',
    description:
      'Send only the fields to change. Only the author can do this. ' +
      'A story that is not published is changed straight away. ' +
      'On a published story the changes are saved as unpublished changes (hasPendingChanges): readers keep seeing the live story until it is published again. Chapter changes on a published story work the same way. ' +
      'status "published" first checks every chapter script against the characters and backgrounds, then makes the story live (with any unpublished changes); when a story that was not published is published, it also emails the author. ' +
      'status "draft" unpublishes it, and any unpublished changes are applied since nobody else can see it after that. ' +
      'The response is the story as the author sees it, including unpublished changes.',
  })
  @ApiObjectIdParam('Story')
  @ApiEnvelope(StoryResponseDto, { description: 'Story updated' })
  @ApiError(
    400,
    "Invalid id, a field failed validation, an image isn't one uploaded to this story, or publishing would leave a chapter's script using a character or background the story doesn't have",
  )
  @ApiError(401, 'Login required')
  @ApiError(403, 'Only the author can change this story')
  @ApiError(404, 'Story not found')
  update(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
    @Body() updateStoryDto: UpdateStoryDto,
  ) {
    return this.storyService.update(id, user, updateStoryDto);
  }

  // deletes a story, returns nothing. author only
  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Story deleted')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete a story',
    description:
      'Permanently deletes the story with all of its chapters, comments, unpublished changes, .txt file and images. This cannot be undone. Only the author can do this.',
  })
  @ApiObjectIdParam('Story')
  @ApiEnvelope(null, { description: 'Story deleted' })
  @ApiError(400, 'The id is not a valid 24-character hex string')
  @ApiError(401, 'Login required')
  @ApiError(403, 'Only the author can change this story')
  @ApiError(404, 'Story not found')
  remove(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
  ) {
    return this.storyService.remove(id, user._id);
  }

  // throws away the unpublished changes to a published story, author only
  @Delete(':id/draft')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Unpublished changes discarded')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Discard unpublished changes',
    description:
      'Throws away every change made to a published story (and its chapters) since it was last published, so the author is back to the live version. Only the author can do this.',
  })
  @ApiObjectIdParam('Story')
  @ApiEnvelope(null, { description: 'Unpublished changes discarded' })
  @ApiError(400, 'The id is not a valid 24-character hex string')
  @ApiError(401, 'Login required')
  @ApiError(403, 'Only the author can change this story')
  @ApiError(404, 'Story not found, or it has no unpublished changes')
  discardDraft(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
  ) {
    return this.storyService.discardDraft(id, user._id);
  }

  // uploads the story's txt file and returns the updated story, author only
  // the guard runs before the interceptor, so a request that isn't logged in
  // is turned away before the file is read
  @Put(':id/file')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Story file uploaded')
  @ApiBearerAuth()
  // multer reads the "file" field into memory and sends back a 413 if it's too big
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_SIZE } }),
  )
  @ApiOperation({
    summary: 'Upload the story file',
    description:
      "Saves a plain text (.txt) file of up to 10 MB as the story's file, replacing any earlier one. Only the author can do this.",
  })
  @ApiObjectIdParam('Story')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiEnvelope(StoryResponseDto, { description: 'Story file uploaded' })
  @ApiError(400, 'Invalid id, or the file is missing or not plain text')
  @ApiError(401, 'Login required')
  @ApiError(403, 'Only the author can change this story')
  @ApiError(404, 'Story not found')
  @ApiError(413, 'File is larger than 10 MB')
  uploadFile(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.storyService.uploadFile(id, user._id, file);
  }

  // uploads an image for the story and returns its public url, author only
  // a new asset every time, nothing is replaced
  // the guard runs before the interceptor, so a request that isn't logged in
  // is turned away before the image is read
  @Post(':id/asset')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Asset uploaded')
  @ApiBearerAuth()
  // multer reads the "file" field into memory and sends back a 413 if it's too big
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_ASSET_SIZE } }),
  )
  @ApiOperation({
    summary: 'Upload an image for the story',
    description:
      "Saves a PNG, JPEG or WebP image of up to 5 MB and returns its url. The type is checked from the file's contents, not the type sent with it. Anyone with the url can open the image. On a published story the image is part of the unpublished changes: it stays if the story is published again, and is deleted if the changes are discarded. Only the author can do this.",
  })
  @ApiObjectIdParam('Story')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiEnvelope(AssetResponseDto, { status: 201, description: 'Asset uploaded' })
  @ApiError(
    400,
    'Invalid id, or the file is missing or not a PNG, JPEG or WebP',
  )
  @ApiError(401, 'Login required')
  @ApiError(403, 'Only the author can change this story')
  @ApiError(404, 'Story not found')
  @ApiError(413, 'File is larger than 5 MB')
  uploadAsset(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.storyService.uploadAsset(id, user._id, file);
  }

  // deletes one of the story's images by the url the upload returned, author only
  @Delete(':id/asset')
  @UseGuards(JwtAuthGuard)
  @ResponseMessage('Asset deleted')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete an image from the story',
    description:
      'Deletes the image with this url. The url has to be one that POST /story/:id/asset returned for this story. On a published story, an image uploaded since it was last published is deleted straight away, but one the live story uses is kept for readers until the story is published again (and kept for good if the changes are discarded). Deleting it twice before then is a 404. Only the author can do this.',
  })
  @ApiObjectIdParam('Story')
  @ApiEnvelope(null, { description: 'Asset deleted' })
  @ApiError(400, 'Invalid id, or url is missing or not a url')
  @ApiError(401, 'Login required')
  @ApiError(403, 'Only the author can change this story')
  @ApiError(404, 'Story not found, or this story has no image with that url')
  deleteAsset(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
    @Query() query: DeleteAssetQueryDto,
  ) {
    return this.storyService.deleteAsset(id, user._id, query.url);
  }

  // returns the raw file instead of json, the response interceptor skips StreamableFile
  // author only
  @Get(':id/file')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Download the story file',
    description:
      'Sent as a plain text file, not wrapped in { success, data }. Only the author can do this.',
  })
  @ApiObjectIdParam('Story')
  @ApiProduces('text/plain')
  @ApiError(400, 'The id is not a valid 24-character hex string')
  @ApiError(401, 'Login required')
  @ApiError(403, "Only the author can download this story's file")
  @ApiError(404, 'Story not found, or it has no file yet')
  async downloadFile(
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
    @CurrentUser() user: UserDocument,
  ) {
    const content = await this.storyService.getFile(id, user._id);
    return new StreamableFile(content, {
      type: 'text/plain; charset=utf-8',
      disposition: `attachment; filename="story-${id.toString()}.txt"`,
    });
  }
}
