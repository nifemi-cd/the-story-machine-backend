import request from 'supertest';
import { Types } from 'mongoose';
import { createTestApp, type TestApp } from './support/test-app.js';
import { signUpAndLogin } from './support/auth.js';

describe('Stories (e2e)', () => {
  let testApp: TestApp;
  let authorId: string;
  // Ada's "Bearer <token>" header, she writes every story in these tests
  let auth: string;
  const api = () => request(testApp.app.getHttpServer());
  const missingId = new Types.ObjectId().toString();

  // the first bytes of each image type, which is all the api checks
  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
  ]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const webp = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from('WEBPVP8 '),
  ]);

  async function createStory(title = 'The Lighthouse Keeper') {
    const res = await api()
      .post('/api/v1/story')
      .set('Authorization', auth)
      .send({ title })
      .expect(201);
    return res.body.data._id as string;
  }

  // publishes a story, as Ada unless another author's header is given
  async function publish(id: string, authorAuth = auth) {
    await api()
      .patch(`/api/v1/story/${id}`)
      .set('Authorization', authorAuth)
      .send({ status: 'published' })
      .expect(200);
  }

  const titles = (res: { body: { data: { title: string }[] } }) =>
    res.body.data.map((s) => s.title);

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  beforeEach(async () => {
    await testApp.clearDatabase();
    // stories need a logged in author
    ({ id: authorId, auth } = await signUpAndLogin(testApp));
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('POST /api/v1/story', () => {
    it('creates an empty draft', async () => {
      const res = await api()
        .post('/api/v1/story')
        .set('Authorization', auth)
        .send({ title: '  The Lighthouse Keeper  ' })
        .expect(201);

      expect(res.body).toMatchObject({
        success: true,
        message: 'Story created',
        data: {
          authorId,
          title: 'The Lighthouse Keeper',
          status: 'draft',
          draftUrl: null,
          chapterOrder: [],
        },
      });
    });

    it('rejects a missing title with a field error', async () => {
      const res = await api()
        .post('/api/v1/story')
        .set('Authorization', auth)
        .send({})
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toBe('Validation failed');
      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'title' }),
      );
    });

    it('rejects fields that are not in the DTO', async () => {
      const res = await api()
        .post('/api/v1/story')
        .set('Authorization', auth)
        .send({ title: 'Sneaky', likeCount: 999 })
        .expect(400);

      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'likeCount' }),
      );
    });

    it('takes the author from the login, so authorId cannot be sent', async () => {
      const res = await api()
        .post('/api/v1/story')
        .set('Authorization', auth)
        .send({ authorId: missingId, title: 'Not mine' })
        .expect(400);

      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'authorId' }),
      );
    });

    it('rejects a request that is not logged in with a 401', async () => {
      await api()
        .post('/api/v1/story')
        .send({ title: 'Anonymous' })
        .expect(401);
    });
  });

  describe('GET /api/v1/story', () => {
    it('lists stories newest first with pagination meta', async () => {
      await publish(await createStory('First'));
      await publish(await createStory('Second'));

      const res = await api().get('/api/v1/story?limit=1').expect(200);

      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({
        title: 'Second',
        // signUpAndLogin doesn't send one, so it defaults to the username
        author: { displayName: 'ada_writes' },
      });
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 1,
        total: 2,
        totalPages: 2,
      });
    });

    it('gives each story its own author when several people wrote them', async () => {
      await publish(await createStory('By Ada'));
      const bob = await signUpAndLogin(testApp, 'bob_writes');
      const bobs = await api()
        .post('/api/v1/story')
        .set('Authorization', bob.auth)
        .send({ title: 'By Bob' })
        .expect(201);
      await publish(bobs.body.data._id as string, bob.auth);

      const res = await api().get('/api/v1/story').expect(200);

      expect(
        res.body.data.map((s: { title: string; author: object }) => [
          s.title,
          s.author,
        ]),
      ).toEqual([
        ['By Bob', { displayName: 'bob_writes' }],
        ['By Ada', { displayName: 'ada_writes' }],
      ]);
    });

    it('filters by status', async () => {
      const id = await createStory('Published one');
      await createStory('Still a draft');
      await api()
        .patch(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .send({ status: 'published' })
        .expect(200);

      const res = await api().get('/api/v1/story?status=published').expect(200);

      expect(res.body.data.map((s: { title: string }) => s.title)).toEqual([
        'Published one',
      ]);
    });

    it('rejects an invalid query parameter', async () => {
      await api().get('/api/v1/story?status=archived').expect(400);
    });

    describe('when there are drafts', () => {
      let graceAuth: string;

      beforeEach(async () => {
        await publish(await createStory('Published one'));
        await createStory('Still a draft');
        ({ auth: graceAuth } = await signUpAndLogin(testApp, 'grace'));
      });

      it('leaves them out for everyone else, with or without authorId', async () => {
        for (const url of [
          '/api/v1/story',
          `/api/v1/story?authorId=${authorId}`,
        ]) {
          const anonymous = await api().get(url).expect(200);
          const grace = await api()
            .get(url)
            .set('Authorization', graceAuth)
            .expect(200);

          expect(titles(anonymous)).toEqual(['Published one']);
          expect(titles(grace)).toEqual(['Published one']);
          // the total shouldn't give away that there are drafts either
          expect(anonymous.body.meta.total).toBe(1);
        }
      });

      it('lists only their drafts for the author with status=draft', async () => {
        const res = await api()
          .get(`/api/v1/story?authorId=${authorId}&status=draft`)
          .set('Authorization', auth)
          .expect(200);

        expect(titles(res)).toEqual(['Still a draft']);
      });

      it('lists all their stories for the author without a status', async () => {
        const res = await api()
          .get(`/api/v1/story?authorId=${authorId}`)
          .set('Authorization', auth)
          .expect(200);

        expect(titles(res)).toEqual(['Still a draft', 'Published one']);
      });

      it('rejects asking for drafts without logging in with a 401', async () => {
        await api().get('/api/v1/story?status=draft').expect(401);
        await api()
          .get(`/api/v1/story?authorId=${authorId}&status=draft`)
          .expect(401);
      });

      it("rejects asking for someone else's drafts with a 403", async () => {
        const res = await api()
          .get(`/api/v1/story?authorId=${authorId}&status=draft`)
          .set('Authorization', graceAuth)
          .expect(403);

        expect(res.body).toEqual({
          success: false,
          message: 'Only the author can see their drafts',
        });
      });

      it("rejects asking for everyone's drafts with a 403", async () => {
        await api()
          .get('/api/v1/story?status=draft')
          .set('Authorization', auth)
          .expect(403);
      });

      it('rejects a bad token instead of showing the public list', async () => {
        await api()
          .get('/api/v1/story')
          .set('Authorization', 'Bearer not-a-token')
          .expect(401);
      });
    });
  });

  describe('GET /api/v1/story/:id', () => {
    it('returns the story', async () => {
      const id = await createStory();
      await publish(id);

      const res = await api().get(`/api/v1/story/${id}`).expect(200);

      expect(res.body.data).toMatchObject({
        _id: id,
        authorId,
        title: 'The Lighthouse Keeper',
      });
      // only the display name. no _id since authorId already has it, and
      // nothing private about the author
      expect(res.body.data.author).toEqual({ displayName: 'ada_writes' });
      // turning on virtuals for toJSON shouldn't add an id copy of _id
      expect(res.body.data).not.toHaveProperty('id');
    });

    it('shows the new display name after the author changes it', async () => {
      const id = await createStory();
      await publish(id);
      await api()
        .patch('/api/v1/user')
        .set('Authorization', auth)
        .send({ displayName: 'Ada Lovelace' })
        .expect(200);

      const res = await api().get(`/api/v1/story/${id}`).expect(200);

      expect(res.body.data.author.displayName).toBe('Ada Lovelace');
    });

    it('returns a draft only to its author', async () => {
      const id = await createStory();
      const { auth: graceAuth } = await signUpAndLogin(testApp, 'grace');

      await api()
        .get(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .expect(200);
      await api().get(`/api/v1/story/${id}`).expect(401);
      const res = await api()
        .get(`/api/v1/story/${id}`)
        .set('Authorization', graceAuth)
        .expect(403);

      expect(res.body).toEqual({
        success: false,
        message: 'Only the author can see their drafts',
      });
    });

    it('rejects an id that is not 24-character hex', async () => {
      const res = await api().get('/api/v1/story/123').expect(400);

      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: 'id' }),
      ]);
    });

    it('returns 404 for a story that does not exist', async () => {
      const res = await api().get(`/api/v1/story/${missingId}`).expect(404);

      expect(res.body).toEqual({ success: false, message: 'Story not found' });
    });
  });

  describe('PATCH /api/v1/story/:id', () => {
    it('updates only the fields sent', async () => {
      const id = await createStory();

      const res = await api()
        .patch(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .send({ description: 'A storm, a stranger.' })
        .expect(200);

      expect(res.body.data).toMatchObject({
        title: 'The Lighthouse Keeper',
        description: 'A storm, a stranger.',
      });
    });

    it('emails the author once when the story is published', async () => {
      const id = await createStory();
      // drop the welcome email from signing up
      testApp.mail.sent.splice(0);

      for (const status of ['published', 'published', 'draft']) {
        await api()
          .patch(`/api/v1/story/${id}`)
          .set('Authorization', auth)
          .send({ status })
          .expect(200);
      }

      expect(testApp.mail.sent).toEqual([
        {
          to: 'ada_writes@example.com',
          subject: 'Your story has been published',
          text: expect.stringContaining('"The Lighthouse Keeper"'),
          html: expect.stringContaining('The Lighthouse Keeper'),
        },
      ]);
    });

    it('sets publishedAt when published and clears it when moved back to draft', async () => {
      const id = await createStory();

      const published = await api()
        .patch(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .send({ status: 'published' })
        .expect(200);
      expect(published.body.data.publishedAt).toEqual(expect.any(String));

      const draft = await api()
        .patch(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .send({ status: 'draft' })
        .expect(200);
      expect(draft.body.data.publishedAt).toBeNull();
    });

    it('does not allow changing the author', async () => {
      const id = await createStory();

      await api()
        .patch(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .send({ authorId: missingId })
        .expect(400);
    });

    describe('pictures on emotions and backgrounds', () => {
      // uploads a png to the story and returns its url
      async function uploadPng(id: string) {
        const res = await api()
          .post(`/api/v1/story/${id}/asset`)
          .set('Authorization', auth)
          .attach('file', png, { filename: 'a.png', contentType: 'image/png' })
          .expect(201);
        return res.body.data.url as string;
      }

      it('saves an uploaded image and where it sits, and sends them back', async () => {
        const id = await createStory();
        const url = await uploadPng(id);

        await api()
          .patch(`/api/v1/story/${id}`)
          .set('Authorization', auth)
          .send({
            characters: [
              {
                name: 'Dave',
                emotions: [
                  { emotion: 'happy', image: url, portrait_x: 10, zoom: 120 },
                ],
              },
            ],
            backgrounds: [{ background: 'Cabin interior', image: url }],
          })
          .expect(200);

        const res = await api()
          .get(`/api/v1/story/${id}`)
          .set('Authorization', auth)
          .expect(200);
        expect(res.body.data.characters[0].emotions).toEqual([
          // added for every character, with no picture
          {
            emotion: 'default',
            image: null,
            portrait_x: 0,
            portrait_y: 0,
            zoom: 100,
          },
          {
            emotion: 'happy',
            image: url,
            portrait_x: 10,
            portrait_y: 0,
            zoom: 120,
          },
        ]);
        expect(res.body.data.backgrounds).toEqual([
          {
            background: 'Cabin interior',
            image: url,
            portrait_x: 0,
            portrait_y: 0,
            zoom: 100,
          },
        ]);
      });

      it("rejects an image that isn't one of the story's uploads", async () => {
        const id = await createStory();
        const otherStory = await createStory('Another');
        const othersUrl = await uploadPng(otherStory);

        const res = await api()
          .patch(`/api/v1/story/${id}`)
          .set('Authorization', auth)
          .send({ backgrounds: [{ background: 'Cabin', image: othersUrl }] })
          .expect(400);

        expect(res.body.errors).toEqual([
          {
            field: 'backgrounds.0.image',
            message:
              'backgrounds.0.image must be an image uploaded to this story',
            success: false,
          },
        ]);
      });

      it('uses the defaults for positions and zoom sent as null', async () => {
        const id = await createStory();
        const unset = { portrait_x: null, portrait_y: null, zoom: null };

        const res = await api()
          .patch(`/api/v1/story/${id}`)
          .set('Authorization', auth)
          .send({
            characters: [
              { name: 'Dave', emotions: [{ emotion: 'default', ...unset }] },
            ],
            backgrounds: [{ background: 'Cabin', ...unset }],
          })
          .expect(200);

        const centred = {
          image: null,
          portrait_x: 0,
          portrait_y: 0,
          zoom: 100,
        };
        expect(res.body.data.characters[0].emotions).toEqual([
          { emotion: 'default', ...centred },
        ]);
        expect(res.body.data.backgrounds).toEqual([
          { background: 'Cabin', ...centred },
        ]);
      });

      it('rejects positions and zoom outside what the editor allows', async () => {
        const id = await createStory();

        const res = await api()
          .patch(`/api/v1/story/${id}`)
          .set('Authorization', auth)
          .send({
            backgrounds: [{ background: 'Cabin', portrait_x: 150, zoom: 10 }],
          })
          .expect(400);

        expect(res.body.errors.map((e: { field: string }) => e.field)).toEqual([
          'backgrounds.0.portrait_x',
          'backgrounds.0.zoom',
        ]);
      });
    });

    it('returns 404 for a story that does not exist', async () => {
      await api()
        .patch(`/api/v1/story/${missingId}`)
        .set('Authorization', auth)
        .send({ title: 'Nope' })
        .expect(404);
    });
  });

  describe('DELETE /api/v1/story/:id', () => {
    it('deletes the story, its file and its images', async () => {
      const id = await createStory();
      await api()
        .put(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .attach('file', Buffer.from('Once upon a time...'), {
          filename: 'draft.txt',
          contentType: 'text/plain',
        })
        .expect(200);
      await api()
        .post(`/api/v1/story/${id}/asset`)
        .set('Authorization', auth)
        .attach('file', png, {
          filename: 'cover.png',
          contentType: 'image/png',
        })
        .expect(201);
      expect(testApp.storage.files.size).toBe(2);

      const res = await api()
        .delete(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .expect(200);

      expect(res.body).toEqual({
        success: true,
        message: 'Story deleted',
        data: null,
      });
      await api().get(`/api/v1/story/${id}`).expect(404);
      expect(testApp.storage.files.size).toBe(0);
    });

    it('returns 404 for a story that does not exist', async () => {
      await api()
        .delete(`/api/v1/story/${missingId}`)
        .set('Authorization', auth)
        .expect(404);
    });
  });

  describe('PUT /api/v1/story/:id/file', () => {
    const upload = (id: string, content: Buffer, contentType = 'text/plain') =>
      api()
        .put(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .attach('file', content, { filename: 'draft.txt', contentType });

    it('stores the file and sets draftUrl', async () => {
      const id = await createStory();

      const res = await upload(id, Buffer.from('Once upon a time...')).expect(
        200,
      );

      expect(res.body.message).toBe('Story file uploaded');
      expect(res.body.data.draftUrl).toBe(
        `https://fake.blob.local/stories/drafts/${id}.txt`,
      );
      expect(testApp.storage.files.get(`drafts/${id}.txt`)?.toString()).toBe(
        'Once upon a time...',
      );
    });

    it('replaces an earlier file', async () => {
      const id = await createStory();
      await upload(id, Buffer.from('First draft')).expect(200);

      await upload(id, Buffer.from('Second draft')).expect(200);

      expect(testApp.storage.files.size).toBe(1);
      expect(testApp.storage.files.get(`drafts/${id}.txt`)?.toString()).toBe(
        'Second draft',
      );
    });

    it('rejects a request with no file', async () => {
      const id = await createStory();

      const res = await api()
        .put(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .expect(400);

      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: 'file' }),
      ]);
    });

    it('rejects a file that is not plain text', async () => {
      const id = await createStory();

      await upload(id, Buffer.from('fake image'), 'image/png').expect(400);

      expect(testApp.storage.files.size).toBe(0);
    });

    it('rejects a file larger than 10 MB', async () => {
      const id = await createStory();

      await upload(id, Buffer.alloc(10 * 1024 * 1024 + 1, 'a')).expect(413);

      expect(testApp.storage.files.size).toBe(0);
    });

    it('returns 404 and stores nothing for a story that does not exist', async () => {
      await upload(missingId, Buffer.from('Once upon a time...')).expect(404);

      expect(testApp.storage.files.size).toBe(0);
    });
  });

  describe('POST /api/v1/story/:id/asset', () => {
    const uploadAsset = (
      id: string,
      content: Buffer,
      contentType = 'image/png',
      filename = 'image.png',
    ) =>
      api()
        .post(`/api/v1/story/${id}/asset`)
        .set('Authorization', auth)
        .attach('file', content, { filename, contentType });

    it.each([
      ['png', png, 'image/png', 'png'],
      ['jpeg', jpeg, 'image/jpeg', 'jpg'],
      ['webp', webp, 'image/webp', 'webp'],
    ])(
      'stores a %s and returns its url in the images container',
      async (_label, content, contentType, extension) => {
        const id = await createStory();

        const res = await uploadAsset(id, content, contentType).expect(201);

        expect(res.body.message).toBe('Asset uploaded');
        const { url } = res.body.data as { url: string };
        expect(url).toMatch(
          new RegExp(
            `^https://fake\\.blob\\.local/images/${id}/[0-9a-f-]{36}\\.${extension}$`,
          ),
        );
        const name = url.replace('https://fake.blob.local/images/', '');
        expect(testApp.storage.files.get(name)).toEqual(content);
      },
    );

    it('keeps every upload as its own asset', async () => {
      const id = await createStory();

      const first = await uploadAsset(id, png).expect(201);
      const second = await uploadAsset(id, png).expect(201);

      expect(first.body.data.url).not.toBe(second.body.data.url);
      expect(testApp.storage.files.size).toBe(2);
    });

    it('does not send the list of assets back with the story', async () => {
      const id = await createStory();
      await uploadAsset(id, png).expect(201);

      const res = await api()
        .get(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .expect(200);

      expect(res.body.data).not.toHaveProperty('assets');
    });

    it('rejects a request with no file', async () => {
      const id = await createStory();

      const res = await api()
        .post(`/api/v1/story/${id}/asset`)
        .set('Authorization', auth)
        .expect(400);

      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: 'file' }),
      ]);
    });

    it.each([
      ['a text file', Buffer.from('Once upon a time'), 'text/plain'],
      [
        'an html file labelled as image/png',
        Buffer.from('<html><script>alert(1)</script></html>'),
        'image/png',
      ],
    ])(
      'rejects %s and stores nothing',
      async (_label, content, contentType) => {
        const id = await createStory();

        const res = await uploadAsset(id, content, contentType).expect(400);

        expect(res.body.errors).toEqual([
          expect.objectContaining({ field: 'file' }),
        ]);
        expect(testApp.storage.files.size).toBe(0);
      },
    );

    it('rejects an image larger than 5 MB', async () => {
      const id = await createStory();
      const big = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]);

      await uploadAsset(id, big).expect(413);

      expect(testApp.storage.files.size).toBe(0);
    });

    it('returns 404 and stores nothing for a story that does not exist', async () => {
      await uploadAsset(missingId, png).expect(404);

      expect(testApp.storage.files.size).toBe(0);
    });
  });

  describe('DELETE /api/v1/story/:id/asset', () => {
    // uploads a png to the story and returns its url
    const uploadPng = async (id: string) => {
      const res = await api()
        .post(`/api/v1/story/${id}/asset`)
        .set('Authorization', auth)
        .attach('file', png, {
          filename: 'image.png',
          contentType: 'image/png',
        })
        .expect(201);
      return res.body.data.url as string;
    };
    const deleteAsset = (id: string, url?: string) =>
      api()
        .delete(`/api/v1/story/${id}/asset`)
        .set('Authorization', auth)
        .query(url === undefined ? {} : { url });

    it('deletes the image', async () => {
      const id = await createStory();
      const url = await uploadPng(id);

      const res = await deleteAsset(id, url).expect(200);

      expect(res.body).toEqual({
        success: true,
        message: 'Asset deleted',
        data: null,
      });
      expect(testApp.storage.files.size).toBe(0);
      // it's gone, so deleting it again finds nothing
      await deleteAsset(id, url).expect(404);
    });

    it("keeps the story's other images", async () => {
      const id = await createStory();
      const first = await uploadPng(id);
      const second = await uploadPng(id);

      await deleteAsset(id, first).expect(200);

      const name = second.replace('https://fake.blob.local/images/', '');
      expect([...testApp.storage.files.keys()]).toEqual([name]);
    });

    it("returns 404 and keeps the file for another story's image", async () => {
      const id = await createStory();
      const otherId = await createStory('Another Story');
      const url = await uploadPng(otherId);

      const res = await deleteAsset(id, url).expect(404);

      expect(res.body).toEqual({ success: false, message: 'Asset not found' });
      expect(testApp.storage.files.size).toBe(1);
    });

    it('returns 404 for a url that is not an asset', async () => {
      const id = await createStory();

      await deleteAsset(
        id,
        `https://fake.blob.local/stories/drafts/${id}.txt`,
      ).expect(404);
    });

    it.each([
      ['a missing url', undefined],
      ['something that is not a url', 'cover.png'],
    ])('rejects %s with a field error', async (_label, url) => {
      const id = await createStory();

      const res = await deleteAsset(id, url).expect(400);

      expect(res.body.errors).toEqual([
        expect.objectContaining({ field: 'url' }),
      ]);
    });

    it('returns 404 for a story that does not exist', async () => {
      await deleteAsset(
        missingId,
        `https://fake.blob.local/images/${missingId}/x.png`,
      ).expect(404);
    });
  });

  describe('GET /api/v1/story/:id/file', () => {
    it('sends the file as plain text, not wrapped in JSON', async () => {
      const id = await createStory();
      await api()
        .put(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .attach('file', Buffer.from('Once upon a time...'), {
          filename: 'draft.txt',
          contentType: 'text/plain',
        })
        .expect(200);

      const res = await api()
        .get(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .expect(200);

      expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="story-${id}.txt"`,
      );
      expect(res.text).toBe('Once upon a time...');
    });

    it('returns 404 when the story has no file yet', async () => {
      const id = await createStory();

      const res = await api()
        .get(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .expect(404);

      expect(res.body).toEqual({
        success: false,
        message: 'This story has no file yet',
      });
    });

    it('returns 404 for a story that does not exist', async () => {
      await api()
        .get(`/api/v1/story/${missingId}/file`)
        .set('Authorization', auth)
        .expect(404);
    });

    it('is only for the author, even when the story is published', async () => {
      const id = await createStory();
      const { auth: graceAuth } = await signUpAndLogin(testApp, 'grace');
      await api()
        .put(`/api/v1/story/${id}/file`)
        .set('Authorization', auth)
        .attach('file', Buffer.from('Once upon a time...'), {
          filename: 'draft.txt',
          contentType: 'text/plain',
        })
        .expect(200);
      await api()
        .patch(`/api/v1/story/${id}`)
        .set('Authorization', auth)
        .send({ status: 'published' })
        .expect(200);

      await api().get(`/api/v1/story/${id}/file`).expect(401);
      const res = await api()
        .get(`/api/v1/story/${id}/file`)
        .set('Authorization', graceAuth)
        .expect(403);

      expect(res.body).toEqual({
        success: false,
        message: "Only the author can download this story's file",
      });
    });
  });

  // every route that changes a story is for its author only
  describe('when someone other than the author tries to change a story', () => {
    let storyId: string;
    let graceAuth: string;

    beforeEach(async () => {
      storyId = await createStory();
      ({ auth: graceAuth } = await signUpAndLogin(testApp, 'grace'));
    });

    // returns each write request on the story, without its auth header yet
    const writes = () => ({
      'PATCH /story/:id': api()
        .patch(`/api/v1/story/${storyId}`)
        .send({ title: 'Stolen' }),
      'DELETE /story/:id': api().delete(`/api/v1/story/${storyId}`),
      'PUT /story/:id/file': api()
        .put(`/api/v1/story/${storyId}/file`)
        .attach('file', Buffer.from('Not mine'), {
          filename: 'draft.txt',
          contentType: 'text/plain',
        }),
      'POST /story/:id/asset': api()
        .post(`/api/v1/story/${storyId}/asset`)
        .attach('file', png, {
          filename: 'mine.png',
          contentType: 'image/png',
        }),
      'DELETE /story/:id/asset': api()
        .delete(`/api/v1/story/${storyId}/asset`)
        .query({ url: `https://fake.blob.local/images/${storyId}/x.png` }),
    });
    const routes = [
      'PATCH /story/:id',
      'DELETE /story/:id',
      'PUT /story/:id/file',
      'POST /story/:id/asset',
      'DELETE /story/:id/asset',
    ] as const;

    it.each(routes)('%s rejects another user with a 403', async (route) => {
      const res = await writes()
        [route].set('Authorization', graceAuth)
        .expect(403);

      expect(res.body).toEqual({
        success: false,
        message: 'Only the author can change this story',
      });
    });

    it.each(routes)(
      '%s rejects a request that is not logged in with a 401',
      async (route) => {
        await writes()[route].expect(401);
      },
    );

    it("does not let them delete the author's image with its real url", async () => {
      const upload = await api()
        .post(`/api/v1/story/${storyId}/asset`)
        .set('Authorization', auth)
        .attach('file', png, {
          filename: 'cover.png',
          contentType: 'image/png',
        })
        .expect(201);

      await api()
        .delete(`/api/v1/story/${storyId}/asset`)
        .set('Authorization', graceAuth)
        .query({ url: upload.body.data.url as string })
        .expect(403);

      expect(testApp.storage.files.size).toBe(1);
    });

    it('leaves the story, its file and its images untouched', async () => {
      for (const route of routes) {
        await writes()[route].set('Authorization', graceAuth);
      }

      const res = await api()
        .get(`/api/v1/story/${storyId}`)
        .set('Authorization', auth)
        .expect(200);
      expect(res.body.data).toMatchObject({
        title: 'The Lighthouse Keeper',
        draftUrl: null,
      });
      expect(testApp.storage.files.size).toBe(0);
    });

    it('still lets anyone read the story once it is published', async () => {
      await publish(storyId);

      await api().get(`/api/v1/story/${storyId}`).expect(200);
      await api().get('/api/v1/story').expect(200);
    });
  });
});
