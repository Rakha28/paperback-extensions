// Deterministic HTML fixtures for the ManhwaClub 0.9 bundle. No network is used.
export const DOMAIN = "https://manhwaclub.net";
export const IMAGE_BASE = "https://img.manhwaclub.net/manga/wireless-onahole";
export const FILTER_URL = DOMAIN + "/?s=&post_type=wp-manga";

const placeholder = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

function card(options) {
  const href = "/manga/" + options.slug + "/";
  const cls = options.tab ? "c-tabs-item__content" : "page-item-detail manga";
  const cover = options.tab
    ? `<div class="tab-thumb"><a href="${href}"><img src="${placeholder}" data-src="${options.image}" alt=""></a></div>`
    : `<div class="item-thumb hover-details"><a href="${href}" class="thumb"><img src="${placeholder}" data-src="${options.image}" alt=""></a></div>`;
  const latest = options.latestHref === undefined
    ? ""
    : `<div class="list-chapter"><div class="chapter-item"><span class="chapter"><a href="${options.latestHref}">${options.latestTitle ?? ""}</a></span><span class="post-on">${options.date ?? ""}</span></div></div>`;
  return `<div class="${cls}"><div class="item-summary"><div class="post-title font-title"><h3 class="h5"><a href="${href}">${options.title}</a></h3></div>${latest}</div>${cover}</div>`;
}

const popularOlder = card({ slug: "popular-older", title: "Popular Older", image: IMAGE_BASE + "/popular-older.jpg" });
const popularNewer = card({ slug: "popular-newer", title: "Popular Newer", image: IMAGE_BASE + "/popular-newer.jpg" });
const popularPage1 = `<div class="page-listing-item">${popularNewer}${popularOlder}</div><nav class="navigation"><div class="nav-previous"><a href="/manga/page/2/?m_orderby=views">Older</a></div></nav>`;
const popularPage2 = `<div class="page-listing-item">${card({ slug: "popular-last", title: "Popular Last", image: IMAGE_BASE + "/popular-last.jpg" })}</div>`;
const trendingPage = `<div class="page-listing-item">${card({ slug: "trending-no-chapter", title: "Trending Without Chapter", image: IMAGE_BASE + "/trending-one.jpg" })}${card({ slug: "trending-with-chapter", title: "Trending With Chapter", image: IMAGE_BASE + "/trending-two.jpg", tab: true, latestHref: "/manga/trending-with-chapter/chapter-3/", latestTitle: "Chapter 3" })}</div>`;
const latestPage = `<div class="page-listing-item">${card({ slug: "latest-first", title: "Latest First", image: IMAGE_BASE + "/latest-first.jpg", latestHref: "/manga/latest-first/chapter-40/", latestTitle: "Chapter 40", date: "December 24, 2026" })}${card({ slug: "latest-no-chapter", title: "Latest Without Chapter", image: IMAGE_BASE + "/latest-skip.jpg" })}${card({ slug: "latest-second", title: "Latest Second", image: IMAGE_BASE + "/latest-second.jpg", latestHref: "/manga/latest-second/chapter-1-raw/", latestTitle: "Chapter 1 - Raw", date: "Just now", tab: true })}</div>`;
const newReleasesPage = `<div class="page-listing-item">${card({ slug: "new-one", title: "New One", image: IMAGE_BASE + "/new-one.jpg", latestHref: "/manga/new-one/chapter-1/", latestTitle: "Chapter 1" })}</div>`;
const searchPage1 = `<div class="page-listing-item">${card({ slug: "secret-class", title: "Secret Class", image: IMAGE_BASE + "/secret-class.jpg", latestHref: "/manga/secret-class/chapter-338/", latestTitle: "Chapter 338", date: "2 days ago" })}${card({ slug: "secret-search-tab", title: "Secret Tab Card", image: IMAGE_BASE + "/secret-tab.jpg", tab: true, latestHref: "/manga/secret-search-tab/chapter-9/", latestTitle: "Chapter 9" })}</div><div class="nav-previous"><a href="/page/2/?s=secret%20class&post_type=wp-manga">Older</a></div>`;
const searchPage2 = `<div class="page-listing-item">${card({ slug: "secret-last", title: "Secret Last", image: IMAGE_BASE + "/secret-last.jpg", latestHref: "/manga/secret-last/chapter-2/", latestTitle: "Chapter 2" })}</div>`;
const filteredPage1 = `<div class="page-listing-item">${card({ slug: "love-and-risk", title: "Love and Risk", image: IMAGE_BASE + "/love-and-risk.jpg", latestHref: "/manga/love-and-risk/chapter-66/", latestTitle: "Chapter 66" })}</div><div class="nav-previous"><a href="/page/2/?filtered=1">Older</a></div>`;
const filteredPage2 = `<div class="page-listing-item">${card({ slug: "love-and-risk-end", title: "Love and Risk Extra", image: IMAGE_BASE + "/love-extra.jpg", latestHref: "/manga/love-and-risk-end/chapter-1/", latestTitle: "Chapter 1" })}</div>`;
const filterOnlyPage = `<div class="page-listing-item">${card({ slug: "completed-adult", title: "Completed Adult", image: IMAGE_BASE + "/completed-adult.jpg", tab: true })}</div>`;
const browsePage2 = `<div class="page-listing-item">${card({ slug: "new-browse", title: "New Browse", image: IMAGE_BASE + "/new-browse.jpg" })}</div>`;

const titlePage = `<!DOCTYPE html><html><head><title>Wireless Onahole - ManhwaClub</title></head><body>
<div class="post-title"><h1>  Wireless   Onahole </h1></div>
<div class="summary_image"><img src="${placeholder}" data-lazy-src="${IMAGE_BASE}/cover.webp" alt="cover"></div>
<div class="post-content_item"><div class="summary-heading">Alternative <span>(s)</span></div><div class="summary-content">ワイヤレスオナホール, Wireless Onahole, Portable Toy, portable toy</div></div>
<div class="post-content_item"><div class="summary-heading">Author <span>(s)</span></div><div class="summary-content"><a href="/manga-author/studio-k/">Studio K</a></div></div>
<div class="post-content_item"><div class="summary-heading">Status</div><div class="summary-content">Ongoing</div></div>
<div class="post-content_item"><div class="summary-heading">Release</div><div class="summary-content">2024</div></div>
<div class="post-content_item"><div class="summary-heading">Rating</div><div class="summary-content">4.9</div></div>
<div class="genres-content"><a href="/manga-genre/action/">Action</a><a href="/manga-genre/adult/">Adult</a><a href="/manga-genre/romance/">Romance</a><a href="/manga-genre/adult/">Adult duplicate</a></div>
<div class="post-total-rating"><span class="score">4.5 / 5</span></div>
<div class="summary__content"><p>First&nbsp;line of the synopsis.</p><p>Second <strong>paragraph</strong> here.</p></div>
<div class="description-summary">This competing synopsis must not win.</div>
<ul class="main version-chap"><li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-fallback-1/">Chapter 1</a></li><li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-fallback-2/">Chapter 2</a></li></ul>
</body></html>`;
// Live title pages leave the chapter list to AJAX, so the fallback must also be
// exercised when it contains no rows at all.
const titlePageNoChapters = titlePage.replace(/<ul class="main version-chap">.*?<\/ul>/, "");

const chapterFragment = `<div class="listing-chapters_wrap"><ul class="main version-chap">
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-138/">Chapter 138</a><span class="chapter-release-date"><i>2 hours ago</i></span></li>
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-137-raw/">Chapter 137 - Raw</a><span class="chapter-release-date">1 week ago</span></li>
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-137/">Chapter 137</a><span class="chapter-release-date"><i>Just now</i></span></li>
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-136/">Chapter 136</a><span class="chapter-release-date">3 days ago</span></li>
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-135-5/">Chapter 135.5</a><span class="chapter-release-date">not a date</span></li>
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-138/">Chapter 138 duplicate</a><span class="chapter-release-date">1 minute ago</span></li>
<li class="wp-manga-chapter"><a href="/manga/wireless-onahole/chapter-special/"></a><span class="chapter-release-date">1 month ago</span></li>
</ul></div>`;

const chapterPage = `<!DOCTYPE html><html><body><div class="reading-content">
<img id="image-0" class="wp-manga-chapter-img" src="${placeholder}" data-src=" ${IMAGE_BASE}/1.webp " alt="">
<img src="//img.manhwaclub.net/manga/wireless-onahole/2.webp" alt="">
<img data-src="" data-lazy-src="/wp-content/uploads/page3.webp" src="${placeholder}" alt="">
<img data-src="${IMAGE_BASE}/1.webp" alt="">
<img src="${placeholder}" data-src="" alt="">
<img data-src="${placeholder}" data-cfsrc="https://img.manhwaclub.net/manga/wireless-onahole/5.webp" alt="">
<img class="wp-manga-chapter-img" data-lazy-src="//cdn.manhwaclub.net/pages/p6.jpg" alt="">
</div></body></html>`;

const filtersHtml = `<!DOCTYPE html><html><body><form class="search-advanced-form">
<div class="genres"><label><input type="checkbox" name="genre[]" value="action"> Action</label>
<input type="checkbox" name="genre[]" id="genre-adult" value="adult"><label for="genre-adult">Adult</label>
<label><input type="checkbox" name="genre[]" value="romance" aria-label="Romance"></label>
<label><input type="checkbox" name="genre[]" id="slice-of-life">Slice of Life</label>
<label><input type="checkbox" name="genre[]" value="action"> Action duplicate</label>
<label><input type="checkbox" name="tag[]" value="ignored">Ignored tag</label></div>
<div class="statuses"><label><input type="checkbox" name="status[]" value="ongoing"> Ongoing</label>
<label><input type="checkbox" name="status[]" value="completed"> Completed</label>
<label><input type="checkbox" name="status[]" value="ongoing"> Ongoing duplicate</label>
<input type="checkbox" name="other[]" value="draft"></div>
</form></body></html>`;

export function createManhwaClubHandlers(options = {}) {
  const chaptersMode = options.chaptersMode ?? "ajax";
  let filterFailureServed = false;
  let filterCalls = 0;
  let filterFailureHits = 0;
  const handlers = [];
  const add = (method, url, body, extra = {}) => {
    handlers.push({ match: (req) => req.method === method && req.url === url, body, ...extra });
  };
  if (options.failFilterOnce) {
    handlers.push({
      match: (req) => req.method === "GET" && req.url === FILTER_URL && !filterFailureServed,
      status: 500,
      body: () => {
        filterFailureServed = true;
        filterFailureHits += 1;
        return "temporary fixture outage";
      },
    });
  }
  add("GET", FILTER_URL, () => {
    filterCalls += 1;
    return filtersHtml;
  });
  add("GET", DOMAIN + "/manga/wireless-onahole/", options.titleHasChapters === false ? titlePageNoChapters : titlePage);
  if (chaptersMode === "forbidden") {
    add("POST", DOMAIN + "/manga/wireless-onahole/ajax/chapters", "<html><body>Just a moment...</body></html>", { status: options.chaptersStatus ?? 403 });
  } else if (chaptersMode === "error") {
    add("POST", DOMAIN + "/manga/wireless-onahole/ajax/chapters", "temporary fixture outage", { status: 500 });
  } else if (chaptersMode === "empty") {
    add("POST", DOMAIN + "/manga/wireless-onahole/ajax/chapters", '<div class="listing-chapters_wrap"></div>');
  } else {
    add("POST", DOMAIN + "/manga/wireless-onahole/ajax/chapters", chapterFragment);
  }
  add("GET", DOMAIN + "/manga/wireless-onahole/chapter-138/", chapterPage);
  add("GET", DOMAIN + "/manga/wireless-onahole/chapter-empty/", '<div class="reading-content"><img src="' + placeholder + '"></div>');
  add("GET", DOMAIN + "/manga/wireless-onahole/chapter-404/", "not found", { status: 404 });
  add("GET", DOMAIN + "/manga/wireless-onahole/chapter-503/", "maintenance", { status: 503 });
  add("GET", DOMAIN + "/manga/wireless-onahole/chapter-challenge/", '<!DOCTYPE html><html><body>Checking your browser</body></html>', {
    status: 200,
    headers: { "cf-mitigated": "challenge" },
  });
  add("GET", DOMAIN + "/manga/wireless-onahole/chapter-403-challenge/", '<!DOCTYPE html><html><title>Just a moment...</title><body>challenge-platform</body></html>', { status: 403 });
  add("GET", DOMAIN + "/cookie-check/", "ok");
  add("GET", IMAGE_BASE + "/1.webp", new Uint8Array([1, 2, 3]));
  add("GET", DOMAIN + "/manga/?m_orderby=views", popularPage1);
  add("GET", DOMAIN + "/manga/page/2/?m_orderby=views", popularPage2);
  add("GET", DOMAIN + "/manga/?m_orderby=trending", trendingPage);
  add("GET", DOMAIN + "/manga/", latestPage);
  add("GET", DOMAIN + "/manga/?m_orderby=new-manga", newReleasesPage);
  add("GET", DOMAIN + "/manga/page/2/?m_orderby=new-manga", browsePage2);
  add("GET", DOMAIN + "/?s=secret%20class&post_type=wp-manga", searchPage1);
  add("GET", DOMAIN + "/page/2/?s=secret%20class&post_type=wp-manga&m_orderby=views", searchPage2);
  add("GET", DOMAIN + "/?s=Love%20%26%20Risk&post_type=wp-manga&genre%5B0%5D=action&genre%5B1%5D=adult&status%5B0%5D=ongoing&m_orderby=trending", filteredPage1);
  add("GET", DOMAIN + "/page/2/?s=Love%20%26%20Risk&post_type=wp-manga&genre%5B0%5D=action&genre%5B1%5D=adult&status%5B0%5D=ongoing&m_orderby=trending", filteredPage2);
  add("GET", DOMAIN + "/?s=&post_type=wp-manga&genre%5B0%5D=adult&status%5B0%5D=completed", filterOnlyPage);
  return {
    handlers,
    state: {
      get filterCalls() { return filterCalls; },
      get filterFailureHits() { return filterFailureHits; },
    },
  };
}
