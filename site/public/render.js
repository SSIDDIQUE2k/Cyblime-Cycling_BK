// Shared rendering helpers. Everything is built with DOM APIs — no innerHTML —
// so text from the admin can never inject markup.
window.Cy = (() => {
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null) n.append(k);
    return n;
  };

  const dateFmt = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" });
  const fmtDate = (iso) => (iso ? dateFmt.format(new Date(iso)) : "");

  // Inline: **bold**, *italic*, [text](https://link)
  function inline(text) {
    const out = [];
    const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      if (m[1]) out.push(el("strong", { text: m[1] }));
      else if (m[2]) out.push(el("em", { text: m[2] }));
      else out.push(el("a", { href: m[4], rel: "noopener", text: m[3] }));
      last = re.lastIndex;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  // Blocks: blank line = new paragraph, "## " heading, "- " list, "> " quote.
  function body(text) {
    const frag = document.createDocumentFragment();
    for (const block of String(text || "").replace(/\r/g, "").split(/\n{2,}/)) {
      const lines = block.split("\n").filter((l) => l.trim());
      if (!lines.length) continue;
      if (lines[0].startsWith("## ")) {
        frag.append(el("h2", {}, inline(lines[0].slice(3))));
        if (lines.length > 1) frag.append(el("p", {}, inline(lines.slice(1).join(" "))));
      } else if (lines.every((l) => /^[-*] /.test(l))) {
        frag.append(el("ul", {}, lines.map((l) => el("li", {}, inline(l.slice(2))))));
      } else if (lines.every((l) => l.startsWith("> "))) {
        frag.append(el("blockquote", {}, el("p", {}, inline(lines.map((l) => l.slice(2)).join(" ")))));
      } else {
        const p = el("p");
        lines.forEach((l, i) => { if (i) p.append(el("br")); p.append(...inline(l)); });
        frag.append(p);
      }
    }
    return frag;
  }

  function player(video, title) {
    if (!video) return null;
    if (video.source === "youtube") {
      return el("div", { class: "player wide" },
        el("iframe", {
          src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.id)}`,
          title: `Video: ${title}`,
          allow: "accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen",
          allowfullscreen: true, loading: "lazy", referrerpolicy: "strict-origin-when-cross-origin",
        }));
    }
    if (video.source === "instagram") {
      return el("div", { class: "player tall" },
        el("iframe", {
          src: `https://www.instagram.com/reel/${encodeURIComponent(video.id)}/embed`,
          title: `Instagram video: ${title}`, loading: "lazy", scrolling: "no",
        }));
    }
    return el("div", { class: "player wide" },
      el("video", { src: video.url, controls: true, playsinline: true, preload: "metadata" }));
  }

  return { el, fmtDate, body, player };
})();
