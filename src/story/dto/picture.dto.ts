import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_OFFSET, MAX_ZOOM, MIN_ZOOM } from '../entities/story.entity.js';

// a picture and where it sits in its box, shared by emotions and backgrounds.
// everything is optional, left out or null it's no picture, centred, at 100%
// zoom. IsOptional skips the other checks for null as well as undefined
export class PictureDto {
  @ApiPropertyOptional({
    description:
      'A url POST /story/:id/asset returned for this story, or null for no picture',
    type: String,
    nullable: true,
    example: null,
  })
  // IsOptional lets null through. whether it's one of this story's images is
  // checked by the story service, since that needs the story
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  image?: string | null;

  @ApiPropertyOptional({
    description:
      'How far the picture is moved sideways, as a % of its box. Left out or null: 0 (centred)',
    type: Number,
    nullable: true,
    minimum: -MAX_OFFSET,
    maximum: MAX_OFFSET,
    default: 0,
    example: 0,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-MAX_OFFSET)
  @Max(MAX_OFFSET)
  portrait_x?: number | null;

  @ApiPropertyOptional({
    description:
      'How far the picture is moved down, as a % of its box. Left out or null: 0 (centred)',
    type: Number,
    nullable: true,
    minimum: -MAX_OFFSET,
    maximum: MAX_OFFSET,
    default: 0,
    example: 0,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-MAX_OFFSET)
  @Max(MAX_OFFSET)
  portrait_y?: number | null;

  @ApiPropertyOptional({
    description:
      'How big the picture is, as a % (100 = fits its box). Left out or null: 100',
    type: Number,
    nullable: true,
    minimum: MIN_ZOOM,
    maximum: MAX_ZOOM,
    default: 100,
    example: 100,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(MIN_ZOOM)
  @Max(MAX_ZOOM)
  zoom?: number | null;
}
