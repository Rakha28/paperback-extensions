// Offline fixtures for the NovelBuddy extension tests.
// Captured from the live API/pages on 2026-12-19 (see the filenames' source in the capture notes).
import fs from 'node:fs';

const fixtureDir = new URL('./fixtures/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, fixtureDir), 'utf8');

export const NOVELBUDDY_DOMAIN = 'https://novelbuddy.me';
export const NOVELBUDDY_API = 'https://api.novelbuddy.me';
export const NOVELBUDDY_LORD_ID = 'titles/WAY3xDyr-lord-of-the-mysteries';
export const NOVELBUDDY_CHAPTER_ID = 'titles/WAY3xDyr-lord-of-the-mysteries/YXQkL06D-chapter-1432-end-1432-bonus-chapter-that-corner-2';
export const NOVELBUDDY_XHTML_CHAPTER_ID = 'titles/TEST0000-xhtml-fixture/abc123-chapter-1-xhtml';

const fixtures = {
  searchPage1: read('novelbuddy-search-lord-p1.json'),
  searchPage2: read('novelbuddy-search-lord-p2.json'),
  trendingToday: read('novelbuddy-trending-today.json'),
  trendingWeek: read('novelbuddy-trending-week.json'),
  trendingChapters: read('novelbuddy-trending-chapters.json'),
  genres: read('novelbuddy-genres.json'),
  chapters: read('novelbuddy-chapters-lord.json'),
  detail: read('novelbuddy-detail-lord.html'),
  chapter: read('novelbuddy-chapter-1432.html'),
};

// A synthetic page that exercises the doc's XHTML sanitizing. It is not from the live site.
const XHTML_PAGE = [
  '<!doctype html><html><head><title>Not part of the reader body</title></head><body>',
  '<div class="novel-tts-content">',
  '<h1>Chapter 1 &amp; the test</h1>',
  '<p style="text-align:center; color:red; background:url(javascript:alert(1))">Hello <strong>world</strong> &amp; friends&nbsp;there.</p>',
  '<p>Line one<br>Line two<hr></p>',
  '<script>alert("chapter")</script>',
  '<img src="javascript:alert(2)" onerror="alert(3)" alt="bad">',
  '<img src="/covers/demo.png" alt="Cover &quot;demo&quot;">',
  '<a href="javascript:alert(1)">bad link</a>',
  '<a href="https://example.com/path?a=1&amp;b=2" style="font-weight:bold; position:fixed">good link</a>',
  '<div style="font-style:italic; color:red">notes</div>',
  '<iframe src="https://example.com/frame">fallback text</iframe>',
  '<p>&lt;script&gt; stays as text</p>',
  '<p>Spacing   keeps &gt; just text</p>',
  '</div></body></html>',
].join('');

// An empty but valid search result for filter-request assertions.
export function emptySearchResponse(query = {}) {
  return JSON.stringify({
    success: true,
    message: 'ok',
    data: {
      items: [],
      pagination: { total: 0, page: Number(query.page ?? 1), limit: Number(query.limit ?? 24), total_pages: 0, has_next: false, has_previous: false },
    },
  });
}

export function createNovelBuddyHandlers() {
  const calls = [];
  const handler = {
    match(req) {
      if (req.method !== 'GET') return false;
      return req.url.startsWith(NOVELBUDDY_API + '/') || req.url.startsWith(NOVELBUDDY_DOMAIN + '/');
    },
    body(req) {
      const url = new URL(req.url);
      const query = Object.fromEntries(url.searchParams.entries());
      calls.push({ url: req.url, host: url.hostname, pathname: url.pathname, query, headers: { ...req.headers } });
      if (url.hostname === 'api.novelbuddy.me') {
        if (url.pathname === '/titles/search') {
          const plainLord = query.q === 'lord' && !query.genres && !query.exclude && !query.status && !query.type && !query.author && !query.min_ch && !query.max_ch;
          if (plainLord && query.limit === '24' && (query.sort === 'popular' || query.sort === 'chapters' || query.sort === undefined)) {
            return query.page === '2' ? fixtures.searchPage2 : fixtures.searchPage1;
          }
          return emptySearchResponse(query);
        }
        if (url.pathname === '/trending/titles') return query.window === 'week' ? fixtures.trendingWeek : fixtures.trendingToday;
        if (url.pathname === '/trending/chapters') return fixtures.trendingChapters;
        if (url.pathname === '/genres') return fixtures.genres;
        if (url.pathname === '/titles/WAY3xDyr/chapters') return fixtures.chapters;
        throw new Error('NovelBuddy fixture missing for API URL ' + req.url);
      }
      if (url.pathname === '/titles/WAY3xDyr-lord-of-the-mysteries') return fixtures.detail;
      if (url.pathname === '/' + NOVELBUDDY_CHAPTER_ID) return fixtures.chapter;
      if (url.pathname === '/' + NOVELBUDDY_XHTML_CHAPTER_ID) return XHTML_PAGE;
      throw new Error('NovelBuddy fixture missing for page URL ' + req.url);
    },
    status: 200,
  };
  return { handlers: [handler], calls, fixture: fixtures };
}
