import { ApiProperty } from '@nestjs/swagger';
import { IsUrl } from 'class-validator';

// ?url=... for DELETE /story/:id/asset, the url the upload sent back
// in the query instead of a body since some clients drop the body on a DELETE
export class DeleteAssetQueryDto {
  @ApiProperty({
    description: 'The url POST /story/:id/asset returned for the image',
    example:
      'https://storymachinestorage.blob.core.windows.net/images/6ad4306d3168a59d2918aead/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.png',
  })
  @IsUrl({ require_protocol: true })
  url: string;
}
