import type {
  StorageBucket,
  StorageService,
} from '../../src/storage/storage.service.js';

// the container each bucket uses by default, for the fake urls
const CONTAINERS: Record<StorageBucket, string> = {
  drafts: 'stories',
  assets: 'images',
};

// keeps files in memory instead of azure so the e2e tests don't need
// secrets or internet and don't leave files behind
export class FakeStorageService implements Pick<
  StorageService,
  'upload' | 'download' | 'delete' | 'nameFromUrl'
> {
  // tests look in here to check what got uploaded. one map for both buckets
  // is fine since draft names (drafts/<id>.txt) and asset names
  // (<storyId>/<uuid>.png) can't clash
  readonly files = new Map<string, Buffer>();

  // saves the file in memory and returns a fake url in the bucket's container
  upload(
    name: string,
    content: Buffer,
    _contentType?: string,
    bucket: StorageBucket = 'drafts',
  ): Promise<string> {
    this.files.set(name, content);
    return Promise.resolve(
      `https://fake.blob.local/${CONTAINERS[bucket]}/${name}`,
    );
  }

  // returns the file's name from one of the fake urls above, or null if the
  // url isn't in the bucket's container, like the real one
  nameFromUrl(url: string, bucket: StorageBucket = 'drafts'): string | null {
    const prefix = `https://fake.blob.local/${CONTAINERS[bucket]}/`;
    if (!url.startsWith(prefix)) {
      return null;
    }
    const [name] = url.slice(prefix.length).split('?');
    return name || null;
  }

  // returns the file, or rejects if it isn't there
  download(name: string): Promise<Buffer> {
    const content = this.files.get(name);
    // the real one throws too when the file doesn't exist
    return content
      ? Promise.resolve(content)
      : Promise.reject(new Error(`No file named ${name}`));
  }

  // removes the file from memory
  delete(name: string): Promise<void> {
    this.files.delete(name);
    return Promise.resolve();
  }
}
