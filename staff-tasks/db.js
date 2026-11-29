import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { scryptSync, randomBytes, timingSafeEqual, createHash } from "node:crypto";

const dir = process.env.DATA_DIR || "./data";
mkdirSync(dir, { recursive: true });
export const db = new DatabaseSync(process.env.DB_FILE || join(dir, "tasks.db"));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, email TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'staff', pass_hash TEXT NOT NULL,
  notify_email INTEGER DEFAULT 1, notify_whatsapp INTEGER DEFAULT 1, notify_sms INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '',
  assignee_id INTEGER NOT NULL REFERENCES users(id), created_by INTEGER REFERENCES users(id),
  due_date TEXT NOT NULL, priority TEXT DEFAULT 'normal', status TEXT DEFAULT 'todo',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, completed_at TEXT, completion_note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS task_updates (
  id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER, status TEXT, note TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY, user_id INTEGER, task_id INTEGER, kind TEXT, channel TEXT,
  status TEXT, detail TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sent_keys (key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status);
`);

export const hashPassword = (pw) => { const salt = randomBytes(16); return salt.toString("hex") + ":" + scryptSync(pw, salt, 32).toString("hex"); };
export const checkPassword = (pw, stored) => {
  const [s, h] = String(stored).split(":"); if (!s || !h) return false;
  const a = scryptSync(pw, Buffer.from(s, "hex"), 32), b = Buffer.from(h, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
};
export const sha = (t) => createHash("sha256").update(t).digest("hex");

/** Normalise an Indian mobile number to digits with country code, e.g. 9876543210 -> 919876543210. */
export const normPhone = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 10 ? "91" + d : d.replace(/^0+/, ""); };

/* ---- India-time date helpers (deadlines are calendar dates) ---- */
const IST = "Asia/Kolkata";
export const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: IST });
export const hourIST = () => Number(new Date().toLocaleString("en-GB", { timeZone: IST, hour: "2-digit", hour12: false })) % 24;
export const weekdayIST = () => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Date().toLocaleDateString("en-US", { timeZone: IST, weekday: "short" }));
export const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const prettyDate = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
