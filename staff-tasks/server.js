import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { loadEnvFile } from "node:process";
try { loadEnvFile(".env"); } catch { /* no .env file – use real environment */ }
const { db, hashPassword, checkPassword, sha, normPhone, todayIST } = await import("./db.js");
const N = await import("./notify.js");

const PUBLIC = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };
const DAY = 86400_000;

/* ---------- first run: create the admin account ---------- */
if (!db.prepare("SELECT 1 FROM users LIMIT 1").get()) {
  const pw = process.env.ADMIN_PASSWORD || "change-me-now";
  db.prepare("INSERT INTO users (name, phone, role, pass_hash) VALUES (?,?,?,?)")
    .run(process.env.ADMIN_NAME || "Principal", normPhone(process.env.ADMIN_PHONE || "9000000000"), "admin", hashPassword(pw));
  console.log(`Created admin: phone ${process.env.ADMIN_PHONE || "9000000000"} / password ${process.env.ADMIN_PASSWORD ? "(from ADMIN_PASSWORD)" : pw}  ← change it after first login`);
}

/* ---------- helpers ---------- */
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg, code = 400) => { throw new HttpError(code, msg); };
const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
async function body(req) {
  let s = ""; for await (const c of req) { s += c; if (s.length > 100_000) bad("Request too large", 413); }
  try { return s ? JSON.parse(s) : {}; } catch { bad("Invalid JSON"); }
}
const publicUser = (u) => u && ({ id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role, active: !!u.active,
  notify_email: !!u.notify_email, notify_whatsapp: !!u.notify_whatsapp, notify_sms: !!u.notify_sms });
const str = (v, max = 500) => String(v ?? "").trim().slice(0, max);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d));

const attempts = new Map(); // phone -> {n, until}
function authUser(req) {
  const t = (req.headers.authorization || "").replace(/^Bearer /, "");
  if (!t) return null;
  const s = db.prepare("SELECT * FROM sessions WHERE token=?").get(sha(t));
  if (!s || s.expires_at < Date.now()) return null;
  return db.prepare("SELECT * FROM users WHERE id=? AND active=1").get(s.user_id) || null;
}
const taskRow = (id) => db.prepare(`SELECT t.*, u.name AS assignee_name, u.phone AS assignee_phone FROM tasks t JOIN users u ON u.id=t.assignee_id WHERE t.id=?`).get(id);

/* ---------- routes ---------- */
const routes = [];
const route = (method, pattern, handler, { admin = false, open = false } = {}) =>
  routes.push({ method, re: new RegExp("^" + pattern.replace(/:(\w+)/g, "(?<$1>\\d+)") + "$"), handler, admin, open });

route("POST", "/api/login", async (req, res) => {
  const { phone, password } = await body(req); const p = normPhone(phone);
  const a = attempts.get(p) || { n: 0, until: 0 };
  if (a.until > Date.now()) bad("Too many attempts. Try again in a few minutes.", 429);
  const u = db.prepare("SELECT * FROM users WHERE phone=? AND active=1").get(p);
  if (!u || !checkPassword(String(password || ""), u.pass_hash)) {
    a.n++; if (a.n >= 5) { a.n = 0; a.until = Date.now() + 5 * 60_000; } attempts.set(p, a); bad("Wrong phone number or password", 401);
  }
  attempts.delete(p);
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(sha(token), u.id, Date.now() + 30 * DAY);
  send(res, 200, { token, user: publicUser(u) });
}, { open: true });

route("POST", "/api/logout", async (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token=?").run(sha((req.headers.authorization || "").replace(/^Bearer /, "")));
  send(res, 200, { ok: true });
});
route("GET", "/api/me", (req, res, u) => send(res, 200, { user: publicUser(u), today: todayIST() }));

route("POST", "/api/me/password", async (req, res, u) => {
  const { current, password } = await body(req);
  if (!checkPassword(String(current || ""), u.pass_hash)) bad("Current password is wrong", 403);
  if (String(password || "").length < 6) bad("New password must be at least 6 characters");
  db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(password), u.id);
  send(res, 200, { ok: true });
});

/* team */
route("GET", "/api/users", (req, res) => send(res, 200, { users: db.prepare("SELECT * FROM users ORDER BY active DESC, name").all().map(publicUser) }), { admin: true });
route("POST", "/api/users", async (req, res) => {
  const b = await body(req); const phone = normPhone(b.phone);
  if (!str(b.name) || phone.length < 11) bad("Name and a valid 10-digit mobile number are required");
  if (String(b.password || "").length < 6) bad("Password must be at least 6 characters");
  if (db.prepare("SELECT 1 FROM users WHERE phone=?").get(phone)) bad("That mobile number is already registered", 409);
  const r = db.prepare("INSERT INTO users (name, phone, email, role, pass_hash, notify_email, notify_whatsapp, notify_sms) VALUES (?,?,?,?,?,?,?,?)")
    .run(str(b.name, 80), phone, str(b.email, 120), b.role === "admin" ? "admin" : "staff", hashPassword(b.password), +(b.notify_email ?? 1), +(b.notify_whatsapp ?? 1), +(b.notify_sms ?? 0));
  send(res, 201, { user: publicUser(db.prepare("SELECT * FROM users WHERE id=?").get(r.lastInsertRowid)) });
}, { admin: true });
route("PATCH", "/api/users/:id", async (req, res, u, { id }) => {
  const cur = db.prepare("SELECT * FROM users WHERE id=?").get(id); if (!cur) bad("Not found", 404);
  const b = await body(req);
  const next = { name: str(b.name ?? cur.name, 80), email: str(b.email ?? cur.email, 120), phone: b.phone ? normPhone(b.phone) : cur.phone,
    role: b.role ? (b.role === "admin" ? "admin" : "staff") : cur.role,
    notify_email: +(b.notify_email ?? cur.notify_email), notify_whatsapp: +(b.notify_whatsapp ?? cur.notify_whatsapp), notify_sms: +(b.notify_sms ?? cur.notify_sms),
    active: +(b.active ?? cur.active) };
  if (Number(id) === u.id && (!next.active || next.role !== "admin")) bad("You can't deactivate or demote yourself");
  const clash = db.prepare("SELECT 1 FROM users WHERE phone=? AND id!=?").get(next.phone, id); if (clash) bad("That mobile number is already registered", 409);
  db.prepare("UPDATE users SET name=?, email=?, phone=?, role=?, notify_email=?, notify_whatsapp=?, notify_sms=?, active=? WHERE id=?")
    .run(next.name, next.email, next.phone, next.role, next.notify_email, next.notify_whatsapp, next.notify_sms, next.active, id);
  if (b.password) { if (String(b.password).length < 6) bad("Password must be at least 6 characters"); db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(b.password), id); }
  if (!next.active) db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
  send(res, 200, { user: publicUser(db.prepare("SELECT * FROM users WHERE id=?").get(id)) });
}, { admin: true });

/* tasks */
route("GET", "/api/tasks", (req, res, u) => {
  const where = u.role === "admin" ? "1=1" : "t.assignee_id=" + Number(u.id);
  const tasks = db.prepare(`SELECT t.*, a.name AS assignee_name, a.phone AS assignee_phone FROM tasks t JOIN users a ON a.id=t.assignee_id
    WHERE ${where} AND (t.status!='done' OR t.completed_at >= datetime('now','-30 day')) ORDER BY t.status='done', t.due_date, t.id`).all();
  send(res, 200, { tasks, today: todayIST() });
});
route("POST", "/api/tasks", async (req, res, u) => {
  const b = await body(req); const title = str(b.title, 200);
  const assignee = db.prepare("SELECT * FROM users WHERE id=? AND active=1").get(Number(b.assignee_id));
  if (!title) bad("Task title is required"); if (!assignee) bad("Choose who to assign this to"); if (!isDate(b.due_date)) bad("Choose a deadline date");
  const r = db.prepare("INSERT INTO tasks (title, description, assignee_id, created_by, due_date, priority) VALUES (?,?,?,?,?,?)")
    .run(title, str(b.description, 2000), assignee.id, u.id, b.due_date, b.priority === "high" ? "high" : "normal");
  const task = taskRow(r.lastInsertRowid);
  if (b.notify !== false) N.notify(assignee, { ...N.buildAssigned(assignee, task, u), kind: "assigned", taskId: task.id }).catch(console.error);
  send(res, 201, { task });
}, { admin: true });

route("PATCH", "/api/tasks/:id", async (req, res, u, { id }) => {
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(id); if (!t) bad("Not found", 404);
  const isAdmin = u.role === "admin"; if (!isAdmin && t.assignee_id !== u.id) bad("Not your task", 403);
  const b = await body(req);
  if (isAdmin) {
    if (b.title !== undefined && !str(b.title)) bad("Task title is required");
    if (b.due_date !== undefined && !isDate(b.due_date)) bad("Invalid date");
    if (b.assignee_id !== undefined && !db.prepare("SELECT 1 FROM users WHERE id=? AND active=1").get(Number(b.assignee_id))) bad("Invalid assignee");
    db.prepare("UPDATE tasks SET title=?, description=?, assignee_id=?, due_date=?, priority=? WHERE id=?").run(
      str(b.title ?? t.title, 200), str(b.description ?? t.description, 2000), Number(b.assignee_id ?? t.assignee_id), b.due_date ?? t.due_date, (b.priority ?? t.priority) === "high" ? "high" : "normal", id);
  }
  if (b.status !== undefined) {
    if (!["todo", "doing", "done"].includes(b.status)) bad("Invalid status");
    const note = str(b.note, 1000);
    db.prepare("UPDATE tasks SET status=?, completed_at=?, completion_note=? WHERE id=?")
      .run(b.status, b.status === "done" ? new Date().toISOString().slice(0, 19).replace("T", " ") : null, b.status === "done" ? note : "", id);
    db.prepare("INSERT INTO task_updates (task_id, user_id, status, note) VALUES (?,?,?,?)").run(id, u.id, b.status, note);
  }
  send(res, 200, { task: taskRow(id) });
});
route("DELETE", "/api/tasks/:id", (req, res, u, { id }) => { db.prepare("DELETE FROM tasks WHERE id=?").run(id); send(res, 200, { ok: true }); }, { admin: true });
route("GET", "/api/tasks/:id/updates", (req, res, u, { id }) => {
  const t = db.prepare("SELECT assignee_id FROM tasks WHERE id=?").get(id); if (!t || (u.role !== "admin" && t.assignee_id !== u.id)) bad("Not found", 404);
  send(res, 200, { updates: db.prepare("SELECT tu.*, us.name AS who FROM task_updates tu LEFT JOIN users us ON us.id=tu.user_id WHERE task_id=? ORDER BY tu.id DESC").all(id) });
});

/* follow-up: remind now */
route("POST", "/api/tasks/:id/remind", async (req, res, u, { id }) => {
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(id); if (!t) bad("Not found", 404);
  const who = db.prepare("SELECT * FROM users WHERE id=?").get(t.assignee_id);
  send(res, 200, { results: await N.notify(who, { ...N.buildNudge(who, t), kind: "manual", taskId: t.id }) });
}, { admin: true });
route("POST", "/api/users/:id/remind", async (req, res, u, { id }) => {
  const who = db.prepare("SELECT * FROM users WHERE id=?").get(id); if (!who) bad("Not found", 404);
  const d = N.buildDigest(who); if (!d) bad("Nothing pending for this person 🎉");
  send(res, 200, { results: await N.notify(who, { ...d, kind: "manual" }) });
}, { admin: true });

route("GET", "/api/summary", (req, res) => {
  const today = todayIST();
  const people = db.prepare(`SELECT u.id, u.name, u.phone,
      SUM(t.status!='done' AND t.due_date < ?1) AS overdue, SUM(t.status!='done' AND t.due_date = ?1) AS today,
      SUM(t.status!='done') AS open, SUM(t.status='done' AND t.completed_at >= datetime('now','-7 day')) AS done_week
    FROM users u LEFT JOIN tasks t ON t.assignee_id=u.id WHERE u.active=1 GROUP BY u.id ORDER BY overdue DESC, open DESC, u.name`).all(today)
    .map(p => ({ ...p, overdue: p.overdue || 0, today: p.today || 0, open: p.open || 0, done_week: p.done_week || 0 }));
  send(res, 200, { today, people });
}, { admin: true });
route("GET", "/api/reminders", (req, res) => send(res, 200, { log: db.prepare(`SELECT r.*, u.name AS who, t.title FROM reminders r
  LEFT JOIN users u ON u.id=r.user_id LEFT JOIN tasks t ON t.id=r.task_id ORDER BY r.id DESC LIMIT 100`).all() }), { admin: true });

/* ---------- server ---------- */
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/api/")) {
    try {
      const r = routes.find(r => r.method === req.method && r.re.test(url.pathname));
      if (!r) bad("Not found", 404);
      let user = null;
      if (!r.open) { user = authUser(req); if (!user) bad("Please sign in", 401); if (r.admin && user.role !== "admin") bad("Admins only", 403); }
      return await r.handler(req, res, user, url.pathname.match(r.re).groups || {});
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return send(res, e.code || 500, { error: e instanceof HttpError ? e.message : "Something went wrong" });
    }
  }
  let rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
  if (rel.split(/[/\\]/).includes("..")) { res.writeHead(403); return res.end(); }
  const file = join(PUBLIC, rel || "index.html");
  try {
    const data = await readFile(file.endsWith("/") ? join(file, "index.html") : file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "x-content-type-options": "nosniff" }); res.end(data);
  } catch { res.writeHead(404); res.end("Not found"); }
}

export const server = createServer(handle);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => { console.log(`Staff Tasks running on http://localhost:${port}`); N.startScheduler(); });
}
