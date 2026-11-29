// End-to-end check: boots the server on a temp DB and walks through the whole workflow.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tasks-"));
process.env.ADMIN_PHONE = "9000000001"; process.env.ADMIN_PASSWORD = "adminpass1";
process.env.REMIND_HOUR = "0"; process.env.REMIND_DAYS = "0,1,2,3,4,5,6";
const { server } = await import("./server.js");
const N = await import("./notify.js");
const { db, addDays, todayIST } = await import("./db.js");
await new Promise(r => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
const call = async (path, method = "GET", data, token) => {
  const r = await fetch(base + "/api" + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: data ? JSON.stringify(data) : undefined });
  return { status: r.status, ...(await r.json()) };
};
const ok = (n) => console.log("✓", n);

let r = await call("/login", "POST", { phone: "9000000001", password: "wrong" }); assert.equal(r.status, 401); ok("bad password rejected");
r = await call("/login", "POST", { phone: "9000000001", password: "adminpass1" }); assert.equal(r.status, 200);
const admin = r.token;
r = await call("/users", "POST", { name: "Ravi Kumar", phone: "98765 43210", email: "ravi@example.com", password: "ravipass1", notify_sms: 1 }, admin); assert.equal(r.status, 201);
const ravi = r.user; assert.equal(ravi.phone, "919876543210"); ok("staff created, phone normalised");
r = await call("/login", "POST", { phone: "9876543210", password: "ravipass1" }); const staff = r.token; assert.ok(staff); ok("staff login by 10-digit number");
assert.equal((await call("/users", "GET", null, staff)).status, 403); assert.equal((await call("/summary", "GET", null, staff)).status, 403); ok("staff blocked from admin APIs");

const today = todayIST();
const mk = async (title, due) => (await call("/tasks", "POST", { title, assignee_id: ravi.id, due_date: due, notify: false }, admin)).task;
const t1 = await mk("Fee defaulters list", addDays(today, -3)), t2 = await mk("Circular for PTM", today), t3 = await mk("Order stationery", addDays(today, 1)), t4 = await mk("Far future", addDays(today, 10));
assert.equal((await call("/tasks", "POST", { title: "x", assignee_id: ravi.id, due_date: "garbage" }, admin)).status, 400); ok("invalid deadline rejected");

r = await call("/tasks", "GET", null, staff); assert.equal(r.tasks.length, 4); ok("staff sees own tasks");
const d = N.buildDigest(db.prepare("SELECT * FROM users WHERE id=?").get(ravi.id));
assert.match(d.text, /OVERDUE \(1\)/); assert.match(d.text, /Due TODAY \(1\)/); assert.match(d.text, /tomorrow \(1\)/); assert.ok(!d.text.includes("Far future")); ok("digest groups overdue / today / tomorrow only");

await N.runDailyDigests();
let log = (await call("/reminders", "GET", null, admin)).log;
assert.ok(log.some(l => l.who === "Ravi Kumar" && l.channel === "whatsapp" && l.status === "dry-run" && l.kind === "daily"));
assert.ok(log.some(l => l.who === "Principal" && l.kind === "admin-summary")); ok("daily digest + admin overdue summary fired");
const n = log.length; await N.runDailyDigests(); assert.equal((await call("/reminders", "GET", null, admin)).log.length, n); ok("no duplicate reminders same day");

r = await call(`/tasks/${t1.id}/remind`, "POST", null, admin); assert.ok(r.results.length >= 2); ok("manual 'remind now' works");
r = await call(`/tasks/${t1.id}`, "PATCH", { status: "done", note: "Sent to accounts" }, staff); assert.equal(r.task.status, "done");
assert.equal((await call(`/tasks/${t1.id}`, "PATCH", { title: "hacked" }, staff)).task.title, "Fee defaulters list"); ok("staff can complete but not edit title");
r = await call("/summary", "GET", null, admin); const p = r.people.find(x => x.id === ravi.id); assert.deepEqual([p.overdue, p.today, p.open, p.done_week], [0, 1, 3, 1]); ok("admin summary counts correct");

const other = (await call("/users", "POST", { name: "Sita", phone: "9111111111", password: "sitapass1" }, admin)).user;
const sita = (await call("/login", "POST", { phone: "9111111111", password: "sitapass1" })).token;
assert.equal((await call(`/tasks/${t2.id}`, "PATCH", { status: "done" }, sita)).status, 403); ok("staff can't touch others' tasks");
await call(`/users/${ravi.id}`, "PATCH", { active: false }, admin); assert.equal((await call("/tasks", "GET", null, staff)).status, 401); ok("deactivated staff locked out immediately");
assert.equal((await fetch(base + "/../server.js")).status === 200 && (await (await fetch(base + "/server.js")).text()).includes("createServer"), false); ok("source files not served");
console.log("\nAll checks passed"); server.close(); process.exit(0);
