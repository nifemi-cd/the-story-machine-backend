import { ApiProperty } from '@nestjs/swagger';

// these response classes are only used for the swagger docs

// no _id, the comment's authorId already has it
export class CommentAuthorResponseDto {
  @ApiProperty({ example: 'Ada Writes' })
  displayName: string;
}

export class CommentResponseDto {
  @ApiProperty({
    description: 'Database id; use it as commentId',
    example: '6ad4306d3168a59d2918aeb2',
  })
  _id: string;

  @ApiProperty({ example: '6ad4306d3168a59d2918aeb0' })
  storyId: string;

  @ApiProperty({
    description: 'The user who posted the comment',
    example: '6ad4306d3168a59d2918aead',
  })
  authorId: string;

  @ApiProperty({ type: CommentAuthorResponseDto })
  author: CommentAuthorResponseDto;

  @ApiProperty({ example: 'Loved the ending, especially the last choice!' })
  text: string;

  @ApiProperty({
    description: 'When the comment was last edited; null if it never was',
    type: Date,
    nullable: true,
    example: null,
  })
  editedAt: Date | null;

  @ApiProperty({ example: '2026-10-17T21:30:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2026-10-17T21:30:00.000Z' })
  updatedAt: Date;
}
