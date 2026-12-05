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

/** Filter markup of the /browse-comics page: genre chips, status/type selects, legacy labels. */
export const genresPage = `<!DOCTYPE html><html><body>
<button class="chip" data-group="include_genres" data-value="Action">Action</button>
<button class="chip" data-group="include_genres" data-value="Sci Fi">Sci Fi</button>
<div class="genre-select-i"><label for="fantasy">Fantasy</label></div>
<div class="genre-select-i"><label for="romance">Romance</label></div>
<select id="bf-status"><option value="">Any Status</option><option value="ongoing">Ongoing</option><option value="completed">Completed</option></select>
<select id="bf-type"><option value="">Any Type</option><option value="manga">Manga</option><option value="manhwa">Manhwa</option></select>
</body></html>`;

/** One card of the redesigned browse grid (the JSON endpoint returns this markup). */
const comicCard = (id, title, image, rating) => `
  <article class="comic-card">
    <a class="comic-card__cover" href="/manga/${id}/"><img src="${image}" alt="${title}"></a>
    <div class="comic-card__content">
      <h3 class="comic-card__title"><a href="/manga/${id}/">${title}</a></h3>
      <p class="comic-card__description">Description for ${title}</p>
      <div class="comic-card__meta"><span class="comic-card__stat comic-card__stat--rating">\u2b50 ${rating}</span></div>
      <a class="comic-card__button" href="/manga/${id}/">Read Now</a>
    </div>
  </article>`;

/** `/browse-comics/data/` JSON body: {results_html, pagination_html, total_results, page, num_pages}. */
export const browseData = (cards, page, numPages) =>
  JSON.stringify({
    results_html: cards.map((card) => comicCard(card[0], card[1], card[2], card[3])).join("\n"),
    // The live endpoint leaks broken Django tags here; the extension must not parse it.
    pagination_html: "<nav class=\"browse-pagination\">{% elif num &lt;= 2 %}</nav>",
    total_results: cards.length * numPages,
    page,
    num_pages: numPages,
  });

export function createMcReaderHandlers() {
  const state = { jumboHits: 0, browseHits: 0, searchHits: 0, genreHits: 0, genresHits: 0, browseQueries: [] };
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
        name: "browse-data",
        match: (req) => req.url.startsWith(DOMAIN + "/browse-comics/data/"),
        body: (req) => {
          const url = urlOf(req);
          const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
          const query = (url.searchParams.get("q") ?? "").trim();
          const genre = (url.searchParams.get("include_genres") ?? "").trim();
          const sort = (url.searchParams.get("sort") ?? "latest").trim();
          state.browseQueries.push({
            page,
            q: query,
            genre,
            sort,
            status: (url.searchParams.get("status") ?? "").trim(),
            type: (url.searchParams.get("type") ?? "").trim(),
            safe_mode: url.searchParams.get("safe_mode"),
          });
          const numPages = 2;
          if (query !== "") {
            state.searchHits += 1;
            return browseData([
              ["search-1", "Searched One", "https://cdn.mgeko.cc/covers/s1.jpg", "4.3"],
              ["search-2", "Searched Two", "/covers/s2.jpg", "4.1"],
            ], page, numPages);
          }
          if (genre !== "") {
            state.genreHits += 1;
            const prefix = "genre-" + genre.toLowerCase();
            return browseData([
              [prefix + "-1", "Genre One", "https://cdn.mgeko.cc/covers/g1.jpg", "4.4"],
              [prefix + "-2", "Genre Two", "https://cdn.mgeko.cc/covers/g2.jpg", "4.0"],
            ], page, numPages);
          }
          state.browseHits += 1;
          return browseData([
            [sort + "-1", "Browse One", "https://cdn.mgeko.cc/covers/b1.jpg", "4.6"],
            [sort + "-2", "Browse Two", "/covers/b2.jpg", "4.2"],
          ], page, numPages);
        },
      },
      {
        name: "browse-genres",
        match: (req) => req.url === DOMAIN + "/browse-comics" || req.url === DOMAIN + "/browse-comics/",
        body: () => { state.genresHits += 1; return genresPage; },
      },
    ],
  };
}
