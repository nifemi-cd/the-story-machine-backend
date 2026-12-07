import { ApiProperty } from '@nestjs/swagger';

// for swagger only, what POST /story/:id/asset sends back
export class AssetResponseDto {
  @ApiProperty({
    description:
      'Public url of the uploaded image in azure, anyone with it can open the image',
    example:
      'https://storymachinestorage.blob.core.windows.net/images/6ad4306d3168a59d2918aead/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.png',
  })
  url: string;
}
