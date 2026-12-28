const $ = (id) => document.getElementById(id);
const views = ["signin", "posts", "editor", "people", "account"];
let me = null;
let posts = [];
let editing = null;      // post being edited, or null for a new one
let newPhoto = null;     // data URL of a photo picked in this edit
let keepPhoto = false;
let linkImage = "";   // keep the post's existing photo

function show(view) {
  views.forEach((v) => ($(v).hidden = v !== view));
  const out = view === "signin";
  $("signout").hidden = out;
  $("who").hidden = out || !me;
  $("nav-people").hidden = out || !me || me.role !== "owner";
  $("nav-account").hidden = out || !me || me.club;
  $("twostep-card").hidden = view !== "account" || !me || me.club;
  const h = $(view).querySelector("h1");
  if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  scrollTo(0, 0);
}

function notice(text, ok = false) {
  const a = $("alert");
  a.textContent = text;
  a.classList.toggle("ok", ok);
  a.hidden = !text;
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    credentials: "same-origin",
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && path !== "/admin/api/login") { show("signin"); throw new Error(data.error || "Signed out. Sign in again."); }
  if (res.status === 403 && data.setup) { openAccount(true); throw new Error(data.error); }
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

const fmt = (d) => {
  const t = new Date(`${d}T12:00:00`);
  return isNaN(t) ? d : t.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

function ytId(s) {
  s = String(s || "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    const id = host === "youtu.be" ? u.pathname.slice(1)
      : u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/?#]+)/) || [])[1];
    return /^[A-Za-z0-9_-]{11}$/.test(id || "") ? id : null;
  } catch { return null; }
}

function renderList() {
  const list = $("list");
  list.replaceChildren();
  $("empty").hidden = posts.length > 0;
  for (const p of posts) {
    const li = document.createElement("li");
    li.className = "adm-item";
    const thumb = document.createElement("img");
    thumb.className = "adm-thumb";
    thumb.alt = "";
    const src = p.photo || (p.youtube && `https://i.ytimg.com/vi/${p.youtube}/default.jpg`);
    if (src) thumb.src = src;
    const info = document.createElement("div");
    const h = document.createElement("h2");
    h.textContent = p.title;
    const meta = document.createElement("p");
    meta.className = "adm-meta";
    const badge = document.createElement("span");
    badge.className = `adm-badge${p.draft ? " draft" : ""}`;
    badge.textContent = p.draft ? "Draft" : "Live";
    meta.append(badge, `${p.rideAt ? `Ride ${p.rideAt.replace("T", " ")} · ` : ""}${fmt(p.date)}${p.youtube ? " · video" : ""}${p.link ? ` · shared from ${p.linkSite || "another site"}` : ""}${p.author ? ` · by ${p.author}` : ""}`);
    info.append(h, meta);

    const btns = document.createElement("div");
    btns.className = "adm-btns";
    if (!p.draft) {
      const view = document.createElement("a");
      view.className = "btn btn-line-dark adm-small";
      view.href = `/stories/${encodeURIComponent(p.id)}`;
      view.target = "_blank"; view.rel = "noopener";
      view.textContent = "View";
      view.setAttribute("aria-label", `View “${p.title}”`);
      btns.append(view);
    }
    const edit = document.createElement("button");
    edit.type = "button"; edit.className = "btn btn-line-dark adm-small"; edit.textContent = "Edit";
    edit.setAttribute("aria-label", `Edit “${p.title}”`);
    edit.addEventListener("click", () => openEditor(p));
    const del = document.createElement("button");
    del.type = "button"; del.className = "btn btn-line-dark adm-small"; del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete “${p.title}”`);
    del.addEventListener("click", () => remove(p));
    btns.append(edit, del);

    li.append(thumb, info, btns);
    list.append(li);
  }
}

async function loadPosts() {
  posts = (await api("/admin/api/posts")).posts || [];
  renderList();
}

async function remove(p) {
  if (!confirm(`Delete “${p.title}”? This can't be undone.`)) return;
  try {
    await api(`/admin/api/posts/${encodeURIComponent(p.id)}`, { method: "DELETE" });
    notice(`Deleted “${p.title}”.`, true);
    await loadPosts();
  } catch (e) { notice(e.message); }
}

function setPhotoPreview(src) {
  const img = $("photo-preview");
  img.hidden = !src;
  if (src) img.src = src; else img.removeAttribute("src");
  $("photo-remove").hidden = !src;
  $("alt-label").hidden = $("f-alt").hidden = !src;
}

function setYtPreview() {
  const id = ytId($("f-youtube").value);
  const img = $("yt-preview");
  img.hidden = !id;
  if (id) { img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; img.alt = "Video thumbnail"; }
}

function openEditor(p = null) {
  editing = p;
  newPhoto = null;
  keepPhoto = Boolean(p && p.photo);
  notice("");
  $("editor-title").textContent = p ? "Edit post" : "New post";
  $("f-title").value = p ? p.title : "";
  $("f-date").value = p ? p.date : new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $("f-youtube").value = p && p.youtube ? `https://youtu.be/${p.youtube}` : "";
  $("f-body").value = p ? p.body : "";
  $("f-alt").value = p ? p.photoAlt || "" : "";
  $("f-link").value = p && p.link ? p.link : "";
  $("f-linksite").value = p ? p.linkSite || "" : "";
  $("f-linkdesc").value = p ? p.linkDesc || "" : "";
  linkImage = "";
  $("link-img-note").textContent = "";
  $("link-card").hidden = !(p && p.link);
  $("f-isride").checked = Boolean(p && p.rideAt);
  $("f-rideat").value = p && p.rideAt ? p.rideAt : "";
  $("f-ridewhere").value = p ? p.rideWhere || "" : "";
  $("ride-fields").hidden = !$("f-isride").checked;
  $("f-photo").value = "";
  $("form-error").textContent = "";
  $("publish").textContent = p && !p.draft ? "Save changes" : "Publish";
  setPhotoPreview(p && p.photo);
  setYtPreview();
  show("editor");
}

async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) throw new Error("Couldn't open that photo. Try a JPG or PNG.");
  const max = 2000;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

async function save(draft) {
  $("form-error").textContent = "";
  const title = $("f-title").value.trim();
  const yt = $("f-youtube").value.trim();
  if (!title) { $("form-error").textContent = "Give the post a title."; $("f-title").focus(); return; }
  const isRide = $("f-isride").checked;
  if (isRide && !$("f-rideat").value) { $("form-error").textContent = "Pick the ride's date and start time."; $("f-rideat").focus(); return; }
  if ((newPhoto || keepPhoto) && !$("f-alt").value.trim()) { $("form-error").textContent = "Describe the photo for people who can't see it."; $("f-alt").focus(); return; }
  if (yt && !ytId(yt)) { $("form-error").textContent = "That YouTube link doesn't look right. Copy it from the video's Share button."; $("f-youtube").focus(); return; }
  const buttons = [$("publish"), $("draft")];
  buttons.forEach((b) => (b.disabled = true));
  const label = $("publish").textContent;
  if (!draft) $("publish").textContent = "Saving…";
  try {
    const { post } = await api("/admin/api/posts", {
      method: "POST",
      body: JSON.stringify({
        id: editing && editing.id,
        title,
        date: $("f-date").value,
        youtube: yt,
        body: $("f-body").value,
        photo: newPhoto,
        keepPhoto: !newPhoto && keepPhoto,
        photoAlt: $("f-alt").value,
        link: $("f-link").value.trim(),
        linkSite: $("f-linksite").value,
        linkDesc: $("f-linkdesc").value,
        linkImage,
        rideAt: isRide ? $("f-rideat").value : "",
        rideWhere: isRide ? $("f-ridewhere").value : "",
        draft,
      }),
    });
    await loadPosts();
    show("posts");
    notice(draft ? `Saved “${post.title}” as a draft.` : `“${post.title}” is live on the site.`, true);
  } catch (e) {
    $("form-error").textContent = e.message;
  } finally {
    buttons.forEach((b) => (b.disabled = false));
    $("publish").textContent = label;
  }
}

let ticket = "";
function codeStep(on) {
  $("step-user").hidden = on; $("step-pass").hidden = on; $("step-code").hidden = !on;
  $("signin-go").textContent = on ? "Verify" : "Sign in";
  if (on) { $("otp").value = ""; $("otp").focus(); }
}
$("signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("signin-error").textContent = "";
  try {
    if (ticket) {
      const code = $("otp").value.trim();
      if (!code) { $("otp").focus(); return; }
      let r;
      try { r = await api("/admin/api/login/code", { method: "POST", body: JSON.stringify({ ticket, code }) }); }
      catch (err) { if (/timed out/.test(err.message)) { ticket = ""; codeStep(false); } throw err; }
      ticket = ""; codeStep(false);
      await start();
      if (r.usedRecovery) notice(`You used a recovery code. ${r.recoveryLeft} left. Get new ones under My account if you're running low.`, r.recoveryLeft > 2);
      return;
    }
    if (!$("pw").value) { $("signin-error").textContent = "Enter the password."; $("pw").focus(); return; }
    const r = await api("/admin/api/login", { method: "POST", body: JSON.stringify({ username: $("user").value.trim(), password: $("pw").value }) });
    $("pw").value = "";
    if (r.twoStep) { ticket = r.ticket; codeStep(true); return; }
    await start();
  } catch (err) {
    $("signin-error").textContent = err.message;
  }
});

$("signout").addEventListener("click", async () => {
  await api("/admin/api/logout", { method: "POST" }).catch(() => {});
  notice("");
  show("signin");
});

$("new").addEventListener("click", () => openEditor());

$("tpl-rotw").addEventListener("click", () => {
  const title = $("f-title"), body = $("f-body");
  if (!/^rider of the week/i.test(title.value)) title.value = `Rider of the week: ${title.value}`.trim();
  if (!body.value.trim()) {
    body.value = "[First name] led the club's Strava board this week.\n\nWhat they rode:\n\nBest moment:\n\nWhat's next:";
  }
  title.focus();
  title.setSelectionRange(title.value.length, title.value.length);
});
$("cancel").addEventListener("click", () => { notice(""); show("posts"); });
$("draft").addEventListener("click", () => save(true));
$("form").addEventListener("submit", (e) => { e.preventDefault(); save(false); });
$("f-youtube").addEventListener("input", setYtPreview);

$("link-get").addEventListener("click", async () => {
  const link = $("f-link").value.trim();
  $("form-error").textContent = "";
  if (!link) { $("f-link").focus(); return; }
  const btn = $("link-get");
  btn.disabled = true;
  btn.textContent = "Getting…";
  try {
    const p = await api("/admin/api/preview", { method: "POST", body: JSON.stringify({ link }) });
    $("f-link").value = p.link;
    if (!$("f-title").value.trim()) $("f-title").value = p.title;
    $("f-linksite").value = p.site;
    $("f-linkdesc").value = p.description;
    linkImage = p.image || "";
    $("link-img-note").textContent = linkImage && !newPhoto && !keepPhoto
      ? "The article's picture will be saved with the post. Choose your own photo below to use that instead."
      : "";
    $("link-card").hidden = false;
  } catch (e) {
    $("form-error").textContent = e.message;
    $("link-card").hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Get preview";
  }
});

$("f-isride").addEventListener("change", () => {
  $("ride-fields").hidden = !$("f-isride").checked;
  if ($("f-isride").checked) {
    $("f-rideat").focus();
    $("link-help").textContent = "Paste the Strava event link so riders can RSVP there.";
  }
});

$("link-remove").addEventListener("click", () => {
  $("f-link").value = "";
  $("f-linksite").value = "";
  $("f-linkdesc").value = "";
  linkImage = "";
  $("link-card").hidden = true;
});

$("f-photo").addEventListener("change", async () => {
  const file = $("f-photo").files[0];
  if (!file) return;
  $("form-error").textContent = "";
  try {
    newPhoto = await shrink(file);
    setPhotoPreview(newPhoto);
    $("f-alt").focus();
  } catch (e) {
    $("form-error").textContent = e.message;
  }
});

$("photo-remove").addEventListener("click", () => {
  newPhoto = null;
  keepPhoto = false;
  $("f-photo").value = "";
  $("f-alt").value = "";
  setPhotoPreview(null);
});

async function start() {
  try {
    const s = await api("/admin/api/session");
    me = s.user;
    $("who").textContent = `Signed in as ${me.name}`;
    if (me.mustChange || me.needsTwoStep) { openAccount(true); return; }
    await loadPosts();
    show("posts");
    if (!s.persistent) notice("Heads up: this server has no storage volume, so posts and photos will be wiped the next time the site is redeployed. Add a Railway volume mounted at /data to keep them.");
  } catch (e) {
    if (!$("signin").hidden || !/Signed out/.test(e.message)) notice(/Signed out/.test(e.message) ? "" : e.message);
    show("signin");
  }
}

start();


// ---------- people and passwords ----------
function tempNote(person, password, verb) {
  const t = $("temp");
  t.replaceChildren();
  const p1 = document.createElement("p");
  p1.textContent = `${verb} ${person.name}. Send them these details privately (not in a group chat). They'll pick their own password when they first sign in.`;
  const p2 = document.createElement("p");
  p2.className = "adm-creds";
  p2.textContent = `Site: ${location.origin}/admin\nUsername: ${person.username}\nTemporary password: ${password}`;
  const copy = document.createElement("button");
  copy.type = "button"; copy.className = "btn btn-line-dark adm-small"; copy.textContent = "Copy details";
  copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(p2.textContent); copy.textContent = "Copied"; } catch {} });
  t.append(p1, p2, copy);
  t.hidden = false;
  t.focus();
}

async function loadPeople() {
  const { people } = await api("/admin/api/people");
  loadSettings().catch(() => {});
  const list = $("people-list");
  list.replaceChildren();
  if (!people.length) {
    const li = document.createElement("li");
    li.className = "adm-help";
    li.textContent = "No one has their own login yet. Add people below. The club password keeps working as the owner's key.";
    list.append(li);
  }
  for (const p of people) {
    const li = document.createElement("li");
    li.className = "adm-item adm-person";
    const info = document.createElement("div");
    const h = document.createElement("h2");
    h.textContent = p.name;
    const meta = document.createElement("p");
    meta.className = "adm-meta";
    meta.textContent = `${p.username} · ${p.role === "owner" ? "Owner" : "Editor"} · two-step ${p.twoStep ? "on" : "off"}${p.mustChange ? " · hasn't set their password yet" : ""}`;
    info.append(h, meta);
    const btns = document.createElement("div");
    btns.className = "adm-btns";
    const reset = document.createElement("button");
    reset.type = "button"; reset.className = "btn btn-line-dark adm-small"; reset.textContent = "Reset password";
    reset.setAttribute("aria-label", `Reset ${p.name}'s password`);
    reset.addEventListener("click", async () => {
      if (!confirm(`Give ${p.name} a new temporary password? Their old one stops working, and their two-step sign-in is turned off so they can set it up on a new phone.`)) return;
      try { const r = await api(`/admin/api/people/${p.id}/reset`, { method: "POST" }); tempNote(r.person, r.password, "New temporary password for"); await loadPeople(); }
      catch (e) { notice(e.message); }
    });
    const del = document.createElement("button");
    del.type = "button"; del.className = "btn btn-line-dark adm-small"; del.textContent = "Remove";
    del.setAttribute("aria-label", `Remove ${p.name}`);
    del.addEventListener("click", async () => {
      if (!confirm(`Remove ${p.name}? They won't be able to sign in. Their posts stay up.`)) return;
      try { await api(`/admin/api/people/${p.id}`, { method: "DELETE" }); notice(`Removed ${p.name}.`, true); await loadPeople(); }
      catch (e) { notice(e.message); }
    });
    btns.append(reset, del);
    const spacer = document.createElement("span");
    spacer.className = "adm-avatar"; spacer.setAttribute("aria-hidden", "true");
    spacer.textContent = p.name.slice(0, 1).toUpperCase();
    li.append(spacer, info, btns);
    list.append(li);
  }
}

$("nav-people").addEventListener("click", async () => {
  notice(""); $("temp").hidden = true;
  try { await loadPeople(); show("people"); } catch (e) { notice(e.message); }
});
$("people-back").addEventListener("click", () => { $("temp").hidden = true; show("posts"); });
$("person-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("person-error").textContent = "";
  try {
    const r = await api("/admin/api/people", { method: "POST", body: JSON.stringify({ name: $("p-name").value, username: $("p-user").value, role: $("p-role").value }) });
    $("p-name").value = ""; $("p-user").value = ""; $("p-role").value = "editor";
    await loadPeople();
    tempNote(r.person, r.password, "Added");
  } catch (err) { $("person-error").textContent = err.message; }
});

$("nav-account").addEventListener("click", () => { notice(""); openAccount(false); });
$("account-cancel").addEventListener("click", () => show("posts"));
$("account-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("account-error").textContent = "";
  try {
    await api("/admin/api/password", { method: "POST", body: JSON.stringify({ current: $("pw-current").value, next: $("pw-next").value }) });
    $("pw-current").value = ""; $("pw-next").value = "";
    me.mustChange = false;
    notice("Your new password is saved.", true);
    if (me.needsTwoStep) { openAccount(true); return; }
    await loadPosts();
    show("posts");
  } catch (err) { $("account-error").textContent = err.message; }
});


// ---------- my account: password and two-step sign-in ----------
function openAccount(forced) {
  if (!me) return;
  show("account");
  const mustPw = me.mustChange;
  $("account-form").hidden = !mustPw && forced;
  $("pw-heading").hidden = !mustPw && forced;
  $("account-cancel").hidden = forced;
  $("account-help").textContent = mustPw
    ? "You're using a temporary password. Pick a new one only you know (at least 10 characters)."
    : forced ? "The club requires two-step sign-in. Turn it on below to keep posting." : "Pick a password only you know. Use at least 10 characters.";
  $("twostep-card").hidden = me.club || (mustPw && forced);
  paintTwoStep();
}
function paintTwoStep() {
  $("ts-error").textContent = "";
  $("ts-setup").hidden = true; $("ts-codes").hidden = true;
  $("ts-off").hidden = !!me.twoStep; $("ts-on").hidden = !me.twoStep;
  $("ts-offbox").hidden = !!me.needsTwoStep;
  $("ts-status").textContent = me.twoStep
    ? `On. You'll enter a code from your authenticator app when you sign in on a new device. ${me.recoveryLeft} recovery codes left.`
    : "Off. Turn it on so a stolen password isn't enough to get in.";
}
function showCodes(codes) {
  $("ts-setup").hidden = true; $("ts-off").hidden = true; $("ts-on").hidden = true;
  $("ts-codes").hidden = false;
  $("ts-status").textContent = "On. You'll enter a code from your authenticator app when you sign in on a new device.";
  const text = codes.join("\n");
  $("ts-codelist").textContent = text;
  const a = $("ts-download");
  if (a.dataset.url) URL.revokeObjectURL(a.dataset.url);
  a.dataset.url = URL.createObjectURL(new Blob([`CyBlime admin recovery codes for ${me.username}\nEach code works once.\n\n${text}\n`], { type: "text/plain" }));
  a.href = a.dataset.url;
}
$("ts-start").addEventListener("click", async () => {
  $("ts-error").textContent = "";
  try {
    const s = await api("/admin/api/2fa/start", { method: "POST" });
    $("ts-off").hidden = true; $("ts-setup").hidden = false;
    $("ts-key").textContent = s.secret.replace(/(.{4})/g, "$1 ").trim();
    const { default: qrcode } = await import("/sprint/vendor/qrcode.js");
    const q = qrcode(0, "M"); q.addData(s.uri); q.make();
    const n = q.getModuleCount(), c = $("ts-qr"), cell = Math.floor(220 / (n + 8)), size = cell * (n + 8);
    c.width = size; c.height = size;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size); g.fillStyle = "#000";
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + 4) * cell, (r + 4) * cell, cell, cell);
    $("ts-code").focus();
  } catch (e) { $("ts-error").textContent = e.message; }
});
$("ts-finish").addEventListener("click", async () => {
  $("ts-error").textContent = "";
  try {
    const r = await api("/admin/api/2fa/finish", { method: "POST", body: JSON.stringify({ code: $("ts-code").value.trim() }) });
    $("ts-code").value = "";
    me.twoStep = true; me.needsTwoStep = false; me.recoveryLeft = r.codes.length;
    showCodes(r.codes);
  } catch (e) { $("ts-error").textContent = e.message; }
});
$("ts-copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("ts-codelist").textContent); $("ts-copy").textContent = "Copied"; } catch {} });
$("ts-done").addEventListener("click", async () => { $("ts-codelist").textContent = ""; await loadPosts(); show("posts"); notice("Two-step sign-in is on.", true); });
$("ts-newcodes").addEventListener("click", async () => {
  $("ts-error").textContent = "";
  try {
    const r = await api("/admin/api/2fa/recovery", { method: "POST", body: JSON.stringify({ code: $("ts-oncode").value.trim() }) });
    $("ts-oncode").value = ""; me.recoveryLeft = r.codes.length; showCodes(r.codes);
  } catch (e) { $("ts-error").textContent = e.message; }
});
$("ts-turnoff").addEventListener("click", async () => {
  $("ts-error").textContent = "";
  if (!confirm("Turn off two-step sign-in? Your password alone will open your account.")) return;
  try {
    await api("/admin/api/2fa/off", { method: "POST", body: JSON.stringify({ password: $("ts-offpw").value, code: $("ts-oncode").value.trim() }) });
    $("ts-offpw").value = ""; $("ts-oncode").value = "";
    me.twoStep = false; me.recoveryLeft = 0; paintTwoStep();
  } catch (e) { $("ts-error").textContent = e.message; }
});

// ---------- club sign-in settings (owners) ----------
async function loadSettings() {
  const s = await api("/admin/api/settings");
  $("s-club").checked = s.clubLogin; $("s-require").checked = s.require2fa;
}
$("s-save").addEventListener("click", async () => {
  $("s-error").textContent = "";
  if (!$("s-club").checked && me.club && !confirm("Turn off the club password? You'll be signed out and must use your own owner login with two-step sign-in.")) return;
  try {
    await api("/admin/api/settings", { method: "POST", body: JSON.stringify({ clubLogin: $("s-club").checked, require2fa: $("s-require").checked }) });
    notice("Sign-in settings saved.", true);
    if (me.club && !$("s-club").checked) { show("signin"); }
  } catch (e) { $("s-error").textContent = e.message; await loadSettings().catch(() => {}); }
});
