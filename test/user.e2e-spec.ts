import request from 'supertest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { User } from '../src/user/entities/user.entity.js';
import { UserRole } from '../src/user/enums/user-role.enum.js';
import { createTestApp, type TestApp } from './support/test-app.js';

describe('Users (e2e)', () => {
  let testApp: TestApp;
  const api = () => request(testApp.app.getHttpServer());
  const missingId = new Types.ObjectId().toString();
  const ada = {
    email: 'ada@example.com',
    username: 'ada_writes',
    password: 'Story!Time2026',
  };

  async function createUser(fields: Partial<typeof ada> = {}) {
    const res = await api()
      .post('/api/v1/user')
      .send({ ...ada, ...fields })
      .expect(201);
    return res.body.data._id as string;
  }

  // logs in and returns the "Bearer <token>" header for this user
  // get the header before starting the request it's for, awaiting it inside
  // a supertest chain makes supertest lose its server
  async function authHeader(email = ada.email, password = ada.password) {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return `Bearer ${res.body.data.accessToken as string}`;
  }

  // makes an admin and returns their auth header
  // the API never lets anyone become admin, so this sets the role in the db
  async function adminHeader() {
    const email = 'admin@example.com';
    await createUser({ email, username: 'the_admin' });
    await testApp.app
      .get<Model<User>>(getModelToken(User.name))
      .updateOne({ email }, { roles: [UserRole.User, UserRole.Admin] });
    return authHeader(email);
  }

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  beforeEach(async () => {
    await testApp.clearDatabase();
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('POST /api/v1/user', () => {
    it('sends one welcome email, and none for a rejected sign up', async () => {
      await api().post('/api/v1/user').send(ada).expect(201);
      await api().post('/api/v1/user').send(ada).expect(409);

      expect(testApp.mail.sent).toEqual([
        expect.objectContaining({
          to: ada.email,
          subject: 'Welcome to The Story Machine',
        }),
      ]);
    });

    it('registers a user without ever returning the password', async () => {
      const res = await api()
        .post('/api/v1/user')
        .send({ ...ada, email: '  Ada@Example.COM ' })
        .expect(201);

      expect(res.body).toMatchObject({
        success: true,
        message: 'User created',
        data: {
          email: 'ada@example.com',
          username: 'ada_writes',
          displayName: 'ada_writes',
        },
      });
      expect(res.body.data).not.toHaveProperty('password');
      expect(res.body.data).not.toHaveProperty('passwordHash');
    });

    it('rejects a weak password with a field error', async () => {
      const res = await api()
        .post('/api/v1/user')
        .send({ ...ada, password: 'password' })
        .expect(400);

      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'password' }),
      );
    });

    it('rejects fields that are not in the DTO, such as roles', async () => {
      const res = await api()
        .post('/api/v1/user')
        .send({ ...ada, roles: ['admin'] })
        .expect(400);

      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'roles' }),
      );
    });

    it('rejects an email that is already registered', async () => {
      await createUser();

      const res = await api()
        .post('/api/v1/user')
        .send({ ...ada, username: 'someone_else' })
        .expect(409);

      expect(res.body.success).toBe(false);
    });

    it('rejects a username that is taken, ignoring letter case', async () => {
      await createUser();

      await api()
        .post('/api/v1/user')
        .send({ ...ada, email: 'other@example.com', username: 'ADA_WRITES' })
        .expect(409);
    });
  });

  describe('GET /api/v1/user', () => {
    it('lists users newest first with pagination meta', async () => {
      // the admin is made first so they're the oldest user
      const admin = await adminHeader();
      await createUser();
      await createUser({ email: 'grace@example.com', username: 'grace' });

      const res = await api()
        .get('/api/v1/user?limit=1')
        .set('Authorization', admin)
        .expect(200);

      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].username).toBe('grace');
      expect(res.body.data[0]).not.toHaveProperty('passwordHash');
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 1,
        total: 3,
        totalPages: 3,
      });
    });

    it('rejects a page size over the maximum', async () => {
      const admin = await adminHeader();

      const res = await api()
        .get('/api/v1/user?limit=101')
        .set('Authorization', admin)
        .expect(400);

      expect(res.body.errors).toContainEqual(
        expect.objectContaining({ field: 'limit' }),
      );
    });

    it('rejects a request that is not logged in with a 401', async () => {
      await api().get('/api/v1/user').expect(401);
    });

    it('rejects a user who is not an admin with a 403', async () => {
      await createUser();
      const reader = await authHeader();

      const res = await api()
        .get('/api/v1/user')
        .set('Authorization', reader)
        .expect(403);

      expect(res.body).toEqual({
        success: false,
        message: 'You do not have permission to do this',
      });
    });
  });

  describe('GET /api/v1/user/:id', () => {
    it('gives an admin the full user', async () => {
      const admin = await adminHeader();
      const id = await createUser();

      const res = await api()
        .get(`/api/v1/user/${id}`)
        .set('Authorization', admin)
        .expect(200);

      expect(res.body.data).toMatchObject({
        _id: id,
        username: 'ada_writes',
        email: 'ada@example.com',
        roles: ['user'],
      });
      expect(res.body.data).not.toHaveProperty('passwordHash');
    });

    it('rejects an id that is not 24-character hex', async () => {
      const admin = await adminHeader();

      await api()
        .get('/api/v1/user/123')
        .set('Authorization', admin)
        .expect(400);
    });

    it('returns 404 for a user that does not exist', async () => {
      const admin = await adminHeader();

      const res = await api()
        .get(`/api/v1/user/${missingId}`)
        .set('Authorization', admin)
        .expect(404);

      expect(res.body).toEqual({ success: false, message: 'User not found' });
    });

    it('rejects a request that is not logged in with a 401', async () => {
      const id = await createUser();

      await api().get(`/api/v1/user/${id}`).expect(401);
    });

    it('rejects a user who is not an admin with a 403, even for themselves', async () => {
      const id = await createUser();
      const reader = await authHeader();

      await api()
        .get(`/api/v1/user/${id}`)
        .set('Authorization', reader)
        .expect(403);
    });
  });

  describe('GET /api/v1/user/:id/profile', () => {
    // fields that should never show up on a public profile
    const privateFields = ['email', 'roles', 'updatedAt', 'passwordHash'];

    it('returns only the public fields without needing a login', async () => {
      const id = await createUser();

      const res = await api().get(`/api/v1/user/${id}/profile`).expect(200);

      expect(res.body.message).toBe('Profile fetched');
      expect(res.body.data).toEqual({
        _id: id,
        username: 'ada_writes',
        displayName: 'ada_writes',
        bio: '',
        profileUrl: '',
        followerCount: 0,
        followingCount: 0,
        createdAt: expect.any(String),
      });
    });

    it('still only returns the public fields when an admin asks', async () => {
      const id = await createUser();
      const admin = await adminHeader();

      const res = await api()
        .get(`/api/v1/user/${id}/profile`)
        .set('Authorization', admin)
        .expect(200);

      for (const field of privateFields) {
        expect(res.body.data).not.toHaveProperty(field);
      }
    });

    it('rejects an id that is not 24-character hex', async () => {
      await api().get('/api/v1/user/123/profile').expect(400);
    });

    it('returns 404 for a user that does not exist', async () => {
      const res = await api()
        .get(`/api/v1/user/${missingId}/profile`)
        .expect(404);

      expect(res.body).toEqual({ success: false, message: 'User not found' });
    });
  });

  describe('PATCH /api/v1/user', () => {
    it("updates only the fields sent on the logged in user's own profile", async () => {
      const id = await createUser();
      const own = await authHeader();

      const res = await api()
        .patch('/api/v1/user')
        .set('Authorization', own)
        .send({ bio: 'I read mysteries.' })
        .expect(200);

      expect(res.body.data).toMatchObject({
        _id: id,
        username: 'ada_writes',
        bio: 'I read mysteries.',
      });
    });

    it('only ever changes the logged in user', async () => {
      const graceId = await createUser({
        email: 'grace@example.com',
        username: 'grace',
      });
      await createUser();
      const own = await authHeader();
      const admin = await adminHeader();

      await api()
        .patch('/api/v1/user')
        .set('Authorization', own)
        .send({ bio: 'Changed' })
        .expect(200);

      const grace = await api()
        .get(`/api/v1/user/${graceId}`)
        .set('Authorization', admin)
        .expect(200);
      expect(grace.body.data.bio).toBe('');
    });

    it.each(['email', 'password'])(
      'does not allow changing %s',
      async (field) => {
        await createUser();
        const own = await authHeader();

        const res = await api()
          .patch('/api/v1/user')
          .set('Authorization', own)
          .send({ [field]: 'New!Value2026' })
          .expect(400);

        expect(res.body.errors).toContainEqual(
          expect.objectContaining({ field }),
        );
      },
    );

    it('rejects a username that belongs to another user', async () => {
      await createUser({ email: 'grace@example.com', username: 'grace' });
      await createUser();
      const own = await authHeader();

      await api()
        .patch('/api/v1/user')
        .set('Authorization', own)
        .send({ username: 'grace' })
        .expect(409);
    });

    it('rejects a request that is not logged in with a 401', async () => {
      await api().patch('/api/v1/user').send({ bio: 'Nobody' }).expect(401);
    });
  });

  describe('PATCH /api/v1/user/:id', () => {
    it("lets an admin update any user's profile", async () => {
      const id = await createUser();
      const admin = await adminHeader();

      const res = await api()
        .patch(`/api/v1/user/${id}`)
        .set('Authorization', admin)
        .send({ bio: 'Edited by an admin.' })
        .expect(200);

      expect(res.body.data).toMatchObject({
        _id: id,
        bio: 'Edited by an admin.',
      });
    });

    it('rejects a user who is not an admin with a 403, even for themselves', async () => {
      const id = await createUser();
      const own = await authHeader();

      await api()
        .patch(`/api/v1/user/${id}`)
        .set('Authorization', own)
        .send({ bio: 'Sneaky' })
        .expect(403);
    });

    it('rejects a request that is not logged in with a 401', async () => {
      const id = await createUser();

      await api()
        .patch(`/api/v1/user/${id}`)
        .send({ bio: 'Sneaky' })
        .expect(401);
    });

    it('returns 404 for a user that does not exist', async () => {
      const admin = await adminHeader();

      await api()
        .patch(`/api/v1/user/${missingId}`)
        .set('Authorization', admin)
        .send({ bio: 'Nobody' })
        .expect(404);
    });
  });
});
