import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PictureDto } from './picture.dto.js';

// trim first so a name that's only spaces fails IsNotEmpty
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// one portrait: its name plus the picture and where it sits (see PictureDto)
export class EmotionDto extends PictureDto {
  @ApiProperty({ example: 'angry', maxLength: 50 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  emotion: string;
}

export class CharacterDto {
  @ApiProperty({
    description: 'Unique within the story; dialogue lines use it as `name`',
    example: 'Dave',
    maxLength: 50,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: null,
    maxLength: 500,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({
    description: 'Emotion names must be unique; "default" is always added',
    type: [EmotionDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique((emotion: EmotionDto) => emotion.emotion, {
    message: 'emotions must have unique names',
  })
  // without @Type the nested emotions are plain objects and their rules never run
  @ValidateNested({ each: true })
  @Type(() => EmotionDto)
  emotions?: EmotionDto[];
}
