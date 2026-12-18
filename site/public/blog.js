// Blog list with the All / Posts / Videos switch.
(() => {
  const { el, fmtDate } = window.Cy;
  const feed = document.getElementById("feed");
  const status = document.getElementById("status");
  const buttons = [...document.querySelectorAll(".switch button")];
  let posts = null;

  const params = new URLSearchParams(location.search);
  let kind = ["blog", "video"].includes(params.get("show")) ? params.get("show") : "";

  function card(post, i) {
    const isVideo = post.kind === "video";
    const href = `/blog/${post.slug}`;
    const media = post.cover_url
      ? el("img", { src: post.cover_url, alt: "", loading: i < 2 ? "eager" : "lazy" })
      : el("span", { class: "feed-blank", "aria-hidden": "true" });
    return el("li", { class: `feed-item ${isVideo ? "is-video" : "is-post"}${i === 0 ? " lead" : ""}` },
      el("a", { href, class: "feed-media", tabindex: "-1", "aria-hidden": "true" },
        media,
        isVideo ? el("span", { class: "play", "aria-hidden": "true" }) : null),
      el("div", { class: "feed-text" },
        el("p", { class: "feed-meta" },
          el("span", { class: "tag", text: isVideo ? "Video" : "Post" }),
          el("time", { datetime: post.published_at || "", text: fmtDate(post.published_at) })),
        el("h2", {}, el("a", { href, text: post.title })),
        post.summary ? el("p", { class: "feed-sum", text: post.summary }) : null));
  }

  function render() {
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
    feed.replaceChildren();
    if (!posts) return;
    const shown = posts.filter((p) => !kind || p.kind === kind);
    if (!shown.length) {
      status.textContent = kind === "video"
        ? "No videos yet. Check back after the next ride."
        : kind === "blog" ? "No posts yet. Check back after the next ride." : "Nothing here yet. Check back after the next ride.";
      return;
    }
    status.textContent = "";
    shown.forEach((p, i) => feed.append(card(p, i)));
  }

  buttons.forEach((b) => b.addEventListener("click", () => {
    kind = b.dataset.kind;
    const q = kind ? `?show=${kind}` : "";
    history.replaceState(null, "", `/blog${q}`);
    render();
  }));

  status.textContent = "Loading…";
  fetch("/api/posts")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((data) => { posts = data.posts || []; render(); })
    .catch(() => { status.textContent = "The blog didn't load. Refresh the page to try again."; });
  render();
})();
