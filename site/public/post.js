// Single post or video page.
(() => {
  const { el, fmtDate, body, player } = window.Cy;
  const article = document.getElementById("article");
  const slug = location.pathname.split("/").filter(Boolean)[1] || "";

  function notFound() {
    article.replaceChildren(
      el("h1", { text: "That post isn't here" }),
      el("p", { text: "It may have been taken down or the link is wrong." }),
      el("a", { class: "btn btn-orange", href: "/blog", text: "See all posts and videos" }));
    article.removeAttribute("aria-busy");
  }

  fetch(`/api/posts/${encodeURIComponent(slug)}`)
    .then((r) => (r.status === 404 ? null : r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((post) => {
      if (!post) return notFound();
      document.title = `${post.title} · Cyblime Cycling Club`;
      const isVideo = post.kind === "video";
      article.replaceChildren(
        el("p", { class: "feed-meta" },
          el("span", { class: `tag${isVideo ? " video" : ""}`, text: isVideo ? "Video" : "Post" }),
          el("time", { datetime: post.published_at || "", text: fmtDate(post.published_at) })),
        el("h1", { text: post.title }),
        post.summary ? el("p", { class: "post-sum", text: post.summary }) : null,
        isVideo ? player(post.video, post.title, post.captions_url) : (post.cover_url ? el("img", { class: "post-cover", src: post.cover_url, alt: post.cover_alt || "" }) : null),
        el("div", { class: "post-body" }, body(post.body)));
      if (!isVideo && post.video) article.querySelector(".post-body").after(player(post.video, post.title, post.captions_url));
      article.removeAttribute("aria-busy");
    })
    .catch(() => {
      article.replaceChildren(el("p", { class: "blog-status", text: "This post didn't load. Refresh the page to try again." }));
      article.removeAttribute("aria-busy");
    });
})();
