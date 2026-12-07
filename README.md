# The Story Machine - Backend

The Story Machine is a community platform for creating, publishing, reading and
discussing interactive stories. Readers shape stories through their choices,
connecting authors and readers around shared storytelling.

## Project overview

The backend is built with NestJS and TypeScript, stores its data in MongoDB and
its files in Azure Blob Storage. All routes are under `/api/v1` and documented
with Swagger at `/api/docs`, which lists every endpoint with what it takes and
returns and lets you try them out. The live API's Swagger page is at
**<https://comp4350-api.proudmoss-9dbb54ec.westus.azurecontainerapps.io/api/docs>**.
It currently provides:

- **Users:** registering, public profiles, and listing and updating users
  (listing every user is for admins only).
- **Auth:** logging in with a JWT, the logged in user (`/auth/me`), and
  forgot and reset password, rate limited per IP address.
- **Stories:** creating, listing, reading, updating, publishing and deleting
  stories. Only a story's author can change it.
- **Story files:** uploading and downloading a story's `.txt` draft, and
  uploading and deleting PNG, JPEG and WebP images for a story, which the
  frontend loads straight from their Azure url.
- **Chapters:** adding, listing, reading, renaming and deleting a story's
  chapters, and saving a chapter's script, returned in the story JSON format.
- **Comments:** posting, listing, editing and deleting comments on published
  stories.
- Helmet security headers, CORS, Pino logging, and one response format for
  every success and error.

## Prerequisites

- Node.js 26 or newer
- npm
- A MongoDB database that runs as a **replica set**, such as MongoDB Atlas
  (the app reads its connection string from `MONGO_URI`). Publishing a story's
  unpublished changes uses a transaction, which MongoDB only allows on a
  replica set, so a plain local `mongod` fails there with "Transaction numbers
  are only allowed on a replica set member". To use a local MongoDB, start it
  as a one node replica set (`mongod --replSet rs0`, then `rs.initiate()` in
  `mongosh`). The tests don't need any of this, they start their own.

## Get started

Install dependencies:

```bash
npm ci
```

Copy `.env.example` to `.env` in the project root and fill in the three
required values. Everything else has a working default:

```dotenv
# copy to .env and fill in. lines without a value are optional

# required
MONGO_URI=<mongodb connection string, e.g. from Atlas (needs a replica set, Atlas is one)>
JWT_SECRET=<long random string>
AZURE_STORAGE_CONNECTION_STRING=<azure storage account connection string>

# server
# the frontend's dev proxy expects the API on 4563
PORT=4563
# frontend urls allowed to call the API, comma separated (default http://localhost:4200)
CORS_ORIGIN=http://localhost:4200
LOG_LEVEL=info
# leave unset locally. production (set in the Docker image) logs JSON and never prints emails
# NODE_ENV=production

# storage container names (these are the defaults)
AZURE_STORAGE_CONTAINER=stories
AZURE_STORAGE_ASSETS_CONTAINER=images

# logins: how many seconds a login lasts (default 3600)
JWT_EXPIRES_IN=3600

# emails through Brevo. without the key and sender, emails are only printed in the logs
BREVO_API_KEY=
BREVO_SENDER_EMAIL=
BREVO_SENDER_NAME=The Story Machine
PASSWORD_RESET_URL=http://localhost:4200/reset-password
```

`MONGO_URI`, `JWT_SECRET` and `AZURE_STORAGE_CONNECTION_STRING` are required,
the server won't start without them. `NODE_ENV=production` is set by the
`Dockerfile`; leave it unset locally, so logs stay readable and emails are
printed when Brevo isn't set up.

`AZURE_STORAGE_CONTAINER` (`stories` if left out) is a private container for
story draft files, which are only read through the API.
`AZURE_STORAGE_ASSETS_CONTAINER` (`images` if left out) holds the images
uploaded with `POST /api/v1/story/:id/asset` (and removed with
`DELETE /api/v1/story/:id/asset?url=<that url>`). The API returns each image's
blob url for the frontend to load directly, so in Azure this container needs
its access level set to **Blob** (anyone can read a file by its url, but not
list the container). Both containers are created on startup if they're
missing, but the API doesn't make the images one public itself.

`JWT_EXPIRES_IN` is how many seconds a login lasts (1 hour if left out), and
`PASSWORD_RESET_URL` is the frontend page the reset link points to.

`CORS_ORIGIN` is a comma separated list of the frontend urls allowed to call
the API from a browser (`http://localhost:4200` if left out), e.g.
`CORS_ORIGIN=http://localhost:4200,https://<frontend url>`. The deployed API
needs the deployed frontend's url in it.

Emails (welcome, password reset and story published) are sent through
[Brevo](https://www.brevo.com) once `BREVO_API_KEY` and `BREVO_SENDER_EMAIL`
are set. Without them nothing is sent, and outside production the email,
including the reset link, is printed in the server logs instead.
`BREVO_SENDER_EMAIL` has to be a sender verified in Brevo, and
`BREVO_SENDER_NAME` is the name shown with it (`The Story Machine` if left
out). Brevo sends the links in emails, including the reset link, through its
own click tracking redirect, which can't be turned off on its lower plans. An
email that fails to send is logged as an error and never fails the request.

Start the app in watch mode:

```bash
npm run start:dev
```

The server listens on the port set in `PORT`, or `3000` if it isn't set.
`.env.example` sets `PORT=4563` because the frontend's local dev proxy sends
`/api` requests to `localhost:4563`, and the deployed container uses the same
port (the one the `Dockerfile` exposes).
Routes use the `/api` prefix and URI version `v1`. Swagger at `/api/docs` has
every route with its request and response shapes; in short:

- `GET /api/v1` — root greeting
- Users
  - `POST /api/v1/user` — register a new user
  - `GET /api/v1/user` — list users (admins only)
  - `GET /api/v1/user/:id` — get a user by id (admins only)
  - `GET /api/v1/user/:id/profile` — a user's public profile (no login needed)
  - `PATCH /api/v1/user` — update your own profile (logged in)
  - `PATCH /api/v1/user/:id` — update any user's profile (admins only)
- Auth (send the token as `Authorization: Bearer <token>`)
  - `POST /api/v1/auth/login` — log in with email and password, returns a token
  - `POST /api/v1/auth/forgot-password` — send a password reset link
  - `POST /api/v1/auth/reset-password` — set a new password with the reset token
  - `GET /api/v1/auth/me` — the logged in user
- Stories
  - `POST /api/v1/story` — create a story (logged in, you become its author)
  - `GET /api/v1/story?page=1&limit=20&authorId=&status=` — list stories, newest first
  - `GET /api/v1/story/:id` — get a story
  - `PATCH /api/v1/story/:id` — update, publish (`status: "published"`) or unpublish it (author)
  - `DELETE /api/v1/story/:id` — delete it with its chapters, comments and files (author)
  - `DELETE /api/v1/story/:id/draft` — throw away a published story's unpublished changes (author)
  - `PUT /api/v1/story/:id/file` and `GET /api/v1/story/:id/file` — upload and download its `.txt` file (author)
  - `POST /api/v1/story/:id/asset` — upload an image, returns its url (author)
  - `DELETE /api/v1/story/:id/asset?url=<that url>` — delete one of its images (author)
- Chapters
  - `POST /api/v1/story/:storyId/chapter` — add a chapter, optionally with its script (author)
  - `GET /api/v1/story/:storyId/chapter` — list the chapters in reading order
  - `GET /api/v1/story/:storyId/chapter/:id` — one chapter with its script, characters and backgrounds
  - `PATCH /api/v1/story/:storyId/chapter/:id` — rename it (author)
  - `DELETE /api/v1/story/:storyId/chapter/:id` — delete it (author)
  - `PUT /api/v1/story/:storyId/chapter/:id/script` — save its script (author)
- Comments
  - `POST /api/v1/story/:storyId/comment` — comment on a published story (logged in)
  - `GET /api/v1/story/:storyId/comment?page=1&limit=20` — list a published story's comments, newest first
  - `PATCH /api/v1/story/:storyId/comment/:commentId` — edit your own comment (logged in)
  - `DELETE /api/v1/story/:storyId/comment/:commentId` — delete your own comment (logged in)

The auth routes are rate limited per IP address, and going over the limit gets
a 429: login allows 10 requests a minute, forgot-password 5 every 15 minutes
(each one sends an email) and reset-password 10 every 15 minutes.

Anyone can read published stories and their chapters without logging in. A
draft and its chapters are only returned to its author: without a login it's a
401, for another user a 403.
`GET /api/v1/story?authorId=<your id>` lists all your own stories when you're
logged in, add `&status=draft` for only the drafts.

Changes to a **published** story are kept as unpublished changes, so readers
keep seeing the live version until the author publishes again. `PATCH
/api/v1/story/:id` and the chapter routes (add, rename, delete, save script)
save into the story's draft (a separate `drafts` collection) instead of the
live story. The author is sent the story and chapters with their changes on
them and `hasPendingChanges: true`; everyone else gets the live version.
`PATCH` with `status: "published"` checks every chapter script against the
characters and backgrounds, then makes all the changes live at once in a MongoDB
transaction, keeping new chapters' ids. `status: "draft"` applies the changes
and unpublishes the story. `DELETE /api/v1/story/:id/draft` throws the changes
away. A story that isn't published has no draft: its changes are saved
straight away, since nobody else can see it.

Images follow the same rule. On a published story, `DELETE
/api/v1/story/:id/asset` doesn't delete an image the live story uses: the
draft remembers it (`removedAssets`) and its file is only deleted once the
story is published, so readers' images keep working. An image uploaded while
editing (`addedAssets`) is kept when the story is published and deleted when
the changes are thrown away, or straight away if the author deletes it before
then.

A story has `characters` (each with `emotions`) and `backgrounds`, shared by
all its chapters. Every emotion and background has a picture: `image` (a url
`POST /api/v1/story/:id/asset` returned for **this** story, or `null`; any other
url is a 400), `portrait_x` and `portrait_y` (how far it's moved, -100 to 100,
default 0) and `zoom` (50 to 300, default 100). Chapter responses send both
keyed by name. In a script, `enter` and `exit` lines must name one of the
story's characters and `background` lines one of its backgrounds. A dialogue
line's `portrait` is only set where the script names an emotion; `null` means
keep showing the character's last one.

Creating a story needs a login, and the logged in user becomes its author.
Changing a story (update, delete, uploading its file) or its chapters (add, rename, delete,
save script) is only allowed for the story's author, anyone else gets a 403.
Downloading a story's `.txt` file is author only too, even once it's published.

Comments only work on published stories, a draft gets a 403 even for its
author. Anyone can read them, posting needs a login, and only the user who
posted a comment can edit or delete it.

## Common commands

| Task | Command |
| --- | --- |
| Start in watch mode | `npm run start:dev` |
| Start normally | `npm run start` |
| Start with debugger and watch mode | `npm run start:debug` |
| Build for production | `npm run build` |
| Run the production build | `npm run start:prod` |
| Run unit tests | `npm test` |
| Run unit tests in watch mode | `npm run test:watch` |
| Run unit tests with the debugger | `npm run test:debug` |
| Run end-to-end tests (in-memory MongoDB, nothing to set up) | `npm run test:e2e` |
| Run unit and end-to-end tests with one coverage report | `npm run test:cov` |
| Lint source and tests | `npm run lint` |
| Lint and fail on warnings | `npm run lint:ci` |
| Check TypeScript types | `npm run typecheck` |
| Format source and tests | `npm run format` |
| Check formatting without changing files | `npm run format:check` |

To prepare and run the production build:

```bash
npm ci
npm run build
npm run start:prod
```

## Project structure

Each feature lives in its own folder under `src/` with the usual Nest layout:
a module, a controller (the routes), a service (the business logic), `dto/`
(request and response shapes, with their validation rules) and `entities/`
(the MongoDB schemas). Unit tests sit next to the file they test as
`*.spec.ts`.

```text
src/
  main.ts                    Starts the app: Swagger at /api/docs, Helmet, CORS, then listens on PORT
  app.setup.ts               The /api prefix and v1 versioning, shared with the e2e tests so their urls match
  app.module.ts              Wires everything together: config, MongoDB, logging, global validation and responses
  app.controller.ts          Root greeting endpoint
  app.service.ts
  user/                      Users: register, list, get and update profiles
    entities/                User schema
    dto/                     Create, update and response shapes
    enums/                   User roles
  auth/                      Login, password reset and the logged in user
    auth-throttle.ts         How many requests each auth route allows per IP address
    dto/                     Login, forgot-password, reset-password and response shapes
    guards/                  JwtAuthGuard (needs a valid login token), OptionalJwtAuthGuard (login optional, a bad token is still a 401) and RolesGuard (needs a role from @Roles)
    decorators/              @CurrentUser, the user JwtAuthGuard found, and @Roles, the roles a route needs
  mail/                      Sends emails for any feature through Brevo (only logs them if it isn't set up)
    mail-templates.ts        Lists each email with its subject and values, and fills in its template
    templates/               Each email as .html and .txt with {{key}} placeholders, plus the shared layout.html
  story/                     Stories: create, list, get, update, publish and delete,
                             plus the .txt draft file, the story's images and unpublished
                             changes to published stories (draft.service.ts)
    entities/                Story schema, with its characters, backgrounds, chapter order and image names,
                             and the Draft schema for unpublished changes
    dto/                     Create, update, list-query, character, background, picture, asset and response shapes
    enums/                   Story status (draft or published)
  chapter/                   Chapters of a story, returned in the story JSON format
    entities/                Chapter schema and the typed chapter script (lines, flags, variables)
    dto/                     Create, update, script and response shapes
    check-script.ts          Checks a script before saving: line ids, jumps, flags, characters and backgrounds
  comment/                   Comments on published stories
    entities/                Comment schema
    dto/                     Create, update and response shapes
  storage/                   Saves, loads and deletes files in Azure Blob Storage, in a private
                             container for drafts and a public one for images
  common/                    Shared by every feature
    decorators/              @ResponseMessage, the message sent with a successful response
    dto/                     Pagination query (page, limit)
    exceptions/              AppException, for errors that name the fields at fault
    files/                   Works out an image's real type from its first bytes
    filters/                 Turns every error into { success: false, message, errors }
    interceptors/            Wraps every success in { success: true, message, data }
    interfaces/              The response and error types
    logger/                  Pino logging setup
    pipes/                   Request validation and MongoDB id checking
    swagger/                 Decorators that describe responses and id params in Swagger
test/                        End-to-end tests of the whole app, one file per feature
  app.e2e-spec.ts            The root route
  auth.e2e-spec.ts           Login, /me, forgot and reset password
  user.e2e-spec.ts           Users and public profiles
  story.e2e-spec.ts          Stories, their draft file and images
  chapter.e2e-spec.ts        Chapters and their scripts
  draft.e2e-spec.ts          Unpublished changes to published stories, publishing and discarding them
  comment.e2e-spec.ts        Comments on published stories
  support/                   Starts the app with an in-memory MongoDB (a one node replica set, so
                             transactions work) and fake storage and email,
                             and signs up and logs in test users
  fixtures/                  Example stories from our story JSON docs, used as test data
docs/                        Vision statement, sprint deliverables and regression testing
.github/workflows/ci.yml     CI: lint, format check, type check, tests with coverage, build, security audit
.github/workflows/cd.yml     CD: after CI passes on main, deploys to Azure and smoke tests the live API
.github/workflows/codeql.yml CodeQL security scan of the code and workflows, results in GitHub's Security tab
.github/dependabot.yml       Weekly pull requests to update npm packages and GitHub Actions
Dockerfile                   Container image for deployment
```

## Documentation

- [Vision statement](./docs/vision.md)
- [Sprint 0 deliverables](./docs/sprint0.md)
- [Sprint 1 deliverables](./docs/sprint1.md)
- [Sprint 3 deliverables](https://github.com/laradeleon/the-story-machine/blob/main/docs/sprint-3/sprint3.md) (kept in the frontend repository)
- [Regression testing and known testing gaps](./docs/regression-testing.md)

## Group members

- Lara De Leon
- Carsten Kolynchuk
- Colin Leger
- Arthur McMullen
- Krupal Patel
- Adejare Taiwo
- Oluwanifemi Tawoju
