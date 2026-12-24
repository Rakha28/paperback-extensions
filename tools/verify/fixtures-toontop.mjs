// Deterministic offline fixture router for ToonTop (toontop.io).
//
// Shapes mirror the live endpoints verified on 2026-12-24:
//   GET https://toontop.io/home                                  -> HTML with "buildId":"..."
//   GET https://toontop.io/_next/data/<buildId>/latest.json      -> items + pagination + genres
//   GET https://toontop.io/_next/data/<buildId>/search.json?q=&page=
//   GET https://toontop.io/_next/data/<buildId>/genres/<slug>.json?sort=&page=
//   GET https://toontop.io/_next/data/<buildId>/<slug>.json      -> pageProps.__N_REDIRECT
//   GET https://toontop.io/_next/data/<buildId>/titles/<hsid>-<slug>.json -> initialManga + mangaHsid
//   GET https://api.toontop.io/titles/<mangaHsid>/chapters       -> full chapter feed
//   GET https://api.toontop.io/titles/home?sections=...          -> snake_case home rails
//   GET https://toontop.io/_next/data/<buildId>/<slug>/<chapter>.json -> __N_REDIRECT
//   GET https://toontop.io/_next/data/<buildId>/titles/<hsid>-<slug>/<chapterHsid>-<slug>.json
//   Covers on rx.toontop.io and pages on tb.ttfiles.site answer 200 only with a toontop.io Referer.

export const DOMAIN = "https://toontop.io";
export const API_DOMAIN = "https://api.toontop.io";
export const BUILD_ID = "testBuild_01";
export const COVER_BASE = "https://rx.toontop.io/covers";
export const PAGE_HOST = "https://tb.ttfiles.site";

const PAGE_1 = PAGE_HOST + "/r/p/cca0f589/b6033829/faab25c25c8f.webp";
const PAGE_2 = PAGE_HOST + "/r/p/cca0f589/b6033829/d9a747814176.webp";
const PAGE_3 = PAGE_HOST + "/r/p/cca0f589/b6033829/95-1.webp";
const PAGE_IGNORED = PAGE_HOST + "/r/p/cca0f589/b6033829/ignored.webp";

const itemA = {
  id: "oDb3ld20",
  url: "/titles/oDb3ld20-new-town-massage",
  name: "New Town Massage",
  altName: "신도시 마사지",
  altNames: [
    { name: "신도시 마사지", language: "ko" },
    { name: "Masajista en la Nueva Ciudad", language: "es" },
  ],
  displayRating: null,
  displayViews: "126,215",
  displayBookmarks: "95",
  displayChapters: "40 chapters",
  displayUpdated: "5 days ago",
  displayUpdatedShort: "5d",
  slug: "new-town-massage",
  cover: COVER_BASE + "/7fdc2fcc47a6.webp",
  status: "ongoing",
  rating: 3.3,
  updatedAt: "2026-12-19T09:52:03.000Z",
  addedAt: null,
  latestChapters: [
    { id: "9YrEj6V8", name: "Chapter 40", url: "/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40", slug: "chapter-40", date: "2026-12-19T09:52:03.000Z" },
  ],
  stats: { views: 126215, dayViews: 124, weekViews: 232, monthViews: 4116, bookmarksCount: 95, chaptersCount: 40 },
  isAdult: true,
  isRaw: false,
  isMtl: false,
  summary: "A masseur gets more than he bargained for.",
  genres: [
    { id: "ecchi", name: "Ecchi", slug: "ecchi" },
    { id: "mature", name: "Mature", slug: "mature" },
    { id: "smut", name: "Smut", slug: "smut" },
  ],
};

const itemB = {
  id: "yDEe5rDm",
  url: "/titles/yDEe5rDm-star-martial-god-technique",
  name: "Star Martial God Technique",
  altName: "星武神诀",
  altNames: [{ name: "星武神诀" }],
  displayViews: "7,346",
  displayChapters: "924 chapters",
  displayUpdated: "just now",
  slug: "star-martial-god-technique",
  cover: COVER_BASE + "/64be59ddea6b.webp",
  status: "ongoing",
  rating: 0,
  updatedAt: "2026-12-24T16:02:20.000Z",
  stats: { views: 7346, dayViews: 16, weekViews: 140, monthViews: 1422, bookmarksCount: 6, chaptersCount: 924 },
  isAdult: false,
  isRaw: false,
  isMtl: false,
  summary: "A star martial god rises.",
  genres: [
    { id: "action", name: "Action", slug: "action" },
    { id: "fantasy", name: "Fantasy", slug: "fantasy" },
  ],
};

const itemC = {
  id: "sEcReT01",
  url: "/titles/sEcReT01-secret-class",
  name: "Secret Class",
  altNames: [{ name: "Secret Class", language: "en" }],
  displayChapters: "41 chapters",
  displayUpdated: "1 day ago",
  slug: "secret-class",
  cover: COVER_BASE + "/secret-class.webp",
  status: "ongoing",
  rating: 4.8,
  updatedAt: "2026-12-23T10:00:00.000Z",
  stats: { views: 50000, dayViews: 50, weekViews: 500, monthViews: 9000, bookmarksCount: 300, chaptersCount: 41 },
  isAdult: true,
  isRaw: false,
  isMtl: false,
  summary: "Secret Class summary.",
  genres: [
    { id: "adult", name: "Adult", slug: "adult" },
    { id: "drama", name: "Drama", slug: "drama" },
  ],
};

const itemD = {
  id: "W2Wkwk2P",
  url: "/titles/W2Wkwk2P-new-town",
  name: "New Town",
  slug: "new-town",
  cover: COVER_BASE + "/b102f44e1656.webp",
  status: "ongoing",
  rating: 5,
  displayChapters: "12 chapters",
  displayUpdated: "2 days ago",
  isAdult: false,
  stats: { views: 900, dayViews: 3, weekViews: 20, monthViews: 80, bookmarksCount: 4, chaptersCount: 12 },
  summary: "A special class by Himchan.",
  genres: [{ id: "drama", name: "Drama", slug: "drama" }],
};

// Title page props: richer than a listing row (authors, status casing, embedded chapters).
const titleManga = {
  ...itemA,
  status: "ONGOING",
  authors: [{ id: "basasak", name: "Basasak", slug: "basasak", url: "/authors/basasak" }],
  artists: [],
  tags: [],
  type: "manhwa",
  contentRating: "mature",
  // The page embeds only a truncated list; the full list must come from the chapters API.
  chapters: [
    { id: "9YrEj6V8", name: "Chapter 40", slug: "chapter-40", url: "/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40", updatedAt: "2026-12-19T09:52:03.000Z", group: null, views: 304, number: 40 },
  ],
};

const chapterRows = [
  { id: "c2", url: "/titles/oDb3ld20-new-town-massage/c2-chapter-2", name: "Chapter 2", slug: "chapter-2", views: 200, comments_count: 0, updated_at: "2026-04-28T09:00:00.000Z", number: 2, cv: 1 },
  { id: "9YrEj6V8", url: "/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40", name: "Chapter 40", slug: "chapter-40", views: 304, comments_count: 1, updated_at: "2026-12-19T09:52:03.000Z", number: 40, cv: 1 },
  { id: "c1", url: "/titles/oDb3ld20-new-town-massage/c1-chapter-1", name: "Chapter 1", slug: "chapter-1", views: 1421, comments_count: 0, updated_at: "2026-04-27T09:10:56.000Z", number: 1, cv: 1 },
  { id: "c95", url: "/titles/oDb3ld20-new-town-massage/c95-chapter-9-5", name: "Chapter 9.5", slug: "chapter-9-5", views: 100, comments_count: 0, updated_at: "2026-12-01T10:00:00.000Z", number: 11, cv: 1 },
  // `number` is a running index on the live feed; the name is authoritative.
  { id: "c10", url: "/titles/oDb3ld20-new-town-massage/c10-chapter-10", name: "Chapter 10", slug: "chapter-10", views: 150, comments_count: 0, updated_at: "2026-11-01T00:00:00.000Z", number: 12, cv: 1 },
  // No number in the name: the slug supplies 12.5, and the camelCase date wins over updated_at.
  { id: "c125", url: "/titles/oDb3ld20-new-town-massage/c125-chapter-12-5", name: "Side Story", slug: "chapter-12-5", views: 90, comments_count: 0, updatedAt: "2026-12-05T08:30:00.000Z", number: 14, cv: 1 },
];

const chapterRedirects = {
  "chapter-40": "/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40",
  "chapter-9-5": "/titles/oDb3ld20-new-town-massage/c95-chapter-9-5",
};

const movedChapters = {
  "9YrEj6V8-chapter-40": {
    id: "9YrEj6V8",
    name: "Chapter 40",
    slug: "chapter-40",
    pages: [
      { url: PAGE_1, width: 720, height: 7320 },
      { url: PAGE_2, width: 720, height: 7320 },
    ],
  },
  "c95-chapter-9-5": {
    id: "c95",
    name: "Chapter 9.5",
    slug: "chapter-9-5",
    // `images[]` takes precedence over `pages[]` and empty entries are dropped.
    images: [PAGE_3, ""],
    pages: [{ url: PAGE_IGNORED }],
  },
};

const genres = [
  { id: "vZ8al2dy", name: "Action", slug: "action", url: "/genres/action", titles_count: 1941 },
  { id: "adult01", name: "Adult", slug: "adult", url: "/genres/adult", titles_count: 1960 },
  { id: "romance1", name: "Romance", slug: "romance", url: "/genres/romance", titles_count: 900 },
];

const feedRow = (item, isAdult) => ({
  id: item.id,
  url: item.url,
  name: item.name,
  slug: item.slug,
  cover: item.cover,
  status: item.status,
  rating: item.rating,
  stats: {
    views: item.stats.views,
    bookmarks_count: item.stats.bookmarksCount,
    chapters_count: item.stats.chaptersCount,
    comments_count: 0,
    ratings_count: 0,
    reviews_count: 0,
  },
  views: item.stats.views,
  is_new: false,
  is_hot: false,
  is_adult: isAdult,
  cover_censored: false,
  updated_at: item.updatedAt,
  summary: item.summary,
});

const homeRails = {
  success: true,
  data: {
    hero: [feedRow(itemA, true)],
    trending: [feedRow(itemC, true)],
    popular: [feedRow(itemC, true)],
    rising: [feedRow(itemB, false)],
    top_update: [feedRow(itemB, false)],
  },
  message: null,
};

const PAGE_1_ITEMS = [itemA, itemB, itemC];

const latestPage = (page) => {
  if (page === 1) {
    return {
      items: PAGE_1_ITEMS,
      genres,
      pagination: { total: 50, page: 1, limit: 24, total_pages: 3, has_next: true, has_previous: false },
    };
  }
  if (page === 2) {
    return {
      items: [itemC],
      genres,
      pagination: { total: 50, page: 2, limit: 24, total_pages: 2, has_next: false, has_previous: true },
    };
  }
  return {
    items: [],
    genres,
    pagination: { total: 50, page, limit: 24, total_pages: 2, has_next: false, has_previous: true },
  };
};

const page = (payload) => ({ pageProps: payload, __N_SSP: true });
const JSON_HEADERS = { "content-type": "application/json" };

export function createToonTopHandlers(initialBuildId = BUILD_ID) {
  const state = {
    buildId: initialBuildId,
    homeHits: 0,
    cdnHits: [],
    chapterFeedHits: 0,
    homeApiHits: 0,
    lastHomeApiUrl: "",
    dataHits: [],
    searchRequests: [],
    genreRequests: [],
    latestRequests: [],
  };

  const buildIdOf = (url) => /\/_next\/data\/([^/]+)\//.exec(url)?.[1] ?? "";
  const isData = (req) => req.url.startsWith(DOMAIN + "/_next/data/");
  const dataUrl = (req) => new URL(req.url);

  const handlers = [
    // Any data route fetched with a stale build id answers 404, exactly like the live site.
    {
      name: "toontop-stale-build-404",
      match: (req) => isData(req) && buildIdOf(req.url) !== state.buildId,
      status: 404,
      headers: { "content-type": "text/html" },
      body: "<!DOCTYPE html><html><body>404 - stale build id</body></html>",
    },
    {
      name: "toontop-home",
      match: (req) => req.method === "GET" && req.url === DOMAIN + "/home",
      headers: { "content-type": "text/html" },
      body: () => {
        state.homeHits += 1;
        return '<!DOCTYPE html><html><head><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{}},"buildId":"' + state.buildId + '","isFallback":false}</script></head><body>ToonTop</body></html>';
      },
    },
    {
      name: "toontop-page-cdn",
      match: (req) => req.url.startsWith(PAGE_HOST + "/"),
      headers: { "content-type": "image/webp" },
      body: (req) => {
        const referer = req.headers?.referer ?? "";
        state.cdnHits.push({ url: req.url, referer, userAgent: req.headers?.["user-agent"] ?? "" });
        return referer === DOMAIN + "/" ? "page-image-bytes" : "<html>403 Forbidden</html>";
      },
    },
    {
      name: "toontop-cover-cdn",
      match: (req) => req.url.startsWith(COVER_BASE + "/"),
      headers: { "content-type": "image/webp" },
      body: (req) => {
        const referer = req.headers?.referer ?? "";
        state.cdnHits.push({ url: req.url, referer, userAgent: req.headers?.["user-agent"] ?? "" });
        return referer === DOMAIN + "/" ? "cover-bytes" : "<html>403 Forbidden</html>";
      },
    },
    {
      name: "toontop-home-api",
      match: (req) => req.url.startsWith(API_DOMAIN + "/titles/home"),
      headers: JSON_HEADERS,
      body: (req) => {
        state.homeApiHits += 1;
        state.lastHomeApiUrl = req.url;
        return JSON.stringify(homeRails);
      },
    },
    {
      name: "toontop-chapters-api",
      match: (req) => req.url === API_DOMAIN + "/titles/oDb3ld20/chapters",
      headers: JSON_HEADERS,
      body: () => {
        state.chapterFeedHits += 1;
        return JSON.stringify({ success: true, data: { chapters: chapterRows }, message: null });
      },
    },
    {
      name: "toontop-search-data",
      match: (req) => isData(req) && /\/search\.json\?/.test(req.url),
      headers: JSON_HEADERS,
      body: (req) => {
        if (buildIdOf(req.url) !== state.buildId) return "{}";
        const url = dataUrl(req);
        const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        const pageNo = Number(url.searchParams.get("page") ?? "1");
        state.searchRequests.push({ q, page: pageNo, url: req.url });
        const items = q === "new town" && pageNo === 1 ? [itemA, itemD] : [];
        return JSON.stringify(
          page({
            ssrItems: items,
            ssrPagination: { total: items.length, page: pageNo, limit: 24, total_pages: 1, has_next: false, has_previous: false },
            ssrQuery: q,
          }),
        );
      },
    },
    {
      name: "toontop-genre-data",
      match: (req) => isData(req) && /\/genres\/[^/]+\.json/.test(req.url),
      headers: JSON_HEADERS,
      body: (req) => {
        if (buildIdOf(req.url) !== state.buildId) return "{}";
        const url = dataUrl(req);
        const slug = /\/genres\/([^/]+)\.json/.exec(url.pathname)?.[1] ?? "";
        const sort = url.searchParams.get("sort") ?? "";
        const pageNo = Number(url.searchParams.get("page") ?? "1");
        state.genreRequests.push({ slug, sort, page: pageNo, url: req.url });
        if (pageNo === 1) {
          return JSON.stringify(page({ slug, sort, items: [itemA, itemC], pagination: { total: 30, page: 1, limit: 24, total_pages: 2, has_next: true } }));
        }
        if (pageNo === 2) {
          return JSON.stringify(page({ slug, sort, items: [itemA], pagination: { total: 30, page: 2, limit: 24, total_pages: 2, has_next: false } }));
        }
        return JSON.stringify(page({ slug, sort, items: [], pagination: { total: 30, page: pageNo, limit: 24, total_pages: 2, has_next: false } }));
      },
    },
    {
      name: "toontop-title-redirect",
      match: (req) => isData(req) && /\/new-town-massage\.json$/.test(req.url),
      headers: JSON_HEADERS,
      body: () => JSON.stringify(page({ __N_REDIRECT: "/titles/oDb3ld20-new-town-massage", __N_REDIRECT_STATUS: 301 })),
    },
    {
      name: "toontop-title-data",
      match: (req) => isData(req) && /\/titles\/oDb3ld20-new-town-massage\.json$/.test(req.url),
      headers: JSON_HEADERS,
      body: (req) => {
        state.dataHits.push(req.url);
        return JSON.stringify(page({ siteConfig: {}, isClientNav: true, initialManga: titleManga, mangaHsid: "oDb3ld20" }));
      },
    },
    {
      name: "toontop-chapter-redirect",
      match: (req) => isData(req) && /\/new-town-massage\/[^/]+\.json$/.test(req.url),
      headers: JSON_HEADERS,
      body: (req) => {
        const chapterSlug = /\/new-town-massage\/([^/]+)\.json$/.exec(req.url)?.[1] ?? "";
        const target = chapterRedirects[chapterSlug];
        if (!target) return JSON.stringify(page({ initialError: "Chapter not found" }));
        return JSON.stringify(page({ __N_REDIRECT: target, __N_REDIRECT_STATUS: 301 }));
      },
    },
    {
      name: "toontop-chapter-data",
      match: (req) => isData(req) && /\/titles\/oDb3ld20-new-town-massage\/[^/]+\.json$/.test(req.url),
      headers: JSON_HEADERS,
      body: (req) => {
        state.dataHits.push(req.url);
        const movedSlug = /\/titles\/oDb3ld20-new-town-massage\/([^/]+)\.json$/.exec(req.url)?.[1] ?? "";
        const initialChapter = movedChapters[movedSlug];
        if (!initialChapter) return JSON.stringify(page({ initialError: "Chapter not found" }));
        return JSON.stringify(page({ siteConfig: {}, initialChapter, initialManga: titleManga, mangaHsid: "oDb3ld20", chapterHsid: initialChapter.id }));
      },
    },
    {
      name: "toontop-latest-data",
      match: (req) => isData(req) && /\/latest\.json(?:\?|$)/.test(req.url),
      headers: JSON_HEADERS,
      body: (req) => {
        const url = dataUrl(req);
        const pageNo = Number(url.searchParams.get("page") ?? "1");
        state.latestRequests.push({ page: pageNo, sort: url.searchParams.get("sort") ?? "", url: req.url });
        return JSON.stringify(page(latestPage(pageNo)));
      },
    },
  ];

  return { state, handlers };
}
