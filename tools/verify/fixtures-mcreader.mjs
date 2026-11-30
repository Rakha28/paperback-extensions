export const DOMAIN = "https://www.mgeko.cc";

export const mangaPage = `<!DOCTYPE html><html><body>
<div class="fixed-img"><img alt="Solo Leveling" data-src="https://cdn.mgeko.cc/covers/solo.jpg"></div>
<div class="main-head"><h2 class="alternative-title text1row">Na Honjaman Level Up, Only I Level Up</h2></div>
<div class="author"><span>Author</span><a href="/author/chugong">Chugong</a></div>
<p class="description">The Summary is

Ten years ago, the gates opened. Hunters fight &amp; monsters.</p>
<div class="categories"><ul><li>Action</li><li>Fantasy</li><li>Supernatural</li></ul></div>
<div class="header-stats"><span>Ongoing</span><small>Status</small></div>
<div class="rating-star" itemprop="aggregateRating"><span class="star-wrap"></span><strong>4.4<span style="font-size:12px"> (240)</span></strong></div>
</body></html>`;

export const chaptersPage = `<!DOCTYPE html><html><body>
<ul class="chapter-list">
  <li><a href="/reader/en/9003/"><strong class="chapter-title">Chapter 3</strong><time class="chapter-update" datetime="Jan 3, 2024"></time></a></li>
  <li><a href="/reader/en/9002/"><strong class="chapter-title">Chapter 2</strong><time class="chapter-update" datetime="Jan 2, 2024"></time></a></li>
  <li><a href="/reader/en/9001/"><strong class="chapter-title">Chapter 1</strong><time class="chapter-update" datetime="Jan 1, 2024"></time></a></li>
</ul>
</body></html>`;

export const readerPage = `<!DOCTYPE html><html><body>
<div class="page-in">
  <img onerror="this.src='/placeholder.jpg'" src="https://cdn.mgeko.cc/pages/1.jpg">
  <img onerror="this.src='/placeholder.jpg'" data-src="/pages/2.jpg">
  <img onerror="this.src='/placeholder.jpg'" src="">
</div>
</body></html>`;

const novelItem = (id, title, chapters, image) => `
  <li class="novel-item">
    <a href="/manga/${id}/"><img alt="${title}" data-src="${image}"><span class="status">4.3</span></a>
    <h4 class="novel-title">${title}</h4>
    <div class="novel-stats"><strong>Chapter ${chapters}</strong><span>update 2 hours</span></div>
  </li>`;

export const jumboPage = `<!DOCTYPE html><html><body>
<div id="recommend-novel-slider"><ul>
  <li><a href="/manga/most-viewed-1/"><img alt="Most Viewed One" data-src="https://cdn.mgeko.cc/covers/mv1.jpg"></a><span class="status">4.7</span></li>
  <li><a href="/manga/most-viewed-2/"><img alt="Most Viewed Two" data-src="https://cdn.mgeko.cc/covers/mv2.jpg"></a><span class="status">4.5</span></li>
</ul></div>
<div id="updated-novel-slider"><ul>
  <li><a href="/manga/new-1/"><img alt="New One" data-src="https://cdn.mgeko.cc/covers/new1.jpg"></a><h4 class="novel-title">New One</h4></li>
  <li><a href="/manga/new-2/"><img alt="New Two" data-src="https://cdn.mgeko.cc/covers/new2.jpg"></a><h4 class="novel-title">New Two</h4></li>
</ul></div>
<ul class="novel-list">
  ${novelItem("updated-1", "Updated One", 11, "https://cdn.mgeko.cc/covers/u1.jpg")}
  ${novelItem("updated-2", "Updated Two", 7, "https://cdn.mgeko.cc/covers/u2.jpg")}
</ul>
</body></html>`;

export const browsePage = (page, lastPage, prefix) => `<!DOCTYPE html><html><body>
<ul class="novel-list">
  ${novelItem(prefix + "-1", "Browse Item One", 10 + page, "https://cdn.mgeko.cc/covers/b1.jpg")}
  ${novelItem(prefix + "-2", "Browse Item Two", 3, "/covers/b2.jpg")}
</ul>
<div class="mg-pagination-table">${page} / ${lastPage}</div>
</body></html>`;

export const genresPage = `<!DOCTYPE html><html><body>
<div class="genre-select-i"><label for="action">Action</label></div>
<div class="genre-select-i"><label for="fantasy">Fantasy</label></div>
<div class="genre-select-i"><label for="romance">Romance</label></div>
</body></html>`;

export const searchPage = `<!DOCTYPE html><html><body>
<ul class="novel-list">
  ${novelItem("search-1", "Searched One", 5, "https://cdn.mgeko.cc/covers/s1.jpg")}
  ${novelItem("search-2", "Searched Two", 2, "/covers/s2.jpg")}
</ul>
<div class="mg-pagination-table">1 / 2</div>
</body></html>`;

export function createMcReaderHandlers() {
  const state = { jumboHits: 0, browseHits: 0, searchHits: 0, genresHits: 0 };
  const urlOf = (req) => new URL(req.url);

  return {
    state,
    handlers: [
      {
        name: "manga",
        match: (req) => /^https:\/\/www\.mgeko\.cc\/manga\/[^/]+$/.test(req.url),
        body: mangaPage,
      },
      {
        name: "all-chapters",
        match: (req) => /^https:\/\/www\.mgeko\.cc\/manga\/[^/]+\/all-chapters$/.test(req.url),
        body: chaptersPage,
      },
      {
        name: "reader",
        match: (req) => /^https:\/\/www\.mgeko\.cc\/reader\/en\/[^/]+$/.test(req.url),
        body: readerPage,
      },
      {
        name: "jumbo",
        match: (req) => req.url === DOMAIN + "/jumbo/manga",
        body: () => { state.jumboHits += 1; return jumboPage; },
      },
      {
        name: "browse",
        match: (req) => req.url.startsWith(DOMAIN + "/browse-comics"),
        body: (req) => {
          const url = urlOf(req);
          const filter = url.searchParams.get("filter");
          const genre = url.searchParams.get("genre");
          if (filter || genre) {
            state.browseHits += 1;
            const page = Number(url.searchParams.get("results") ?? "1");
            return browsePage(page, 2, (filter ?? "genre-" + (genre ?? "")).toLowerCase());
          }
          state.genresHits += 1;
          return genresPage;
        },
      },
      {
        name: "search",
        match: (req) => req.url.startsWith(DOMAIN + "/search/"),
        body: () => { state.searchHits += 1; return searchPage; },
      },
    ],
  };
}
