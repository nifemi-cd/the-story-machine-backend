import request from 'supertest';
import { Types, type Model } from 'mongoose';
import { getModelToken } from '@nestjs/mongoose';
import { createTestApp, type TestApp } from './support/test-app.js';
import { signUpAndLogin, type LoggedInUser } from './support/auth.js';
import { Draft } from '../src/story/entities/draft.entity.js';
import { Story } from '../src/story/entities/story.entity.js';

// Changes to a published story (and its chapters) are kept as unpublished
// changes until the author publishes again, so readers never see half
// finished edits. Ada writes the story, Grace reads it.
describe('Unpublished changes to a published story (e2e)', () => {
  let testApp: TestApp;
  let ada: LoggedInUser;
  let grace: LoggedInUser;
  let storyId: string;
  let chapterId: string;
  const api = () => request(testApp.app.getHttpServer());
  const storyUrl = () => `/api/v1/story/${storyId}`;
  const chaptersUrl = () => `${storyUrl()}/chapter`;
  const drafts = () => testApp.app.get<Model<Draft>>(getModelToken(Draft.name));

  // a one line script where this character says this
  const scriptSaying = (name: string, text: string) => ({
    flags: {},
    variables: [],
    lines: [
      {
        line_id: 0,
        dialogue: {
          name,
          portrait: 'default',
          text: { words: text.split(' ') },
          text_color: null,
        },
      },
      { line_id: 1, end: true },
    ],
  });
  const characters = (...names: string[]) => names.map((name) => ({ name }));

  // returns the request as Ada, Grace or someone not logged in
  const as = (user: LoggedInUser | null, url: string) =>
    user ? api().get(url).set('Authorization', user.auth) : api().get(url);

  const patchStory = (body: object, user = ada) =>
    api().patch(storyUrl()).set('Authorization', user.auth).send(body);

  const publish = () => patchStory({ status: 'published' });

  // what the given user sees of the story and its first chapter
  async function seenBy(user: LoggedInUser | null) {
    const story = await as(user, storyUrl()).expect(200);
    const chapters = await as(user, chaptersUrl()).expect(200);
    const chapter = await as(user, `${chaptersUrl()}/${chapterId}`).expect(200);
    return {
      story: story.body.data,
      chapterNames: chapters.body.data.map(
        (c: { chapter_name: string }) => c.chapter_name,
      ),
      firstLine: chapter.body.data.story.lines[0].dialogue as {
        name: string;
        text: { words: string[] };
      },
    };
  }

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  // Ada's published story: Dave and Cindy, one chapter where Cindy talks
  beforeEach(async () => {
    await testApp.clearDatabase();
    ada = await signUpAndLogin(testApp);
    grace = await signUpAndLogin(testApp, 'grace');
    const story = await api()
      .post('/api/v1/story')
      .set('Authorization', ada.auth)
      .send({
        title: 'The Lion at the Door',
        characters: characters('Dave', 'Cindy'),
      })
      .expect(201);
    storyId = story.body.data._id;
    const chapter = await api()
      .post(chaptersUrl())
      .set('Authorization', ada.auth)
      .send({
        chapter_name: 'Chapter 1',
        story: scriptSaying('Cindy', 'Did you hear that?'),
      })
      .expect(201);
    chapterId = chapter.body.data.chapter_id;
    await publish().expect(200);
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('Save Draft (PATCH /story/:id)', () => {
    it('keeps the change from readers and shows it to the author', async () => {
      const res = await patchStory({
        title: 'The Lion Returns',
        description: 'New blurb',
      }).expect(200);

      // the response is what Ada sees
      expect(res.body.data).toMatchObject({
        title: 'The Lion Returns',
        status: 'published',
        hasPendingChanges: true,
      });
      for (const reader of [grace, null]) {
        const { story } = await seenBy(reader);
        expect(story).toMatchObject({
          title: 'The Lion at the Door',
          description: '',
        });
        // readers aren't told there are unpublished changes
        expect(story).not.toHaveProperty('hasPendingChanges');
      }
      const { story } = await seenBy(ada);
      expect(story).toMatchObject({
        title: 'The Lion Returns',
        description: 'New blurb',
        hasPendingChanges: true,
      });
    });

    it('keeps earlier unpublished changes when only some fields are sent', async () => {
      await patchStory({ title: 'The Lion Returns' }).expect(200);
      await patchStory({ description: 'New blurb' }).expect(200);

      const { story } = await seenBy(ada);
      expect(story).toMatchObject({
        title: 'The Lion Returns',
        description: 'New blurb',
      });
    });

    it('still checks the fields', async () => {
      await patchStory({ title: '' }).expect(400);

      const { story } = await seenBy(ada);
      expect(story.hasPendingChanges).toBe(false);
    });
  });

  describe('chapter changes', () => {
    it('keeps a script change from readers and shows it to the author', async () => {
      await api()
        .put(`${chaptersUrl()}/${chapterId}/script`)
        .set('Authorization', ada.auth)
        .send(scriptSaying('Dave', 'It was the wind.'))
        .expect(200);

      expect((await seenBy(grace)).firstLine.name).toBe('Cindy');
      expect((await seenBy(null)).firstLine.name).toBe('Cindy');
      const mine = await seenBy(ada);
      expect(mine.firstLine.name).toBe('Dave');
      expect(mine.story.hasPendingChanges).toBe(true);
    });

    it('keeps adding, renaming and deleting chapters from readers', async () => {
      const added = await api()
        .post(chaptersUrl())
        .set('Authorization', ada.auth)
        .send({ chapter_name: 'Chapter 2' })
        .expect(201);
      await api()
        .patch(`${chaptersUrl()}/${chapterId}`)
        .set('Authorization', ada.auth)
        .send({ chapter_name: 'The Door' })
        .expect(200);

      expect((await seenBy(grace)).chapterNames).toEqual(['Chapter 1']);
      expect((await seenBy(ada)).chapterNames).toEqual([
        'The Door',
        'Chapter 2',
      ]);

      await api()
        .delete(`${chaptersUrl()}/${added.body.data.chapter_id as string}`)
        .set('Authorization', ada.auth)
        .expect(200);

      expect((await seenBy(ada)).chapterNames).toEqual(['The Door']);
      expect((await seenBy(grace)).chapterNames).toEqual(['Chapter 1']);
    });

    it('checks a script against the unpublished characters', async () => {
      await patchStory({ characters: characters('Dave', 'Clara') }).expect(200);

      // Clara is only in the draft so far, Cindy is only live
      await api()
        .put(`${chaptersUrl()}/${chapterId}/script`)
        .set('Authorization', ada.auth)
        .send(scriptSaying('Clara', 'Did you hear that?'))
        .expect(200);
      await api()
        .put(`${chaptersUrl()}/${chapterId}/script`)
        .set('Authorization', ada.auth)
        .send(scriptSaying('Cindy', 'Did you hear that?'))
        .expect(400);
    });

    it('returns 404 for a chapter that does not exist without leaving a draft', async () => {
      const missingId = new Types.ObjectId().toString();

      await api()
        .patch(`${chaptersUrl()}/${missingId}`)
        .set('Authorization', ada.auth)
        .send({ chapter_name: 'Nope' })
        .expect(404);

      expect((await seenBy(ada)).story.hasPendingChanges).toBe(false);
      expect(await drafts().countDocuments()).toBe(0);
    });

    it('does not make a draft for a rename with nothing to change', async () => {
      const res = await api()
        .patch(`${chaptersUrl()}/${chapterId}`)
        .set('Authorization', ada.auth)
        .send({})
        .expect(200);

      expect(res.body.data.chapter_name).toBe('Chapter 1');
      expect(await drafts().countDocuments()).toBe(0);
    });

    it("returns 404 to the author for a chapter that isn't in their draft", async () => {
      await patchStory({ title: 'The Lion Returns' }).expect(200);
      const missingId = new Types.ObjectId().toString();

      await as(ada, `${chaptersUrl()}/${missingId}`).expect(404);
    });
  });

  describe('Publish (PATCH status published)', () => {
    it('makes every change live at once and keeps new chapter ids', async () => {
      await patchStory({
        title: 'The Lion Returns',
        characters: characters('Dave', 'Clara'),
      }).expect(200);
      await api()
        .put(`${chaptersUrl()}/${chapterId}/script`)
        .set('Authorization', ada.auth)
        .send(scriptSaying('Clara', 'Did you hear that?'))
        .expect(200);
      const added = await api()
        .post(chaptersUrl())
        .set('Authorization', ada.auth)
        .send({ chapter_name: 'Chapter 2' })
        .expect(201);
      const before = testApp.mail.sent.length;

      const res = await publish().expect(200);

      expect(res.body.data.hasPendingChanges).toBe(false);
      const seen = await seenBy(grace);
      expect(seen.story).toMatchObject({
        title: 'The Lion Returns',
        characters: [{ name: 'Dave' }, { name: 'Clara' }],
        chapterOrder: [
          { chapterId, title: 'Chapter 1' },
          { chapterId: added.body.data.chapter_id, title: 'Chapter 2' },
        ],
      });
      expect(seen.firstLine.name).toBe('Clara');
      // the new chapter can be opened with the id Ada already had
      await as(grace, `${chaptersUrl()}/${added.body.data.chapter_id}`).expect(
        200,
      );
      expect(await drafts().countDocuments()).toBe(0);
      // only the first publish emails the author
      expect(testApp.mail.sent).toHaveLength(before);
    });

    it('deletes chapters that were deleted in the draft', async () => {
      await api()
        .delete(`${chaptersUrl()}/${chapterId}`)
        .set('Authorization', ada.auth)
        .expect(200);

      await publish().expect(200);

      const chapters = await as(grace, chaptersUrl()).expect(200);
      expect(chapters.body.data).toEqual([]);
      await as(grace, `${chaptersUrl()}/${chapterId}`).expect(404);
    });

    it('refuses when a script uses a character the draft removed, changing nothing', async () => {
      await patchStory({
        title: 'The Lion Returns',
        characters: characters('Dave'),
      }).expect(200);

      const res = await publish().expect(400);

      expect(res.body.message).toBe(
        "A chapter's script doesn't match the story's characters or backgrounds",
      );
      expect(res.body.errors).toContainEqual(
        expect.objectContaining({
          field: 'chapters.0.story.lines.0.dialogue.name',
        }),
      );
      // readers still see the live story and Ada still has her changes
      expect((await seenBy(grace)).story.title).toBe('The Lion at the Door');
      expect((await seenBy(ada)).story).toMatchObject({
        title: 'The Lion Returns',
        hasPendingChanges: true,
      });
    });

    it('also checks the characters the first time a story is published', async () => {
      await patchStory({ status: 'draft' }).expect(200);
      await patchStory({ characters: characters('Dave') }).expect(200);

      await publish().expect(400);

      expect((await seenBy(ada)).story.status).toBe('draft');
    });
  });

  describe('DELETE /story/:id/draft', () => {
    it('throws the changes away so the author is back to the live story', async () => {
      await patchStory({ title: 'The Lion Returns' }).expect(200);

      const res = await api()
        .delete(`${storyUrl()}/draft`)
        .set('Authorization', ada.auth)
        .expect(200);

      expect(res.body).toEqual({
        success: true,
        message: 'Unpublished changes discarded',
        data: null,
      });
      expect((await seenBy(ada)).story).toMatchObject({
        title: 'The Lion at the Door',
        hasPendingChanges: false,
      });
    });

    it('returns 404 when there are no unpublished changes', async () => {
      const res = await api()
        .delete(`${storyUrl()}/draft`)
        .set('Authorization', ada.auth)
        .expect(404);

      expect(res.body.message).toBe('This story has no unpublished changes');
    });

    it('is for the author only', async () => {
      await patchStory({ title: 'The Lion Returns' }).expect(200);

      await api().delete(`${storyUrl()}/draft`).expect(401);
      await api()
        .delete(`${storyUrl()}/draft`)
        .set('Authorization', grace.auth)
        .expect(403);
      expect((await seenBy(ada)).story.hasPendingChanges).toBe(true);
    });
  });

  describe('images (POST and DELETE /story/:id/asset)', () => {
    // a png's first bytes, all the upload check looks at
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
    ]);
    const prefix = 'https://fake.blob.local/images/';
    const stories = () =>
      testApp.app.get<Model<Story>>(getModelToken(Story.name));

    // uploads a png as Ada and returns its storage name
    async function upload() {
      const res = await api()
        .post(`${storyUrl()}/asset`)
        .set('Authorization', ada.auth)
        .attach('file', png, { filename: 'a.png', contentType: 'image/png' })
        .expect(201);
      return (res.body.data.url as string).replace(prefix, '');
    }
    const deleteImage = (name: string) =>
      api()
        .delete(`${storyUrl()}/asset`)
        .set('Authorization', ada.auth)
        .query({ url: `${prefix}${name}` });
    const discard = () =>
      api()
        .delete(`${storyUrl()}/draft`)
        .set('Authorization', ada.auth)
        .expect(200);
    const fileExists = (name: string) => testApp.storage.files.has(name);
    const storyAssets = async () =>
      (await stories().findById(storyId).orFail().exec()).assets;

    // an image the live story uses, uploaded before it was published
    async function liveImage() {
      await patchStory({ status: 'draft' }).expect(200);
      const name = await upload();
      await publish().expect(200);
      return name;
    }

    it('keeps a live image the author deletes until the story is published', async () => {
      const name = await liveImage();

      await deleteImage(name).expect(200);

      // readers still see the live story, which uses it
      expect(fileExists(name)).toBe(true);
      expect((await seenBy(ada)).story.hasPendingChanges).toBe(true);

      await publish().expect(200);

      expect(fileExists(name)).toBe(false);
      expect(await storyAssets()).toEqual([]);
    });

    it('keeps a live image the author deleted when the changes are thrown away', async () => {
      const name = await liveImage();
      await deleteImage(name).expect(200);

      await discard();

      expect(fileExists(name)).toBe(true);
      expect(await storyAssets()).toEqual([name]);
      // and it can be deleted again from scratch
      await deleteImage(name).expect(200);
    });

    it('returns 404 when the same live image is deleted twice', async () => {
      const name = await liveImage();
      await deleteImage(name).expect(200);

      const res = await deleteImage(name).expect(404);

      expect(res.body.message).toBe('Asset not found');
    });

    it('keeps an image uploaded while editing when the story is published', async () => {
      const name = await upload();
      expect((await seenBy(ada)).story.hasPendingChanges).toBe(true);

      await publish().expect(200);

      expect(fileExists(name)).toBe(true);
      expect(await storyAssets()).toEqual([name]);
      expect(await drafts().countDocuments()).toBe(0);
    });

    it('deletes an image uploaded while editing when the changes are thrown away', async () => {
      const name = await upload();

      await discard();

      expect(fileExists(name)).toBe(false);
      expect(await storyAssets()).toEqual([]);
    });

    it('deletes an image uploaded and deleted while editing straight away', async () => {
      const name = await upload();

      await deleteImage(name).expect(200);

      expect(fileExists(name)).toBe(false);
      expect(await storyAssets()).toEqual([]);
      // nothing left for publishing to delete
      expect((await drafts().findOne().orFail().exec()).removedAssets).toEqual(
        [],
      );
    });

    it('deletes every image when the story is deleted mid edit', async () => {
      const live = await liveImage();
      await deleteImage(live).expect(200);
      const added = await upload();

      await api().delete(storyUrl()).set('Authorization', ada.auth).expect(200);

      expect(fileExists(live)).toBe(false);
      expect(fileExists(added)).toBe(false);
    });
  });

  it('applies the changes when the story is unpublished', async () => {
    await patchStory({ title: 'The Lion Returns' }).expect(200);

    const res = await patchStory({ status: 'draft' }).expect(200);

    expect(res.body.data).toMatchObject({
      title: 'The Lion Returns',
      status: 'draft',
      publishedAt: null,
      hasPendingChanges: false,
    });
    expect(await drafts().countDocuments()).toBe(0);
  });

  it('deletes the changes when the story is deleted', async () => {
    await patchStory({ title: 'The Lion Returns' }).expect(200);

    await api().delete(storyUrl()).set('Authorization', ada.auth).expect(200);

    expect(await drafts().countDocuments()).toBe(0);
  });

  it("shows hasPendingChanges in the author's own list only", async () => {
    await patchStory({ title: 'The Lion Returns' }).expect(200);
    const url = `/api/v1/story?authorId=${ada.id}`;

    const mine = await as(ada, url).expect(200);
    const theirs = await as(grace, url).expect(200);

    expect(mine.body.data[0]).toMatchObject({
      title: 'The Lion Returns',
      hasPendingChanges: true,
    });
    expect(theirs.body.data[0].title).toBe('The Lion at the Door');
    expect(theirs.body.data[0]).not.toHaveProperty('hasPendingChanges');
  });
});
