const box = document.getElementById("post");
const status = document.getElementById("post-status");

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids);
  return n;
}

function renderBody(text) {
  const frag = document.createDocumentFragment();
  for (const para of text.split(/\n{2,}/)) {
    if (!para.trim()) continue;
    const p = el("p");
    para.split("\n").forEach((line, i) => {
      if (i) p.append(el("br"));
      let last = 0;
      for (const m of line.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g)) {
        p.append(line.slice(last, m.index));
        p.append(el("a", { href: m[0], rel: "noopener", textContent: m[0].replace(/^https?:\/\/(www\.)?/, "") }));
        last = m.index + m[0].length;
      }
      p.append(line.slice(last));
    });
    frag.append(p);
  }
  return frag;
}

function video(id, title) {
  const wrap = el("div", { className: "post-video" });
  const btn = el("button", { type: "button", ariaLabel: `Play video: ${title}` },
    el("img", { src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, alt: "", loading: "lazy" }),
    el("span", { className: "play", textContent: "Play video" }));
  btn.addEventListener("click", () => {
    const f = el("iframe", {
      src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`,
      title,
      allow: "accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen",
      allowFullscreen: true,
    });
    btn.replaceWith(f);
    f.focus();
  });
  wrap.append(btn);
  return wrap;
}

(async () => {
  const id = new URLSearchParams(location.search).get("id") || "";
  let post = null;
  try {
    const r = await fetch("/api/posts", { cache: "no-cache" });
    if (r.ok) post = ((await r.json()).posts || []).find((p) => p.id === id) || null;
  } catch {}
  if (!post) {
    status.textContent = "That story isn't here anymore.";
    return;
  }
  document.title = `${post.title} · CyBlime Cycling Club`;
  const t = new Date(`${post.date}T12:00:00`);
  status.remove();
  box.append(
    el("time", { dateTime: post.date, textContent: isNaN(t) ? "" : t.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) }),
    el("h1", { textContent: post.title }),
  );
  if (post.rideAt) {
    const [d, t] = post.rideAt.split("T");
    const [y, mo, da] = d.split("-").map(Number);
    const [h, mi] = t.split(":").map(Number);
    const when = new Date(y, mo - 1, da, h, mi);
    box.append(el("p", { className: "post-ride" },
      el("strong", { textContent: `${when.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} at ${when.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` }),
      ...(post.rideWhere ? [el("br"), document.createTextNode(`Meet at ${post.rideWhere}`)] : [])));
  }
  if (post.youtube) box.append(video(post.youtube, post.title));
  if (post.photo) box.append(el("img", { className: "post-photo", src: post.photo, alt: post.photoAlt || "" }));
  if (post.body) box.append(el("div", { className: "post-body" }, renderBody(post.body)));
  if (post.link) {
    const site = post.linkSite || new URL(post.link).hostname.replace(/^www\./, "");
    const card = el("a", { className: "post-article", href: post.link, target: "_blank", rel: "noopener noreferrer" },
      el("span", { className: "post-article-site", textContent: post.rideAt ? `Ride on ${site}` : `Article from ${site}` }),
      ...(post.linkDesc ? [el("span", { className: "post-article-desc", textContent: post.linkDesc })] : []),
      el("span", { className: "post-article-go", textContent: post.rideAt ? "RSVP on Strava" : `Read it on ${site}` }));
    box.append(card);
  }
})();
