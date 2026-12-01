// Programmable tRPC fixture router for the relaunched hiperdex.com API.
//
// Everything here is derived from .recon/API-CONTRACT.md (transport sections 1.x,
// procedure contracts 2.x, enums 3.x, image URLs 4.x) and .recon/dossier/HIPERDEX.md.
// No extension source was read to decide what to serve or assert.
//
// Transport facts implemented:
//   * GET https://hiperdex.com/api/trpc/<procedure>?input=<JSON>
//   * non-batch: input = {"json": <args>}          -> response {"result":{"data":{"json":<payload>}}}
//   * batch:     ?batch=1&input={"0":{"json":<args>}} -> response [{"result":{"data":{"json":<payload>}}}]
//   * no-input procedures omit the input parameter entirely (contract 1.3).
//   * header x-cfg-auth: yceqt7qgu004 on every API call (verified separately by the test, not enforced here).
//   * timestamps are plain ISO-8601 strings inside data.json (contract 1.3 / 3.7); no superjson meta is emitted.

export const DOMAIN = "https://hiperdex.com";
export const API_BASE = DOMAIN + "/api/trpc/";
export const API_KEY = "yceqt7qgu004";
export const CDN = "https://z6v2p9a8.bkcdn.net";

export const GENRES = [
  { id: 1, name: "Action" },
  { id: 2, name: "Adventure" },
  { id: 3, name: "Fantasy" },
  { id: 4, name: "Romance" },
];

const seriesBase = {
  alternativeTitles: ["Na Honjaman Level Up", "Only I Level Up"],
  seoTitle: "Solo Leveling - Read Online",
  seoDescription: "Read Solo Leveling online for free.",
  type: "manhwa",
  year: 2018,
  contentRating: "safe",
  views: 1234567,
  score: 4.7,
  scoredBy: 3210,
  isFavorited: false,
  createdAt: "2024-01-05T12:00:00.000Z",
  updatedAt: "2024-11-01T08:30:00.000Z",
};

export const SERIES_BY_SLUG = {
  "solo-leveling": {
    ...seriesBase,
    id: 8123,
    slug: "solo-leveling",
    title: "Solo Leveling",
    synopsis:
      "Ten years ago, gates opened and connected our world to a realm of monsters. Solo Leveling follows the weakest hunter as he rises.",
    coverUrl: CDN + "/uploads/series/8123/cover.webp",
    status: "completed",
    genres: ["Action", "Adventure", "Fantasy"],
    authors: ["Chugong"],
    artists: ["Dubu"],
  },
  "no-cover": {
    id: 9001,
    slug: "no-cover",
    title: "No Cover Title",
    alternativeTitles: null,
    synopsis: "A series whose cover is missing in the API payload.",
    seoTitle: null,
    seoDescription: null,
    coverUrl: null,
    type: "manhwa",
    status: "releasing",
    year: null,
    contentRating: "suggestive",
    genres: ["Drama"],
    authors: [],
    artists: [],
    views: 0,
    score: 0,
    scoredBy: 0,
    isFavorited: false,
  },
  // Edge case the canonical chapterId rule has to handle: two uploads share number 5,
  // while number 4 is unique.
  "duplicate-chapters": {
    ...seriesBase,
    id: 8200,
    slug: "duplicate-chapters",
    title: "Duplicate Chapters",
    synopsis: "A series whose chapter feed lists chapter number 5 twice.",
    coverUrl: CDN + "/uploads/series/8200/cover.webp",
    status: "releasing",
    genres: ["Action"],
    authors: ["Fixture Author"],
    artists: [],
  },
};

// Newest-first per contract 2.3, with a fractional number (27.5) and null titles.
export const CHAPTERS = [
  { id: 99123, number: 27.5, title: "Side Story", pagesCount: 12, createdAt: "2025-02-01T10:00:00.000Z", status: "published" },
  { id: 99122, number: 27, title: null, pagesCount: 45, createdAt: "2025-01-20T09:00:00.000Z", status: "published" },
  { id: 99121, number: 26.5, title: null, pagesCount: 12, createdAt: "2025-01-10T08:30:00.000Z", status: "published" },
  { id: 98000, number: 1, title: null, pagesCount: 50, createdAt: "2023-05-01T09:00:00.000Z", status: "published" },
];

export const DUPLICATE_SERIES_SLUG = "duplicate-chapters";
export const DUPLICATE_SERIES_ID = 8200;

// Newest-first; 7002/7001 share number 5 (so they need the ::apiChapterId disambiguator),
// 7003 is number 4 and therefore stays a bare "4" chapterId.
export const DUPLICATE_CHAPTERS = [
  { id: 7002, number: 5, title: "Duplicate number (newer upload)", pagesCount: 2, createdAt: "2025-03-02T10:00:00.000Z", status: "published" },
  { id: 7001, number: 5, title: "Duplicate number (older upload)", pagesCount: 2, createdAt: "2025-03-01T10:00:00.000Z", status: "published" },
  { id: 7003, number: 4, title: null, pagesCount: 2, createdAt: "2025-02-20T10:00:00.000Z", status: "published" },
];

export const CHAPTER_PAGES_27_5 = [1, 2, 3].map((order) => ({
  id: 9000 + order,
  chapterId: 99123,
  pageOrder: order,
  webpUrl: CDN + "/library/99123/" + order + ".webp",
  width: 800,
  height: 1200,
}));

const genericPages = (chapterId, count) =>
  Array.from({ length: count }, (_, index) => ({
    id: 8000 + index,
    chapterId,
    pageOrder: index + 1,
    webpUrl: CDN + "/library/" + chapterId + "/" + (index + 1) + ".webp",
    width: null,
    height: null,
  }));

export const SEARCH_HITS = [
  {
    id: 8123,
    slug: "solo-leveling",
    title: "Solo Leveling",
    coverUrl: CDN + "/uploads/series/8123/cover.webp",
    type: "manhwa",
    status: "completed",
    year: 2018,
    score: 4.7,
    synopsis: "Ten years ago, gates opened and connected our world to a realm of monsters.",
    genres: ["Action", "Fantasy"],
    contentRating: "safe",
  },
  {
    id: 8130,
    slug: "tower-of-god",
    title: "Tower of God",
    coverUrl: CDN + "/uploads/series/8130/cover.webp",
    type: "manhwa",
    status: "ongoing",
    year: 2010,
    score: 4.6,
    synopsis: "A boy climbs the tower to find the girl who left him behind.",
    genres: ["Adventure", "Fantasy"],
    contentRating: "safe",
  },
  {
    // Realistic edge case: the API allows coverUrl: null (contract 2.1 / 2.5).
    id: 8131,
    slug: "null-cover-hunter",
    title: "Null Cover Hunter",
    coverUrl: null,
    type: "manhwa",
    status: "hiatus",
    year: 2024,
    score: 3.9,
    synopsis: "A hunter whose cover art is missing from the payload.",
    genres: ["Action"],
    contentRating: "suggestive",
  },
];

// 20 cards, one of them without a cover (null) and one without latestChapter (contract 2.8 allows both).
export const TRENDING = Array.from({ length: 20 }, (_, index) => {
  const id = 8123 + index;
  return {
    id,
    slug: index === 0 ? "solo-leveling" : "trending-" + (index + 1),
    title: index === 0 ? "Solo Leveling" : "Trending Title " + (index + 1),
    coverUrl: index === 4 ? null : CDN + "/uploads/series/" + id + "/cover.webp",
    status: index % 3 === 0 ? "completed" : "releasing",
    score: 4.7,
    latestChapter:
      index === 7
        ? null
        : { number: 179 - index, createdAt: "2025-02-0" + ((index % 8) + 1) + "T10:00:00.000Z" },
  };
});

// 12 "Recent Updates" rows (contract 2.7), all with covers.
export const LATEST_CHAPTERS = Array.from({ length: 12 }, (_, index) => {
  const id = 8123 + index;
  return {
    seriesId: id,
    seriesSlug: index === 0 ? "solo-leveling" : "latest-series-" + (index + 1),
    seriesTitle: index === 0 ? "Solo Leveling" : "Latest Series " + (index + 1),
    seriesCoverUrl: CDN + "/uploads/series/" + id + "/cover.webp",
    seriesStatus: "releasing",
    score: 4.2,
    chapters: [
      { id: 70000 + index, number: 30 - index, title: null, createdAt: "2025-02-01T10:00:00.000Z" },
      { id: 69900 + index, number: 29 - index, title: null, createdAt: "2025-01-25T10:00:00.000Z" },
    ],
  };
});

export const CATALOG_STATS = {
  totalTitles: 4210,
  totalChapters: 158343,
  titlesToday: 3,
  chaptersToday: 41,
  titlesThisWeek: 17,
  chaptersThisWeek: 233,
};

export const ANNOUNCEMENTS = [
  {
    id: 12,
    slug: "uploader-applications-open",
    title: "Uploader applications are now open!",
    coverUrl: CDN + "/uploads/news/12.webp",
    excerpt: "Short summary.",
    views: 405,
    createdAt: "2025-01-10T11:00:00.000Z",
    author: { name: "Admin", avatar: CDN + "/uploads/avatar/admin.webp" },
  },
];

// --- transport helpers ------------------------------------------------------

export function parseTrpcUrl(rawUrl) {
  const url = new URL(rawUrl);
  const marker = "/api/trpc/";
  const markerIndex = url.pathname.indexOf(marker);
  const rawPath = url.pathname.slice(markerIndex + marker.length);
  const procedures = rawPath
    .split(",")
    .map((part) => decodeURIComponent(part))
    .filter((part) => part.length > 0);
  const batch = url.searchParams.get("batch") === "1";
  let input;
  const rawInput = url.searchParams.get("input");
  if (rawInput !== null) {
    try {
      input = JSON.parse(rawInput);
    } catch {
      input = undefined;
    }
  }
  const inputs = procedures.map((_, index) => {
    let entry = input;
    if (batch) entry = input && typeof input === "object" ? input[String(index)] : undefined;
    if (entry && typeof entry === "object" && Object.prototype.hasOwnProperty.call(entry, "json")) return entry.json;
    return entry;
  });
  return { procedures, procedure: procedures[0], batch, input, inputs, rawInput };
}

function resolveProcedure(state, procedure, input) {
  const args = input && typeof input === "object" ? input : {};
  switch (procedure) {
    case "series.bySlugWithGenres":
    case "series.bySlug":
      return SERIES_BY_SLUG[args.slug] ?? null;
    case "series.chapters": {
      const seriesId = Number(args.seriesId);
      if (seriesId === 8123) return CHAPTERS;
      if (seriesId === 9001)
        return [
          { id: 95001, number: 1, title: null, pagesCount: 3, createdAt: "2024-02-01T10:00:00.000Z", status: "published" },
        ];
      if (seriesId === 8200) return DUPLICATE_CHAPTERS;
      return [];
    }
    case "reader.chapterPages": {
      const number = Number(args.chapterNumber);
      const chapterId = args.chapterId !== undefined ? Number(args.chapterId) : undefined;
      if (number === 27.5) return CHAPTER_PAGES_27_5;
      return genericPages(Number.isFinite(chapterId) ? chapterId : 98000, 2);
    }
    case "search.genres":
      return GENRES;
    case "search.query": {
      state.searchInputs.push(args);
      // The live API pages with limit/offset; make the fixture span two pages so the
      // extension's `exhausted` arithmetic is exercised end to end.
      const limit = Number(args.limit);
      const pageSize = Number.isFinite(limit) && limit > 0 ? limit : SEARCH_HITS.length;
      const offset = Number(args.offset);
      const start = Number.isFinite(offset) && offset > 0 ? offset : 0;
      const totalHits = SEARCH_HITS.length + pageSize - 1;
      const hits = [];
      for (let index = start; index < Math.min(start + pageSize, totalHits); index += 1) {
        if (index < SEARCH_HITS.length) {
          hits.push(SEARCH_HITS[index]);
          continue;
        }
        const base = SEARCH_HITS[(index - SEARCH_HITS.length) % SEARCH_HITS.length];
        hits.push({
          ...base,
          id: 900000 + index,
          slug: "filler-hit-" + index,
          title: "Filler Hit " + index,
        });
      }
      return { hits, totalHits, processingTimeMs: 7 };
    }
    case "recommendations.trending": {
      const limit = Number(args.limit);
      const cards = Number.isFinite(limit) && limit > 0 ? TRENDING.slice(0, limit) : TRENDING;
      return cards;
    }
    case "recommendations.latestChapters": {
      const limit = Number(args.limit);
      return Number.isFinite(limit) && limit > 0 ? LATEST_CHAPTERS.slice(0, limit) : LATEST_CHAPTERS;
    }
    case "series.catalogStats":
      return CATALOG_STATS;
    case "announcements.list":
      return { items: ANNOUNCEMENTS, total: ANNOUNCEMENTS.length, page: 1, totalPages: 1 };
    case "ads.getHomeSponsoredCards":
      return [];
    default:
      state.unknownProcedures.push(procedure);
      return null;
  }
}

export function createHiperdexHandlers() {
  const state = {
    calls: [],
    searchInputs: [],
    authKeys: [],
    unknownProcedures: [],
  };

  const apiHandler = {
    name: "hiperdex-trpc",
    match: (req) => req.url.startsWith(API_BASE),
    headers: { "Content-Type": "application/json" },
    body: (req) => {
      const parsed = parseTrpcUrl(req.url);
      const authKey = headerValue(req.headers, "x-cfg-auth");
      state.authKeys.push(authKey);
      const payloads = [];
      for (let index = 0; index < parsed.procedures.length; index += 1) {
        const procedure = parsed.procedures[index];
        const input = parsed.inputs[index];
        state.calls.push({ procedure, input, batch: parsed.batch, authKey, url: req.url });
        payloads.push(resolveProcedure(state, procedure, input));
      }
      if (parsed.batch) {
        return JSON.stringify(payloads.map((payload) => ({ result: { data: { json: payload } } })));
      }
      return JSON.stringify({ result: { data: { json: payloads[0] } } });
    },
  };

  const homepageHandler = {
    name: "hiperdex-homepage",
    match: (req) => req.url === DOMAIN || req.url === DOMAIN + "/",
    headers: { "Content-Type": "text/html" },
    body:
      '<!doctype html><html><head><script type="module" src="/assets/index-Booa0IjL.js"></script></head><body><div id="root"></div></body></html>',
  };

  const assetHandler = {
    name: "hiperdex-asset",
    match: (req) => /^https:\/\/hiperdex\.com\/assets\/[^?]+\.js/.test(req.url),
    headers: { "Content-Type": "text/javascript" },
    body:
      'console.log("hiperdex fixture bundle");const oC=[120,45,99,102,103,45,97,117,116,104].map(n=>String.fromCharCode(n)).join("");const uC=atob("eWNlcXQ3cWd1MA==")+"04";',
  };

  const imageHandler = {
    name: "hiperdex-cdn-image",
    match: (req) => /^https:\/\/cloud-\d+\.r2d2storage\.com\//.test(req.url),
    headers: { "Content-Type": "image/webp" },
    body: () => Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64"),
  };

  return { handlers: [apiHandler, homepageHandler, assetHandler, imageHandler], state };
}

function headerValue(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}
