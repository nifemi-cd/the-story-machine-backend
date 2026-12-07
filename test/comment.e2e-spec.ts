import request from 'supertest';
import { Types } from 'mongoose';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Comment } from '../src/comment/entities/comment.entity.js';
import { createTestApp, type TestApp } from './support/test-app.js';
import { signUpAndLogin, type LoggedInUser } from './support/auth.js';

describe('Comments (e2e)', () => {
  let testApp: TestApp;
  // Ada wrote the story, Bob reads it and comments
  let ada: LoggedInUser;
  let bob: LoggedInUser;
  let storyId: string;
  const api = () => request(testApp.app.getHttpServer());
  const missingId = new Types.ObjectId().toString();
  const commentsUrl = (id = storyId) => `/api/v1/story/${id}/comment`;

  async function setStatus(status: string, id = storyId) {
    await api()
      .patch(`/api/v1/story/${id}`)
      .set('Authorization', ada.auth)
      .send({ status })
      .expect(200);
  }

  // returns the id of a new draft by Ada
  async function createDraft() {
    const res = await api()
      .post('/api/v1/story')
      .set('Authorization', ada.auth)
      .send({ title: 'The Lighthouse Keeper' })
      .expect(201);
    return res.body.data._id as string;
  }

  const post = (body: object, user = bob, id = storyId) =>
    api().post(commentsUrl(id)).set('Authorization', user.auth).send(body);

  const edit = (commentId: string, body: object, user = bob, id = storyId) =>
    api()
      .patch(`${commentsUrl(id)}/${commentId}`)
      .set('Authorization', user.auth)
      .send(body);

  // returns the id of a new comment by Bob
  async function createComment(text = 'Loved it') {
    const res = await post({ text }).expect(201);
    return res.body.data._id as string;
  }

  // the same rules apply to posting and editing
  const badBodies: [string, object][] = [
    ['missing text', {}],
    ['empty text', { text: '' }],
    ['text that is only spaces', { text: '   ' }],
    ['text that is not a string', { text: 5 }],
    ['text over 1000 characters', { text: 'a'.repeat(1001) }],
  ];

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  beforeEach(async () => {
    await testApp.clearDatabase();
    ada = await signUpAndLogin(testApp);
    bob = await signUpAndLogin(testApp, 'bob_reads');
    storyId = await createDraft();
    await setStatus('published');
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('POST /api/v1/story/:storyId/comment', () => {
    it('posts a trimmed comment as the logged in user', async () => {
      const res = await post({ text: '  Loved the ending!  ' }).expect(201);

      expect(res.body).toEqual({
        success: true,
        message: 'Comment posted',
        data: {
          _id: expect.any(String),
          storyId,
          authorId: bob.id,
          author: { displayName: 'bob_reads' },
          text: 'Loved the ending!',
          editedAt: null,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        },
      });
    });

    it("adds to the story's commentCount without changing its updatedAt", async () => {
      const before = await api().get(`/api/v1/story/${storyId}`).expect(200);

      await createComment();
      await createComment();

      const after = await api().get(`/api/v1/story/${storyId}`).expect(200);
      expect(after.body.data.commentCount).toBe(2);
      expect(after.body.data.updatedAt).toBe(before.body.data.updatedAt);
    });

    it('needs a login', async () => {
      await api().post(commentsUrl()).send({ text: 'Hi' }).expect(401);
    });

    it('rejects a comment on a draft, even from its author', async () => {
      const draftId = await createDraft();

      await post({ text: 'Hi' }, bob, draftId).expect(403);
      await post({ text: 'Hi' }, ada, draftId).expect(403);
    });

    it.each(badBodies)('rejects %s', async (_label, body) => {
      const res = await post(body).expect(400);

      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'text' }),
      );
    });

    it('accepts 1000 characters, counting an emoji as one', async () => {
      await post({ text: 'a'.repeat(1000) }).expect(201);
      await post({ text: '😀'.repeat(1000) }).expect(201);
    });

    it('rejects fields the client is not allowed to set', async () => {
      await post({ text: 'Hi', authorId: ada.id }).expect(400);
    });

    it('rejects an invalid storyId and a story that does not exist', async () => {
      await post({ text: 'Hi' }, bob, '123').expect(400);
      await post({ text: 'Hi' }, bob, missingId).expect(404);
    });
  });

  describe('GET /api/v1/story/:storyId/comment', () => {
    it('lists comments newest first, a page at a time, without a login', async () => {
      await createComment('one');
      await createComment('two');
      await createComment('three');

      const first = await api()
        .get(`${commentsUrl()}?page=1&limit=2`)
        .expect(200);
      const second = await api()
        .get(`${commentsUrl()}?page=2&limit=2`)
        .expect(200);

      const texts = (res: request.Response) =>
        res.body.data.map((c: { text: string }) => c.text);
      expect(texts(first)).toEqual(['three', 'two']);
      expect(texts(second)).toEqual(['one']);
      expect(first.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
      expect(first.body.data[0].author).toEqual({ displayName: 'bob_reads' });
    });

    it("leaves out other stories' comments", async () => {
      await createComment();
      const otherId = await createDraft();
      await setStatus('published', otherId);

      const res = await api().get(commentsUrl(otherId)).expect(200);

      expect(res.body.data).toEqual([]);
      expect(res.body.meta.total).toBe(0);
    });

    it('hides the comments when the story goes back to draft', async () => {
      await createComment();
      await setStatus('draft');

      await api().get(commentsUrl()).expect(403);
    });

    it('rejects an invalid page and a story that does not exist', async () => {
      await api().get(`${commentsUrl()}?page=0`).expect(400);
      await api().get(commentsUrl(missingId)).expect(404);
    });
  });

  describe('PATCH /api/v1/story/:storyId/comment/:commentId', () => {
    it('changes the text, sets editedAt and returns the comment', async () => {
      const id = await createComment();

      const res = await edit(id, { text: ' Even better twice ' }).expect(200);

      expect(res.body).toMatchObject({
        success: true,
        message: 'Comment updated',
        data: {
          _id: id,
          authorId: bob.id,
          author: { displayName: 'bob_reads' },
          text: 'Even better twice',
          editedAt: expect.any(String),
        },
      });
      const list = await api().get(commentsUrl()).expect(200);
      expect(list.body.data).toEqual([res.body.data]);
    });

    it('needs a login', async () => {
      const id = await createComment();

      await api()
        .patch(`${commentsUrl()}/${id}`)
        .send({ text: 'Hi' })
        .expect(401);
    });

    it("rejects anyone else, including the story's author", async () => {
      const id = await createComment('Loved it');

      await edit(id, { text: 'Changed' }, ada).expect(403);

      const list = await api().get(commentsUrl()).expect(200);
      expect(list.body.data[0]).toMatchObject({
        text: 'Loved it',
        editedAt: null,
      });
    });

    it('rejects an edit when the story is no longer published', async () => {
      const id = await createComment();
      await setStatus('draft');

      await edit(id, { text: 'Changed' }).expect(403);
    });

    it.each(badBodies)('rejects %s', async (_label, body) => {
      const id = await createComment();

      await edit(id, body).expect(400);
    });

    it('returns 404 for a comment that is missing or on another story', async () => {
      const id = await createComment();
      const otherId = await createDraft();
      await setStatus('published', otherId);

      await edit(missingId, { text: 'Hi' }).expect(404);
      await edit(id, { text: 'Hi' }, bob, otherId).expect(404);
    });

    it('rejects an invalid commentId', async () => {
      const res = await edit('123', { text: 'Hi' }).expect(400);

      expect(res.body.message).toBe('Invalid commentId');
    });
  });

  describe('DELETE /api/v1/story/:storyId/comment/:commentId', () => {
    const remove = (commentId: string, user = bob, id = storyId) =>
      api()
        .delete(`${commentsUrl(id)}/${commentId}`)
        .set('Authorization', user.auth);

    it("deletes only that comment and lowers the story's commentCount", async () => {
      const id = await createComment('one');
      const keptId = await createComment('two');

      const res = await remove(id).expect(200);

      expect(res.body).toEqual({
        success: true,
        message: 'Comment deleted',
        data: null,
      });
      const list = await api().get(commentsUrl()).expect(200);
      expect(list.body.data.map((c: { _id: string }) => c._id)).toEqual([
        keptId,
      ]);
      const story = await api().get(`/api/v1/story/${storyId}`).expect(200);
      expect(story.body.data.commentCount).toBe(1);

      // it's already gone
      await remove(id).expect(404);
    });

    it('needs a login', async () => {
      const id = await createComment();

      await api().delete(`${commentsUrl()}/${id}`).expect(401);
    });

    it("rejects anyone else, including the story's author", async () => {
      const id = await createComment();

      await remove(id, ada).expect(403);

      const list = await api().get(commentsUrl()).expect(200);
      expect(list.body.data).toHaveLength(1);
    });

    it('rejects a delete when the story is no longer published', async () => {
      const id = await createComment();
      await setStatus('draft');

      await remove(id).expect(403);
    });

    it('returns 404 for a comment that is missing or on another story', async () => {
      const id = await createComment();
      const otherId = await createDraft();
      await setStatus('published', otherId);

      await remove(missingId).expect(404);
      await remove(id, bob, otherId).expect(404);
    });

    it('rejects an invalid commentId', async () => {
      await remove('123').expect(400);
    });
  });

  it("deletes a story's comments along with the story", async () => {
    await createComment();
    const comments = testApp.app.get<Model<Comment>>(
      getModelToken(Comment.name),
      { strict: false },
    );
    expect(await comments.countDocuments()).toBe(1);

    await api()
      .delete(`/api/v1/story/${storyId}`)
      .set('Authorization', ada.auth)
      .expect(200);

    expect(await comments.countDocuments()).toBe(0);
  });
});
