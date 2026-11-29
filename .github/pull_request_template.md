## What this PR does

Jira: KAN-

<!-- One or two sentences. What changes for the user or the team? -->

## How to test

1.

## Checklist

- [ ] Branch is named after the ticket (for example `feature/KAN-42-login`)
- [ ] CI is green (lint, tests, build, security)
- [ ] CodeRabbit comments are answered or fixed
- [ ] Module only touches its own tables; other modules are called through their `service.js`
- [ ] Time comes from `lib/clock.js`, not `new Date()`
- [ ] Frontend pages checked at 360x740 in DevTools (screenshot below); new pages added to `client/e2e/smoke.spec.js`
- [ ] Traveler data leaves the server only through `toTravelerDto()` (passport masked for customers)
- [ ] Bookings, payments or reports shown to staff are filtered with `accounts.branchScope(req.user)`
- [ ] Nothing logs request bodies, passwords, tokens or passport numbers (use `redact()` from `lib/redact.js`)
- [ ] No secrets, `.env` files or real passport numbers in the diff
- [ ] Reviewed by a second team member
