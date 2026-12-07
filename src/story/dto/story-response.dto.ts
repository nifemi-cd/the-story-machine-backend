import { ApiProperty } from '@nestjs/swagger';
import { StoryStatus } from '../enums/story-status.enum.js';

// these response classes are only used for the swagger docs

export class ChapterRefResponseDto {
  @ApiProperty({ example: '6ad4306d3168a59d2918aeb1' })
  chapterId: string;

  @ApiProperty({ example: 'The Door in the Cellar' })
  title: string;
}

// a picture and where it sits in its box, on emotions and backgrounds
export class PictureResponseDto {
  @ApiProperty({
    description: "The picture's url (one of this story's images), or null",
    type: String,
    nullable: true,
    example: null,
  })
  image: string | null;

  @ApiProperty({
    description:
      'How far it is moved sideways, as a % of its box. 0 (centred) until the author moves it',
    default: 0,
    example: 0,
  })
  portrait_x: number;

  @ApiProperty({
    description:
      'How far it is moved down, as a % of its box. 0 (centred) until the author moves it',
    default: 0,
    example: 0,
  })
  portrait_y: number;

  @ApiProperty({
    description:
      'How big it is, as a % (100 = fits its box). 100 until the author zooms it',
    default: 100,
    example: 100,
  })
  zoom: number;
}

export class EmotionResponseDto extends PictureResponseDto {
  @ApiProperty({ example: 'default' })
  emotion: string;
}

export class BackgroundResponseDto extends PictureResponseDto {
  @ApiProperty({ example: 'Cabin interior' })
  background: string;
}

export class CharacterResponseDto {
  @ApiProperty({ example: 'Dave' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: null })
  description: string | null;

  @ApiProperty({
    description: 'Always includes "default"',
    type: [EmotionResponseDto],
  })
  emotions: EmotionResponseDto[];
}

// no _id, the story's authorId already has it
export class StoryAuthorResponseDto {
  @ApiProperty({ example: 'Ada Writes' })
  displayName: string;
}

export class StoryResponseDto {
  @ApiProperty({
    description: 'Database id; use it in /story/:id',
    example: '6ad4306d3168a59d2918aeb0',
  })
  _id: string;

  @ApiProperty({ example: '6ad4306d3168a59d2918aead' })
  authorId: string;

  @ApiProperty({
    description: 'The author. Only sent by GET /story and GET /story/:id',
    required: false,
    type: StoryAuthorResponseDto,
  })
  author?: StoryAuthorResponseDto;

  @ApiProperty({ example: 'The Lighthouse Keeper' })
  title: string;

  @ApiProperty({
    example: 'A storm, a stranger, and three doors you should not open.',
  })
  description: string;

  @ApiProperty({
    enum: StoryStatus,
    enumName: 'StoryStatus',
    example: StoryStatus.Draft,
  })
  status: StoryStatus;

  @ApiProperty({
    description:
      "Where the story's .txt file is kept, set by PUT /story/:id/file; null until one is uploaded. The file is private, download it with GET /story/:id/file",
    type: String,
    nullable: true,
    example: null,
  })
  draftUrl: string | null;

  @ApiProperty({
    description: 'When the story was published; null while a draft',
    type: Date,
    nullable: true,
    example: null,
  })
  publishedAt: Date | null;

  @ApiProperty({
    description: 'Chapters in reading order',
    type: [ChapterRefResponseDto],
  })
  chapterOrder: ChapterRefResponseDto[];

  @ApiProperty({ type: [CharacterResponseDto] })
  characters: CharacterResponseDto[];

  @ApiProperty({
    description: 'Pictures background lines can switch to',
    type: [BackgroundResponseDto],
  })
  backgrounds: BackgroundResponseDto[];

  @ApiProperty({
    description:
      'Only sent to the author: true if a published story has changes that are not live yet. The author is sent the story with those changes on it, everyone else gets the live story.',
    required: false,
    example: false,
  })
  hasPendingChanges?: boolean;

  @ApiProperty({ example: 0 })
  likeCount: number;

  @ApiProperty({ example: 0 })
  commentCount: number;

  @ApiProperty({ example: 0 })
  readCount: number;

  @ApiProperty({ example: '2026-10-17T21:30:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2026-10-17T21:30:00.000Z' })
  updatedAt: Date;
}
