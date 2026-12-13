export const DOMAIN = "https://www.manhwatoon.com";
export const CDN = "https://cdn.manhwatoon.com";

const card = (slug, title, image, extra = "") => `<article class="ember-card"><div class="ember-cover-wrap"><a class="ember-card-cover" href="${DOMAIN}/manhwa/${slug}/" aria-label="${title}"><img src="${image}" alt="" loading="lazy" /></a><div class="ember-card-badges"></div></div><h3><a href="${DOMAIN}/manhwa/${slug}/">${title}</a></h3><p class="ember-card-time">Updated 2 days ago</p><div class="ember-card-stats"><span title="Rating">★ 4.8</span><span class="ember-card-count" title="Total chapters">36</span></div>${extra}</article>`;

const chapterLinks = (slug, chapterId, label) =>
  `<div class="ember-card-chapters"><div class="chapter-item"><span class="chapter font-meta"><a href="${DOMAIN}/manhwa/${slug}/${chapterId}/" class="btn-link">${label}</a></span></div></div>`;

export const homePage = `<!DOCTYPE html><html><body>
<section class="ember-home"><div class="ember-card-grid ember-rail" id="ember-popular">
  ${card("popular-one", "Popular One", CDN + "/popular-one.jpg")}
  ${card("popular-two", "Popular Two", CDN + "/popular-two.jpg")}
</div><div class="ember-card-grid ember-rail" id="ember-new">
  ${card("new-one", "New One", CDN + "/new-one.jpg")}
  ${card("new-two", "New Two", CDN + "/new-two.jpg")}
</div></section>
<div class="ember-home-bottom"><section class="ember-latest"><header><h2>Recently updated</h2></header><div class="ember-card-grid">
  ${card("secret-no-disclosure", "Secret: No Disclosure", CDN + "/secret.jpg", chapterLinks("secret-no-disclosure", "secret-no-disclosure-chapter-8", "Chapter 8"))}
  ${card("love-and-risk", "Love and Risk", CDN + "/love.jpg", chapterLinks("love-and-risk", "love-and-risk-chapter-12", "Chapter 12"))}
</div></section></div>
</body></html>`;

export const titlePage = `<!DOCTYPE html><html><body>
<div class="mt-detail-cover"><img src="${CDN}/New-Town-Massage-1319.jpg" alt="New Town Massage" /></div>
<div class="mt-detail-info"><h1>New Town Massage</h1>
  <div class="mt-creators"><a href="${DOMAIN}/author/studio/"><span>Author</span> Studio Nine</a>
  <a href="${DOMAIN}/artist/ink/"><span>Artist</span> Ink Line</a></div>
  <div class="mt-status-pill"><span>●</span> OnGoing</div>
  <div class="mt-detail-rating"><strong>4.8</strong> <span>out of 5</span></div>
  <div class="mt-detail-genres"><a href="${DOMAIN}/manhwa-genre/adult/">Adult</a><a href="${DOMAIN}/manhwa-genre/drama/">Drama</a></div>
</div>
<div class="summary__content"><p>A masseur gets more than he bargained for.</p></div>
<details class="mt-information"><dl><dt>Status</dt><dd>OnGoing</dd><dt>Type</dt><dd>Manhwa</dd><dt>Chapters</dt><dd>36</dd></dl></details>
<div id="manga-chapters-holder" data-id="1319"></div>
</body></html>`;

export const chapterListPage = `<!DOCTYPE html><html><body><ul class="main version-chap">
  <li class="wp-manga-chapter"><a href="${DOMAIN}/manhwa/new-town-massage/chapter12/">Chapter 12</a><span class="chapter-release-date"><i>December 1, 2026</i></span></li>
  <li class="wp-manga-chapter"><a href="${DOMAIN}/manhwa/new-town-massage/chapter2/">Chapter 2</a><span class="chapter-release-date"><i>November 2, 2026</i></span></li>
  <li class="wp-manga-chapter"><a href="${DOMAIN}/manhwa/new-town-massage/chapter1/">Chapter 1</a><span class="chapter-release-date"><i>November 1, 2026</i></span></li>
  <li class="wp-manga-chapter"><a href="${DOMAIN}/manhwa/new-town-massage/chapter1/">Chapter 1</a></li>
</ul></body></html>`;

export const chapterPage = `<!DOCTYPE html><html><body>
<div class="reading-content">
  <div class="page-break"><img id="image-0" class="wp-manga-chapter-img" data-src="${CDN}/WP-manga/data/manga_1/chapter1/1-01_result.jpg" alt="" /></div>
  <div class="page-break"><img id="image-1" class="wp-manga-chapter-img" src="${CDN}/WP-manga/data/manga_1/chapter1/1-01_result.jpg" alt="" /></div>
  <div class="page-break"><img id="image-2" class="wp-manga-chapter-img" data-src="/WP-manga/data/manga_1/chapter1/1-02_result.jpg" alt="" /></div>
</div>
</body></html>`;

export const searchPayload = JSON.stringify({
  success: true,
  data: [
    { title: "New Town Massage", url: DOMAIN + "/manhwa/new-town-massage/", type: "manga" },
    { title: "Love and Risk", url: DOMAIN + "/manhwa/love-and-risk/", type: "manga" },
    { title: "No permalink" },
  ],
});

export function createManhwaToonHandlers() {
  const state = { chapterListBodies: [], chapterHits: [], cdnReferers: [], searchBodies: [] };

  return {
    state,
    handlers: [
      {
        name: "manhwatoon-chapters",
        match: (req) => req.method === "POST" && req.url.endsWith("/ajax/chapters/"),
        body: (req) => {
          state.chapterListBodies.push(req.body ?? "");
          return chapterListPage;
        },
      },
      {
        name: "manhwatoon-chapter-page",
        match: (req) => req.method === "GET" && /\/manhwa\/[^/]+\/chapter[^/]+\/$/.test(req.url),
        body: (req) => {
          state.chapterHits.push(req.url);
          return chapterPage;
        },
      },
      {
        name: "manhwatoon-title-page",
        match: (req) => req.method === "GET" && /\/manhwa\/[^/]+\/$/.test(req.url),
        body: titlePage,
      },
      {
        name: "manhwatoon-search",
        match: (req) => req.url === DOMAIN + "/wp-admin/admin-ajax.php",
        headers: { "content-type": "application/json; charset=UTF-8" },
        body: (req) => {
          state.searchBodies.push(req.body ?? "");
          return searchPayload;
        },
      },
      {
        name: "manhwatoon-home",
        match: (req) => req.url === DOMAIN + "/",
        body: homePage,
      },
      {
        name: "manhwatoon-cdn",
        match: (req) => req.url.startsWith(CDN + "/"),
        headers: { "content-type": "image/jpeg" },
        body: (req) => {
          state.cdnReferers.push(req.headers.Referer ?? req.headers.referer ?? "");
          return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
        },
      },
    ],
  };
}
