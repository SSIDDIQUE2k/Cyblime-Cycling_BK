// Admin: sign in, list, write/edit, upload, delete.
(() => {
  const { el, fmtDate } = window.Cy;
  const $ = (id) => document.getElementById(id);
  const views = ["login", "setup", "list", "editor"];
  const msg = $("msg");
  let posts = [];
  let editing = null; // post being edited, or null for new

  function show(view) {
    views.forEach((v) => { $(v).hidden = v !== view; });
    $("signout").hidden = view === "login" || view === "setup";
  }
  const say = (text, isError = false) => {
    msg.textContent = text || "";
    if (isError && text) msg.focus();
  };

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/api/admin/login") { show("login"); throw new Error(data.error || "Sign in again."); }
    if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
    return data;
  }

  // ---------- list
  async function loadList() {
    const data = await api("/api/admin/posts");
    posts = data.posts;
    const rows = $("rows");
    rows.replaceChildren();
    $("empty").hidden = posts.length > 0;
    $("table-wrap").hidden = posts.length === 0;
    for (const p of posts) {
      const del = el("button", { type: "button", class: "link-btn danger", text: "Delete" });
      del.addEventListener("click", async () => {
        if (del.dataset.armed !== "1") {
          del.dataset.armed = "1";
          del.textContent = "Delete for good?";
          setTimeout(() => { del.dataset.armed = ""; del.textContent = "Delete"; }, 4000);
          return;
        }
        try {
          await api(`/api/admin/posts/${p.id}`, { method: "DELETE" });
          say(`Deleted “${p.title}”.`);
          loadList();
        } catch (e) { say(e.message); }
      });
      const edit = el("button", { type: "button", class: "link-btn", text: "Edit" });
      edit.addEventListener("click", () => openEditor(p));
      rows.append(el("tr", {},
        el("td", {}, p.published ? el("a", { href: `/blog/${p.slug}`, text: p.title }) : p.title),
        el("td", { text: p.kind === "video" ? "Video" : "Post" }),
        el("td", {}, el("span", { class: `pill ${p.published ? "live" : "draft"}`, text: p.published ? "On the site" : "Draft" })),
        el("td", { text: fmtDate(p.updated_at) }),
        el("td", { class: "row-actions" }, edit, del)));
    }
    show("list");
  }

  // ---------- editor
  const form = $("editor");
  function setKind(kind) {
    form.querySelector(`input[name=kind][value=${kind}]`).checked = true;
    form.classList.toggle("is-video", kind === "video");
    $("body-label").textContent = kind === "video" ? "Description" : "Post";
    $("body-opt").textContent = kind === "video" ? "optional" : "";
  }
  form.querySelectorAll("input[name=kind]").forEach((r) => r.addEventListener("change", () => setKind(r.value)));

  function openEditor(post, kind = "blog") {
    editing = post || null;
    form.reset();
    say("");
    $("editor-title").textContent = post ? `Edit “${post.title}”` : kind === "video" ? "Add a video" : "Write a post";
    setKind(post ? post.kind : kind);
    if (post) {
      $("f-title").value = post.title;
      $("f-summary").value = post.summary;
      $("f-video").value = post.video ? post.video.url : "";
      $("f-cover").value = post.cover_url && !post.cover_url.includes("i.ytimg.com") ? post.cover_url : "";
      $("f-cover-alt").value = post.cover_alt || "";
      $("f-captions").value = post.captions_url || "";
      $("f-body").value = post.body;
      $("f-published").checked = post.published;
    }
    $("save").textContent = editing ? "Save changes" : "Save";
    show("editor");
    $("f-title").focus();
  }

  function upload(file, bar) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/admin/upload");
      xhr.setRequestHeader("Content-Type", file.type);
      bar.hidden = false;
      bar.value = 0;
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) bar.value = Math.round((e.loaded / e.total) * 100); };
      xhr.onload = () => {
        bar.hidden = true;
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data.url);
        else reject(new Error(data.error || "The upload didn't finish. Try again."));
      };
      xhr.onerror = () => { bar.hidden = true; reject(new Error("The upload didn't finish. Check your connection and try again.")); };
      xhr.send(file);
    });
  }

  async function uploadIfChosen(input, urlField, bar, label) {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) throw new Error(`That ${label} is over 50 MB. Upload it to YouTube and paste the link instead.`);
    say(`Uploading ${label}…`);
    urlField.value = await upload(file, bar);
    input.value = "";
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const save = $("save");
    save.disabled = true;
    try {
      const kind = form.querySelector("input[name=kind]:checked").value;
      if (kind === "video") await uploadIfChosen($("f-video-file"), $("f-video"), $("video-progress"), "video");
      if (kind === "video") await uploadIfChosen($("f-captions-file"), $("f-captions"), $("video-progress"), "captions file");
      await uploadIfChosen($("f-cover-file"), $("f-cover"), $("cover-progress"), "image");
      const payload = {
        kind,
        title: $("f-title").value,
        summary: $("f-summary").value,
        body: $("f-body").value,
        video_url: kind === "video" ? $("f-video").value : "",
        cover_url: $("f-cover").value,
        cover_alt: $("f-cover-alt").value,
        captions_url: kind === "video" ? $("f-captions").value : "",
        published: $("f-published").checked,
      };
      say("Saving…");
      const saved = editing
        ? await api(`/api/admin/posts/${editing.id}`, { method: "PUT", body: JSON.stringify(payload) })
        : await api("/api/admin/posts", { method: "POST", body: JSON.stringify(payload) });
      await loadList();
      say(saved.published ? `Saved. “${saved.title}” is on the site.` : `Saved “${saved.title}” as a draft.`);
    } catch (err) {
      say(err.message, true);
    } finally {
      save.disabled = false;
    }
  });

  $("cancel").addEventListener("click", () => { say(""); show("list"); });
  $("new-post").addEventListener("click", () => openEditor(null, "blog"));
  $("new-video").addEventListener("click", () => openEditor(null, "video"));

  // ---------- auth
  $("login").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: $("pw").value }) });
      $("pw").value = "";
      say("");
      await loadList();
    } catch (err) { say(err.message, true); }
  });
  $("signout").addEventListener("click", async () => {
    await api("/api/admin/logout", { method: "POST" }).catch(() => {});
    say("Signed out.");
    show("login");
  });

  api("/api/admin/status").then((s) => {
    if (!s.ready) return show("setup");
    if (!s.signed_in) return show("login");
    loadList().catch((e) => say(e.message));
  }).catch(() => say("The admin didn't load. Refresh the page to try again."));
})();
