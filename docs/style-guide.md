# Beyond Borders coding style guide

For everyone on the team (NFR-MNT-01, KAN-80). CI checks the parts marked **(CI)**; reviewers check the rest.

## 1. Where code goes

```
server/src/modules/mNN-name/     one folder per module, SRS Table 7          (CI: npm run check:modules)
  routes.js       URL + guard + validation + controller. Nothing else.
  controller.js   HTTP in, HTTP out: reads req, calls the service, writes res.
  service.js      Business rules. The ONLY file other modules may require.
  repository.js   Prisma calls for this module's own tables only.
  schemas.js      Zod schemas for request bodies (shared ones live in /shared).
  README.md       First line after the title: **Purpose:** ...                 (CI)
  __tests__/      Jest + Supertest tests named after the SRS test cases.
server/src/lib/          clock, crypto, passport, redact, eventBus, mailer, errors
server/src/middleware/   session, sessionGuard, auth (roles), validate, httpsOnly, errorHandler
client/src/pages/        one file per page, grouped by area (auth/, staff/, admin/, ...)
client/src/components/ui shared UI kit; check /dev/ui before making a new component
shared/schemas/          Zod schemas used by BOTH the server and the client forms
```

M8 Notification and M12 Scheduler have no HTTP API, so they have no routes.js or controller.js.

## 2. The rules that keep modules apart (SRS 5.4)

1. A module reads and writes **only its own tables**. Need another module's data? Call its `service.js`.
2. Side effects (emails, audit entries) are **events** (`lib/eventBus.js`), never direct calls. Add the event
   name to `Events` so it is listed in one place.
3. Time comes from **`clock.now()`**, never `new Date()` or `Date.now()` in business code, so testers can move
   the staging clock.
4. Every route declares **who may call it**: `requireRole(...)`, `requireAuth` or `publicRoute`. **(CI:
   tests/routeGuards.test.js)**

## 3. Naming

| Thing | Style | Example |
| --- | --- | --- |
| Files (server) | camelCase `.js` | `sessionGuard.js` |
| React components and pages | PascalCase `.jsx` | `ResetPassword.jsx` |
| Functions, variables | camelCase, verbs for functions | `requestPasswordReset()` |
| Constants | UPPER_SNAKE | `RESET_MINUTES` |
| Database tables | snake_case singular (`@@map`) | `staff_user` |
| API paths | plural nouns, kebab-case | `/api/v1/staff/:id/deactivate` |
| Events | `area.thing.past_tense` | `staff.deactivated` |
| Tests | the SRS test case id first | `'TC-ACC-05-02 at sent time + 31 minutes ...'` |

## 4. Formatting and lint

- **Prettier** settings live in `.prettierrc.json` (single quotes, semicolons, trailing commas, 120 columns).
  Format the files you touch: `npx prettier --write <files>`. Do not reformat whole folders in a feature PR;
  that hides the real change from the reviewer.
- **ESLint**: `npm run lint` must give 0 errors for server and client. **(CI)**
- Comments say **why**, not what. Put the requirement id next to the rule it implements (`// FR-BKG-03 ...`).

## 5. Error messages (SRS 6.6)

Every message a person can see says **what went wrong and what to do next**, in plain words:

- Good: "This link has expired. Request a new password link and use it within 30 minutes."
- Bad: "Token invalid." / "Error 410."

Throw the helpers from `lib/errors.js` (`badRequest`, `conflict`, `gone` ...). Field problems go in `details`
as `{ field: ['message'] }` so the form shows them under the right field.

## 6. Security habits

- Never log request bodies, passwords, tokens or passport numbers. If you must log an object, wrap it in
  `redact()` from `lib/redact.js`. Never log anything from `/auth` routes.
- Traveler data leaves the server **only** through `toTravelerDto(traveler, role)` (`lib/passport.js`).
- No secrets in the repo, Jira or Slack screenshots. `.env` stays on your machine.
- Client URLs are `https://` or relative. **(CI: npm run check:mixed-content)**

## 7. Commits, branches and pull requests

- Branch: `feature/KAN-42-short-name` (or `fix/...`, `chore/...`).
- Commit message: ticket first, then what changes, in the imperative:
  `KAN-22: add login lockout after 5 failed attempts`.
- One ticket per PR where possible. Fill in the PR template; CI must be green; a second team member reviews.
- Frontend PRs: a screenshot at 360x740 and, for a new page, a line in `client/e2e/smoke.spec.js`. **(CI runs
  the smoke suite on Chromium, Firefox, WebKit and a 360 px phone.)**

## 8. Tests

- Server: Jest + Supertest against your **local** `bbtms_test` database, never the shared one.
- Clean up what you create (use a test-only email domain, as the existing tests do).
- Name tests after the SRS test case so the test report maps straight to the SRS.
- Client logic without React goes in `client/src/lib/*.js` with a `*.test.js` next to it (`node --test`).
