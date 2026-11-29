# Inspire Staff Tasks

Assign tasks with deadlines to office staff, let them update status from their phone, and have the app
**chase them automatically** by email, WhatsApp and SMS. No npm install needed (Node 22+ only, built-in SQLite).

## What it does
- **Admin (principal):** create staff accounts, assign tasks with a deadline and priority, see an overview of
  who is overdue / due today, tap 🔔 to remind someone instantly, or tap the green WhatsApp button to open a pre-written chat.
- **Staff:** sign in with mobile number + password, see *Overdue / Due today / Upcoming*, tap **Start** or **Mark done** (with optional note).
- **Automatic reminders** (India time, default 9 am Mon–Sat):
  - each person gets *one* message listing their overdue, due-today and due-tomorrow tasks (nothing is sent if they have nothing pending);
  - the admin gets one **overdue summary** grouped by person;
  - a message is sent the moment a task is assigned;
  - reminders stop automatically when a task is marked done. No duplicates if the server restarts.
- Installable on phones ("Add to Home Screen"). Reminders log shows every message and whether it was sent/failed.

## Run locally
```
cd staff-tasks
cp .env.example .env     # set ADMIN_PHONE / ADMIN_PASSWORD
npm start                # http://localhost:3000
npm test                 # end-to-end checks
```
Without provider keys, reminders run in **dry-run** (printed in the console + Reminders tab). WhatsApp button works with zero setup.

## Deploy (needs an always-on server so reminders fire)
Any host that runs Node or Docker with a **persistent disk** works (Render, Railway, Fly.io, a small VPS).
Set the variables from `.env.example`, mount a disk at `DATA_DIR`, and set `APP_URL` to the public https address.
Do **not** use free hosts that sleep or wipe disks – reminders would be missed and data lost.

## Turning on real delivery
| Channel | Provider | Setup |
|---|---|---|
| Email | Brevo (free 300/day) | Create API key, verify sender address, set `BREVO_API_KEY`, `EMAIL_FROM` |
| WhatsApp | Meta WhatsApp Cloud API | Set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`. Business-initiated messages **must use an approved template** with a single body variable `{{1}}`; put its name in `WHATSAPP_TEMPLATE` |
| SMS | Twilio | `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM` (India SMS needs DLT registration) |

Each staff member can have email / WhatsApp / SMS switched on or off individually (Team → Edit).

## Notes
- Deadlines are calendar dates in India time.
- Passwords are scrypt-hashed; login is rate-limited; deactivating a person logs them out immediately.
- Back up the `DATA_DIR/tasks.db` file regularly.
