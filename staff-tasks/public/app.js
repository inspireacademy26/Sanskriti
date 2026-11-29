"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const toast = m => { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 3000); };
const fmt = d => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const S = { token: localStorage.getItem("tk"), user: null, tab: "dash", tasks: [], users: [], summary: null, log: [], today: "", filter: { who: "", status: "open" } };

async function api(path, method = "GET", data) {
  const r = await fetch("/api" + path, { method, headers: { "content-type": "application/json", ...(S.token ? { authorization: "Bearer " + S.token } : {}) }, body: data ? JSON.stringify(data) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token) { logoutLocal(); throw new Error("Session expired – please sign in again"); }
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}
const logoutLocal = () => { localStorage.removeItem("tk"); S.token = null; S.user = null; render(); };
const run = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } };

/* ---------- helpers ---------- */
const waLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
const state = t => t.status === "done" ? "done" : t.due_date < S.today ? "over" : t.due_date === S.today ? "today" : "";
const dueChip = t => {
  if (t.status === "done") return `<span class="chip green">✓ Done</span>`;
  const days = Math.round((new Date(t.due_date) - new Date(S.today)) / 864e5);
  if (days < 0) return `<span class="chip red">Overdue ${-days}d · ${fmt(t.due_date)}</span>`;
  if (days === 0) return `<span class="chip orange">Due today</span>`;
  return `<span class="chip">${days === 1 ? "Tomorrow" : "Due " + fmt(t.due_date)}</span>`;
};
const statusChip = t => t.status === "doing" ? `<span class="chip">In progress</span>` : "";
const nudgeText = t => `Hello ${t.assignee_name.split(" ")[0]}, reminder about "${t.title}" – deadline ${fmt(t.due_date)}${t.due_date < S.today ? " (OVERDUE)" : ""}. Please complete it or update your status.`;

function taskCard(t, admin) {
  return `<div class="card task ${state(t)}" data-id="${t.id}">
    <h3>${t.priority === "high" ? "🔥 " : ""}${esc(t.title)}</h3>
    <div class="meta">${dueChip(t)} ${statusChip(t)} ${admin ? `<span>👤 ${esc(t.assignee_name)}</span>` : ""}</div>
    ${t.description ? `<p>${esc(t.description)}</p>` : ""}
    ${t.status === "done" && t.completion_note ? `<p>📝 ${esc(t.completion_note)}</p>` : ""}
    <div class="acts">
      ${t.status === "todo" ? `<button class="btn ghost sm" data-act="start">▶ Start</button>` : ""}
      ${t.status !== "done" ? `<button class="btn green sm" data-act="done">✓ Mark done</button>` : `<button class="btn ghost sm" data-act="reopen">↩ Reopen</button>`}
      ${admin && t.status !== "done" ? `<button class="btn ghost sm" data-act="remind">🔔 Remind</button>
        <a class="btn wa sm" target="_blank" rel="noopener" href="${waLink(t.assignee_phone, nudgeText(t))}">WhatsApp</a>` : ""}
      ${admin ? `<button class="btn ghost sm" data-act="edit">✎ Edit</button>` : ""}
    </div></div>`;
}

/* ---------- views ---------- */
function loginView() {
  return `<div class="login"><img src="logo.webp" alt="Inspire Academy"><h1 style="margin:10px 0 2px">Staff Tasks</h1><p style="color:var(--muted);margin-top:0">Sign in to see your tasks</p>
  <form class="card" id="loginForm"><label>Mobile number</label><input name="phone" inputmode="numeric" autocomplete="username" required placeholder="10-digit mobile">
  <label>Password</label><input name="password" type="password" autocomplete="current-password" required>
  <button class="btn" style="width:100%;margin-top:16px">Sign in</button></form></div>`;
}

function staffView() {
  const open = S.tasks.filter(t => t.status !== "done"), done = S.tasks.filter(t => t.status === "done");
  const g = (title, list) => list.length ? `<h2>${title} <small>(${list.length})</small></h2>${list.map(t => taskCard(t, false)).join("")}` : "";
  const over = open.filter(t => t.due_date < S.today), today = open.filter(t => t.due_date === S.today), later = open.filter(t => t.due_date > S.today);
  return `<div class="stats"><div class="stat red"><b>${over.length}</b><span>Overdue</span></div><div class="stat orange"><b>${today.length}</b><span>Due today</span></div>
    <div class="stat"><b>${later.length}</b><span>Upcoming</span></div><div class="stat green"><b>${done.length}</b><span>Done (30 days)</span></div></div>
    ${open.length ? "" : `<div class="empty">🎉 You're all caught up!</div>`}
    ${g("⚠️ Overdue", over)}${g("📌 Due today", today)}${g("📅 Upcoming", later)}${g("✅ Completed", done)}`;
}

function dashView() {
  const p = S.summary?.people || [], sum = k => p.reduce((a, x) => a + x[k], 0);
  return `<div class="stats"><div class="stat red"><b>${sum("overdue")}</b><span>Overdue</span></div><div class="stat orange"><b>${sum("today")}</b><span>Due today</span></div>
    <div class="stat"><b>${sum("open")}</b><span>Open tasks</span></div><div class="stat green"><b>${sum("done_week")}</b><span>Done this week</span></div></div>
  <h2>Team follow-up</h2>
  ${p.map(x => `<div class="card person" data-uid="${x.id}"><div class="grow"><b>${esc(x.name)}</b><span class="meta">${x.open} open · ${x.done_week} done this week</span></div>
    <span class="pill ${x.overdue ? "red" : ""}" title="Overdue">${x.overdue}</span><span class="pill ${x.today ? "orange" : ""}" title="Due today">${x.today}</span>
    ${x.open ? `<button class="btn ghost sm" data-act="remind-user">🔔</button>` : ""}</div>`).join("") || `<div class="empty">No team members yet</div>`}
  <p class="meta">Red = overdue · Orange = due today. 🔔 sends their pending list by email/WhatsApp/SMS now.</p>`;
}

function tasksView() {
  const f = S.filter;
  let list = S.tasks.filter(t => (!f.who || t.assignee_id == f.who) && (f.status === "all" || (f.status === "done" ? t.status === "done" : f.status === "over" ? t.status !== "done" && t.due_date < S.today : t.status !== "done")));
  return `<div class="filters"><select id="fWho"><option value="">Everyone</option>${S.users.filter(u => u.active).map(u => `<option value="${u.id}" ${f.who == u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select>
    <select id="fStatus">${[["open", "Open"], ["over", "Overdue"], ["done", "Done"], ["all", "All"]].map(([v, l]) => `<option value="${v}" ${f.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    ${list.map(t => taskCard(t, true)).join("") || `<div class="empty">No tasks here</div>`}
    <button class="fab" data-act="new">＋ New task</button>`;
}

function teamView() {
  return `${S.users.map(u => `<div class="card person" data-uid="${u.id}"><div class="grow"><b>${esc(u.name)} ${u.role === "admin" ? `<span class="chip">Admin</span>` : ""} ${u.active ? "" : `<span class="chip gray">Inactive</span>`}</b>
    <span class="meta">${esc(u.phone)} · ${esc(u.email || "no email")}<br>Reminders: ${[u.notify_email && "Email", u.notify_whatsapp && "WhatsApp", u.notify_sms && "SMS"].filter(Boolean).join(", ") || "none"}</span></div>
    <button class="btn ghost sm" data-act="edit-user">Edit</button></div>`).join("")}
    <button class="fab" data-act="new-user">＋ Add staff</button>`;
}

function logView() {
  return `<p class="meta">Last 100 reminders. “dry-run” = provider not configured yet (nothing was actually sent).</p><div class="card">
  ${S.log.map(l => `<div class="log"><b>${esc(l.who || "—")}</b> · ${esc(l.channel)} · <span class="chip ${l.status === "sent" ? "green" : l.status === "failed" ? "red" : "gray"}">${esc(l.status)}</span>
    <div class="meta">${esc(l.kind)}${l.title ? " · " + esc(l.title) : ""} · ${esc(l.created_at)} UTC ${l.detail ? "<br>" + esc(l.detail) : ""}</div></div>`).join("") || `<div class="empty">Nothing sent yet</div>`}</div>`;
}

function accountView() {
  return `<form class="card" id="pwForm"><h2 style="margin-top:0">Change password</h2><label>Current password</label><input name="current" type="password" required autocomplete="current-password">
  <label>New password (min 6 characters)</label><input name="password" type="password" minlength="6" required autocomplete="new-password"><button class="btn" style="margin-top:14px">Update password</button></form>
  <p class="meta">Tip: open this site in your phone browser and choose “Add to Home Screen” to install it like an app.</p>`;
}

function render() {
  const root = $("#app");
  if (!S.token || !S.user) { root.innerHTML = loginView(); return; }
  const admin = S.user.role === "admin";
  const tabs = admin ? [["dash", "📊", "Overview"], ["tasks", "✅", "Tasks"], ["team", "👥", "Team"], ["log", "🔔", "Reminders"], ["me", "⚙️", "Account"]] : [["my", "✅", "My tasks"], ["me", "⚙️", "Account"]];
  if (!tabs.some(t => t[0] === S.tab)) S.tab = tabs[0][0];
  const body = { dash: dashView, tasks: tasksView, team: teamView, log: logView, my: staffView, me: accountView }[S.tab]();
  root.innerHTML = `<header class="top"><img src="logo.webp" alt=""><h1>Staff Tasks<small>${esc(S.user.name)}</small></h1><button data-act="refresh">↻</button><button data-act="logout">Sign out</button></header>
  <main class="wrap">${body}</main><nav class="tabs">${tabs.map(([k, i, l]) => `<button data-tab="${k}" class="${S.tab === k ? "on" : ""}"><span>${i}</span>${l}</button>`).join("")}</nav>`;
}

async function load() {
  const admin = S.user.role === "admin";
  const [t, extra] = await Promise.all([api("/tasks"), admin ? Promise.all([api("/users"), api("/summary"), api("/reminders")]) : null]);
  S.tasks = t.tasks; S.today = t.today;
  if (extra) { S.users = extra[0].users; S.summary = extra[1]; S.log = extra[2].log; }
  render();
}

/* ---------- sheets (forms) ---------- */
function sheet(html, onSubmit) {
  const el = document.createElement("div"); el.className = "sheet"; el.innerHTML = `<div>${html}</div>`; document.body.appendChild(el);
  const close = () => el.remove();
  el.addEventListener("click", e => { if (e.target === el || e.target.dataset.close !== undefined) close(); });
  const form = $("form", el);
  form?.addEventListener("submit", e => { e.preventDefault(); const d = Object.fromEntries(new FormData(form)); form.querySelectorAll("input[type=checkbox]").forEach(c => d[c.name] = c.checked);
    run(async () => { await onSubmit(d, close); }); });
  return { el, close };
}
const staffOptions = sel => S.users.filter(u => u.active).map(u => `<option value="${u.id}" ${u.id == sel ? "selected" : ""}>${esc(u.name)}</option>`).join("");
function taskForm(t) {
  const plus = n => new Date(Date.now() + (n + 5.5 / 24) * 864e5).toISOString().slice(0, 10);
  sheet(`<h2>${t ? "Edit task" : "New task"}</h2><form><label>Task</label><input name="title" required maxlength="200" value="${esc(t?.title)}" placeholder="e.g. Submit fee defaulters list">
    <label>Details (optional)</label><textarea name="description" rows="3">${esc(t?.description)}</textarea>
    <label>Assign to</label><select name="assignee_id" required><option value="">Choose…</option>${staffOptions(t?.assignee_id)}</select>
    <div class="row"><div><label>Deadline</label><input type="date" name="due_date" required value="${t?.due_date || plus(1)}"></div>
    <div><label>Priority</label><select name="priority"><option value="normal">Normal</option><option value="high" ${t?.priority === "high" ? "selected" : ""}>🔥 High</option></select></div></div>
    ${t ? "" : `<label class="chk"><input type="checkbox" name="notify" checked> Notify them now</label>`}
    <div class="acts"><button class="btn">Save</button><button type="button" class="btn ghost" data-close>Cancel</button>${t ? `<button type="button" class="btn danger" data-del>Delete</button>` : ""}</div></form>`,
  async (d, close) => {
    if (!d.assignee_id) throw new Error("Choose who to assign this to");
    if (t) await api("/tasks/" + t.id, "PATCH", d); else await api("/tasks", "POST", d);
    close(); toast(t ? "Task updated" : "Task assigned" + (d.notify ? " & notified" : "")); await load();
  }).el.querySelector("[data-del]")?.addEventListener("click", () => { if (confirm("Delete this task?")) run(async () => { await api("/tasks/" + t.id, "DELETE"); document.querySelector(".sheet")?.remove(); await load(); }); });
}
function userForm(u) {
  sheet(`<h2>${u ? "Edit staff" : "Add staff member"}</h2><form><label>Name</label><input name="name" required value="${esc(u?.name)}">
    <label>Mobile number (used to sign in & for WhatsApp/SMS)</label><input name="phone" inputmode="numeric" required value="${esc(u?.phone)}" placeholder="10-digit mobile">
    <label>Email</label><input name="email" type="email" value="${esc(u?.email)}">
    <label>${u ? "New password (leave blank to keep)" : "Password (min 6 characters)"}</label><input name="password" type="text" minlength="6" ${u ? "" : "required"} autocomplete="off">
    <label>Send reminders by</label>
    <label class="chk"><input type="checkbox" name="notify_email" ${u ? (u.notify_email ? "checked" : "") : "checked"}> Email</label>
    <label class="chk"><input type="checkbox" name="notify_whatsapp" ${u ? (u.notify_whatsapp ? "checked" : "") : "checked"}> WhatsApp</label>
    <label class="chk"><input type="checkbox" name="notify_sms" ${u?.notify_sms ? "checked" : ""}> SMS</label>
    <label>Role</label><select name="role"><option value="staff">Staff</option><option value="admin" ${u?.role === "admin" ? "selected" : ""}>Admin (can assign & see everyone)</option></select>
    ${u ? `<label class="chk"><input type="checkbox" name="active" ${u.active ? "checked" : ""}> Active (untick when someone leaves)</label>` : ""}
    <div class="acts"><button class="btn">Save</button><button type="button" class="btn ghost" data-close>Cancel</button></div></form>`,
  async (d, close) => {
    if (!d.password) delete d.password;
    if (u) await api("/users/" + u.id, "PATCH", d); else await api("/users", "POST", d);
    close(); toast("Saved"); await load();
  });
}
function doneForm(t) {
  sheet(`<h2>Mark as done</h2><p><b>${esc(t.title)}</b></p><form><label>Note for the admin (optional)</label><textarea name="note" rows="3" placeholder="e.g. Sent to accounts on email"></textarea>
    <div class="acts"><button class="btn green">✓ Mark done</button><button type="button" class="btn ghost" data-close>Cancel</button></div></form>`,
  async (d, close) => { await api("/tasks/" + t.id, "PATCH", { status: "done", note: d.note }); close(); toast("Marked done – thank you!"); await load(); });
}

/* ---------- events ---------- */
document.addEventListener("submit", e => {
  if (e.target.id === "loginForm") { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    run(async () => { const r = await api("/login", "POST", d); S.token = r.token; S.user = r.user; localStorage.setItem("tk", r.token); S.tab = r.user.role === "admin" ? "dash" : "my"; await load(); }); }
  if (e.target.id === "pwForm") { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    run(async () => { await api("/me/password", "POST", d); e.target.reset(); toast("Password updated"); }); }
});
document.addEventListener("change", e => {
  if (e.target.id === "fWho") { S.filter.who = e.target.value; render(); }
  if (e.target.id === "fStatus") { S.filter.status = e.target.value; render(); }
});
document.addEventListener("click", e => {
  const tab = e.target.closest("[data-tab]"); if (tab) { S.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }
  const b = e.target.closest("[data-act]"); if (!b || b.closest(".sheet")) return;
  const act = b.dataset.act, card = b.closest("[data-id]"), t = card && S.tasks.find(x => x.id == card.dataset.id);
  const uid = b.closest("[data-uid]")?.dataset.uid;
  const patch = (status, msg) => run(async () => { await api("/tasks/" + t.id, "PATCH", { status }); toast(msg); await load(); });
  if (act === "logout") run(async () => { await api("/logout", "POST").catch(() => {}); logoutLocal(); });
  else if (act === "refresh") run(async () => { await load(); toast("Refreshed"); });
  else if (act === "start") patch("doing", "Started");
  else if (act === "reopen") patch("todo", "Reopened");
  else if (act === "done") doneForm(t);
  else if (act === "edit") taskForm(t);
  else if (act === "new") taskForm();
  else if (act === "new-user") userForm();
  else if (act === "edit-user") userForm(S.users.find(u => u.id == uid));
  else if (act === "remind" || act === "remind-user") {
    b.disabled = true;
    run(async () => { const r = await api(act === "remind" ? `/tasks/${t.id}/remind` : `/users/${uid}/remind`, "POST");
      const ok = r.results.filter(x => x.status === "sent").map(x => x.channel), dry = r.results.some(x => x.status === "dry-run");
      toast(ok.length ? "Reminder sent via " + ok.join(", ") : dry ? "Provider not set up yet – logged as dry-run (use the WhatsApp button)" : r.results.length ? "Sending failed – see Reminders tab" : "No reminder channel enabled for this person");
      await load(); }).finally(() => b.disabled = false);
  }
});

(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (S.token) { try { S.user = (await api("/me")).user; S.tab = S.user.role === "admin" ? "dash" : "my"; await load(); return; } catch { /* fall through to login */ } }
  render();
})();
