# Usability sessions kit (NFR-USA-01, NFR-USA-02, KAN-76)

Everything needed to run and record the two usability tests. Run them on the staging site once the booking
flow (M4) and payments (M5) work end to end.

| Requirement | Who | Task | Pass when |
| --- | --- | --- | --- |
| **NFR-USA-01** (High) | 5 first-time users, aged 19 to 63, who have never seen the site | Card 1: book a trip online and pay by card | all 5 finish in **under 10 minutes** without asking for help (TC-USA-01-01) |
| **NFR-USA-02** (Medium) | the agent (Maya) after a 30-minute training session | Card 2: 5 phone bookings for an existing customer, 2 travelers, cash | each takes **under 5 minutes**, customer search to confirmation (TC-USA-02-01) |

## Files

| File | Use it for |
| --- | --- |
| [task-cards.md](task-cards.md) | Print and cut: the one card each participant reads |
| [consent-form.md](consent-form.md) | Print two copies per participant: one signed for us, one for them |
| [timing-sheet.csv](timing-sheet.csv) | One row per attempt; open in Excel or Google Sheets |
| [hesitation-notes.md](hesitation-notes.md) | Copy once per session; the observer writes down every pause or wrong turn |
| [moderator-script.md](moderator-script.md) | What the moderator says, word for word, so every session is the same |

## Roles in each session

- **Moderator:** reads the script, hands over the card, then stays silent. Never points or hints.
- **Observer/timekeeper:** starts the timer when the participant finishes reading the card, stops it at the
  confirmation page, and fills in the hesitation notes.
- Screen recording (with consent): OBS Studio or the built-in Windows recorder (Win + Alt + R).

## Preparing the staging site

1. Seed data in place (Table 33). The Istanbul package has a June departure with at least 4 free places.
2. Payments in **Stripe test mode**. Give participants the test card on the task card (4242 4242 4242 4242).
3. For card 2: the customer "Karim Haddad" exists, and Maya has an agent account (created at
   `/admin/staff`, KAN-25).
4. A fresh browser profile for each participant (no saved logins or autofill).

## After the sessions

1. Fill `timing-sheet.csv` and save it as `docs/test-results/usability-YYYY-MM-DD.csv`.
2. Summarise in `docs/test-results/usability-YYYY-MM-DD.md`: pass or fail per requirement, the slowest step,
   and the three most common hesitations.
3. Create a Jira ticket for each problem seen by 2 or more participants, labelled `usability`, linked to KAN-76.

## Design rules already built in to help these tests pass

- One form pattern everywhere, with errors under the field that say what to do next (KAN-83).
- 44 px touch targets and 360 px layouts checked automatically (KAN-77, KAN-84).
- The booking pages still to build (M4/M5) must keep: a step indicator (Travelers, Review, Pay), the total price
  visible before paying, and sensible defaults.
- The agent pages still to build (M7/M4/M5) must keep: customer search focused when the page opens, "New booking"
  straight from a search result, payment amount pre-filled, and full keyboard use.
