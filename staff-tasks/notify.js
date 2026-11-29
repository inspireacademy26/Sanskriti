import { db, normPhone, todayIST, hourIST, weekdayIST, addDays, prettyDate } from "./db.js";

const env = process.env;
const APP_URL = () => env.APP_URL || `http://localhost:${env.PORT || 3000}`;

/* ---------- providers (each returns {status, detail}; "dry-run" when not configured) ---------- */
async function sendEmail(user, subject, text) {
  if (!env.BREVO_API_KEY) return { status: "dry-run", detail: "BREVO_API_KEY not set" };
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ sender: { email: env.EMAIL_FROM, name: env.EMAIL_FROM_NAME || "Staff Tasks" },
      to: [{ email: user.email, name: user.name }], subject, textContent: text })
  });
  return r.ok ? { status: "sent", detail: "" } : { status: "failed", detail: (await r.text()).slice(0, 300) };
}
async function sendWhatsApp(user, text) {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) return { status: "dry-run", detail: "WhatsApp not configured" };
  // Business-initiated messages need an approved template; free text only works inside a 24h reply window.
  const body = env.WHATSAPP_TEMPLATE
    ? { type: "template", template: { name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_TEMPLATE_LANG || "en" },
        components: [{ type: "body", parameters: [{ type: "text", text: text.replace(/\s*\n+\s*/g, " | ").slice(0, 1000) }] }] } }
    : { type: "text", text: { body: text } };
  const r = await fetch(`https://graph.facebook.com/v20.0/${env.WHATSAPP_PHONE_ID}/messages`, {
    method: "POST", headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: normPhone(user.phone), ...body })
  });
  return r.ok ? { status: "sent", detail: "" } : { status: "failed", detail: (await r.text()).slice(0, 300) };
}
async function sendSms(user, text) {
  if (!env.TWILIO_SID || !env.TWILIO_TOKEN || !env.TWILIO_FROM) return { status: "dry-run", detail: "Twilio not configured" };
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_SID}/Messages.json`, {
    method: "POST",
    headers: { authorization: "Basic " + Buffer.from(`${env.TWILIO_SID}:${env.TWILIO_TOKEN}`).toString("base64"), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: "+" + normPhone(user.phone), From: env.TWILIO_FROM, Body: text.slice(0, 1500) })
  });
  return r.ok ? { status: "sent", detail: "" } : { status: "failed", detail: (await r.text()).slice(0, 300) };
}

const logRow = db.prepare("INSERT INTO reminders (user_id, task_id, kind, channel, status, detail) VALUES (?,?,?,?,?,?)");

/** Send one message to a user on every channel they have switched on. Never throws. */
export async function notify(user, { subject, text, kind, taskId = null }) {
  const jobs = [];
  if (user.notify_email && user.email) jobs.push(["email", () => sendEmail(user, subject, text)]);
  if (user.notify_whatsapp && user.phone) jobs.push(["whatsapp", () => sendWhatsApp(user, text)]);
  if (user.notify_sms && user.phone) jobs.push(["sms", () => sendSms(user, text)]);
  if (!jobs.length) { logRow.run(user.id, taskId, kind, "none", "skipped", "no channel enabled / contact missing"); return []; }
  const out = [];
  for (const [channel, fn] of jobs) {
    let res; try { res = await fn(); } catch (e) { res = { status: "failed", detail: String(e.message || e) }; }
    logRow.run(user.id, taskId, kind, channel, res.status, res.detail);
    if (res.status === "dry-run") console.log(`[dry-run ${channel}] to ${user.name}:\n${text}\n`);
    out.push({ channel, ...res });
  }
  return out;
}

/* ---------- message builders ---------- */
const first = (n) => String(n).split(" ")[0];
const line = (t) => `• ${t.title}${t.priority === "high" ? " (HIGH)" : ""}`;

export function openTasksFor(userId) {
  return db.prepare("SELECT * FROM tasks WHERE assignee_id=? AND status!='done' ORDER BY due_date, id").all(userId);
}
export function buildDigest(user, tasks = openTasksFor(user.id), today = todayIST()) {
  const over = tasks.filter(t => t.due_date < today), now = tasks.filter(t => t.due_date === today), soon = tasks.filter(t => t.due_date === addDays(today, 1));
  if (!over.length && !now.length && !soon.length) return null;
  const parts = [`Hello ${first(user.name)}, task reminder from Inspire Academy:`];
  if (over.length) parts.push(`\n⚠️ OVERDUE (${over.length})\n` + over.map(t => `${line(t)} – was due ${prettyDate(t.due_date)}`).join("\n"));
  if (now.length) parts.push(`\n📌 Due TODAY (${now.length})\n` + now.map(line).join("\n"));
  if (soon.length) parts.push(`\n📅 Due tomorrow (${soon.length})\n` + soon.map(line).join("\n"));
  parts.push(`\nPlease update your status: ${APP_URL()}`);
  return { subject: over.length ? `⚠️ ${over.length} overdue task(s) – please update` : "Your tasks due soon", text: parts.join("\n") };
}
export const buildAssigned = (user, task, by) => ({
  subject: `New task: ${task.title}`,
  text: `Hello ${first(user.name)}, ${first(by?.name || "your admin")} assigned you a new task:\n\n• ${task.title}\nDeadline: ${prettyDate(task.due_date)}${task.priority === "high" ? "\nPriority: HIGH" : ""}${task.description ? "\n" + task.description : ""}\n\nUpdate status: ${APP_URL()}`
});
export const buildNudge = (user, task) => ({
  subject: `Reminder: ${task.title}`,
  text: `Hello ${first(user.name)}, gentle reminder about "${task.title}" – deadline ${prettyDate(task.due_date)}${task.due_date < todayIST() ? " (OVERDUE)" : ""}. Please complete it or update your status: ${APP_URL()}`
});

/* ---------- daily scheduler ---------- */
const claim = (key) => db.prepare("INSERT OR IGNORE INTO sent_keys (key) VALUES (?)").run(key).changes === 1;

export async function runDailyDigests() {
  const today = todayIST(), h = hourIST();
  const days = (env.REMIND_DAYS || "1,2,3,4,5,6").split(",").map(Number);
  if (!days.includes(weekdayIST()) || h < Number(env.REMIND_HOUR || 9) || h >= 20) return;
  const users = db.prepare("SELECT * FROM users WHERE active=1").all();
  const admins = users.filter(u => u.role === "admin");
  for (const u of users) {
    const d = buildDigest(u);
    if (d && claim(`digest:${u.id}:${today}`)) await notify(u, { ...d, kind: "daily" });
  }
  // Admin follow-up summary: who is behind, so you don't have to chase manually.
  const over = db.prepare(`SELECT t.*, u.name AS who FROM tasks t JOIN users u ON u.id=t.assignee_id
    WHERE t.status!='done' AND t.due_date < ? ORDER BY u.name, t.due_date`).all(today);
  if (over.length) for (const a of admins) if (claim(`admin:${a.id}:${today}`)) {
    const by = {}; for (const t of over) (by[t.who] ||= []).push(`${t.title} (due ${prettyDate(t.due_date)})`);
    const text = `Overdue summary – ${over.length} task(s):\n\n` + Object.entries(by).map(([w, l]) => `${w}\n${l.map(x => "• " + x).join("\n")}`).join("\n\n") + `\n\nOpen: ${APP_URL()}`;
    await notify(a, { subject: `Overdue tasks: ${over.length}`, text, kind: "admin-summary" });
  }
}
export function startScheduler() {
  const tick = () => runDailyDigests().catch(e => console.error("scheduler:", e));
  setTimeout(tick, 5000); return setInterval(tick, 60_000);
}
