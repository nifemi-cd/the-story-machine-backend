import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';

// which container a file goes in
// drafts: private, files are only read through the api
// assets: anyone with a file's url can read it, so the frontend can show
// images straight from azure (the container itself is made public in azure)
export type StorageBucket = 'drafts' | 'assets';

// Keeps all the azure code in one place so the rest of the app doesn't
// touch the SDK. The container names come from env so testing can use
// separate containers from the real ones.
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly containers: Record<StorageBucket, ContainerClient>;
  private readonly logger = new Logger(StorageService.name);

  constructor(configService: ConfigService) {
    const client = BlobServiceClient.fromConnectionString(
      configService.getOrThrow<string>('AZURE_STORAGE_CONNECTION_STRING'),
    );
    this.containers = {
      drafts: client.getContainerClient(
        configService.get<string>('AZURE_STORAGE_CONTAINER') ?? 'stories',
      ),
      assets: client.getContainerClient(
        configService.get<string>('AZURE_STORAGE_ASSETS_CONTAINER') ?? 'images',
      ),
    };
  }

  // runs on startup, makes the containers if they don't exist yet
  // doesn't try to make the assets container public, an account that doesn't
  // allow public containers would refuse and stop the app from starting
  async onModuleInit() {
    await Promise.all(
      Object.values(this.containers).map((c) => c.createIfNotExists()),
    );
  }

  // uploads a file and returns its url
  // uploading to a name that already exists just replaces the old file
  async upload(
    name: string,
    content: Buffer,
    contentType: string,
    bucket: StorageBucket = 'drafts',
  ): Promise<string> {
    const blob = this.containers[bucket].getBlockBlobClient(name);
    await blob.uploadData(content, {
      blobHTTPHeaders: { blobContentType: contentType },
    });
    return blob.url;
  }

  // returns the file's name in the bucket from one of its urls, or null if
  // the url isn't in that bucket's container (another account or container)
  // e.g. https://<account>.blob.core.windows.net/images/<id>/<uuid>.png
  // gives <id>/<uuid>.png. doesn't call azure
  nameFromUrl(url: string, bucket: StorageBucket = 'drafts'): string | null {
    const prefix = `${this.containers[bucket].url}/`;
    if (!url.startsWith(prefix)) {
      return null;
    }
    // anything after ? (like a sas token) isn't part of the name
    const [name] = url.slice(prefix.length).split('?');
    return name || null;
  }

  // returns the file contents
  // loads the whole file into memory, fine for small text files but
  // would need streaming if we ever allow big uploads
  async download(
    name: string,
    bucket: StorageBucket = 'drafts',
  ): Promise<Buffer> {
    return await this.containers[bucket]
      .getBlockBlobClient(name)
      .downloadToBuffer();
  }

  // deletes a file, returns nothing
  // a file that's already gone is fine (e.g. a story that never had a draft).
  // any other error (network, expired key) is logged instead of thrown, so
  // the story delete that called this still succeeds, but the leftover file
  // shows up in the logs and can be cleaned up by hand
  async delete(name: string, bucket: StorageBucket = 'drafts'): Promise<void> {
    try {
      await this.containers[bucket].getBlockBlobClient(name).deleteIfExists();
    } catch (error) {
      this.logger.error(
        `Couldn't delete ${name}, it's been left in storage`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
