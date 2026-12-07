import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { Connection } from 'mongoose';
import { ThrottlerStorage } from '@nestjs/throttler';
import { ResettableThrottlerStorage } from './resettable-throttler-storage.js';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { FakeStorageService } from './fake-storage.service.js';
import { MailService } from '../../src/mail/mail.service.js';
import { FakeMailService } from './fake-mail.service.js';

export interface TestApp {
  app: INestApplication<App>;
  storage: FakeStorageService;
  mail: FakeMailService;
  clearDatabase: () => Promise<void>;
  close: () => Promise<void>;
}

// returns the running app plus helpers to reset and close it
// starts the full app like main.ts but with an in memory mongo, fake
// storage and fake email, so tests never touch real data or send anything
export async function createTestApp(): Promise<TestApp> {
  // a one node replica set instead of a plain server, since publishing a
  // story's draft uses a transaction and mongo only allows those on a replica
  // set (atlas is one)
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  // has to be set before the app starts. ConfigModule won't overwrite env vars that are already set
  process.env.MONGO_URI = mongo.getUri();
  // otherwise every request gets logged in the test output
  process.env.LOG_LEVEL = 'silent';
  // AuthModule won't start without one. only used to sign tokens in the tests
  process.env.JWT_SECRET = 'e2e-test-secret';

  const storage = new FakeStorageService();
  const mail = new FakeMailService();
  // the rate limit counts for login and the password reset routes
  const throttlerStorage = new ResettableThrottlerStorage();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StorageService)
    .useValue(storage)
    .overrideProvider(MailService)
    .useValue(mail)
    .overrideProvider(ThrottlerStorage)
    .useValue(throttlerStorage)
    .compile();

  const app = moduleRef.createNestApplication<INestApplication<App>>({
    logger: false,
  });
  configureApp(app);
  await app.init();

  const connection = app.get<Connection>(getConnectionToken());

  return {
    app,
    storage,
    mail,
    clearDatabase: async () => {
      // deleteMany instead of dropping the db because dropping also removes the unique indexes
      await Promise.all(
        Object.values(connection.collections).map((c) => c.deleteMany({})),
      );
      storage.files.clear();
      // splice instead of a new array since sent is readonly
      mail.sent.splice(0);
      // every request in the tests comes from the same ip, so without this
      // the rate limits would carry over from one test to the next
      throttlerStorage.reset();
    },
    close: async () => {
      await app.close();
      await mongo.stop();
    },
  };
}
