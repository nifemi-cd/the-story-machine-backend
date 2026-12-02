import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const MAX_COMMENT_LENGTH = 1000;

// the story is in the url and the author is whoever is logged in
export class CreateCommentDto {
  @ApiProperty({
    example: 'Loved the ending!',
    maxLength: MAX_COMMENT_LENGTH,
  })
  // trim first so a comment that's only spaces fails IsNotEmpty
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_COMMENT_LENGTH)
  text: string;
}
