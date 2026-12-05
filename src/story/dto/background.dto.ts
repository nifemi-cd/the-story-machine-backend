import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { PictureDto } from './picture.dto.js';

// trim first so a name that's only spaces fails IsNotEmpty
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class BackgroundDto extends PictureDto {
  @ApiProperty({
    description: 'Unique within the story; background lines use it',
    example: 'Cabin interior',
    maxLength: 50,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  background: string;
}
