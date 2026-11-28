# Task brief: Port McReader 0.8 extension to native Paperback 0.9

Your shared task id: task-2. Claim it first: team_task_get task-2, then team_task_update with expected_revision and action=claim.

Read first:
1. G:\Paperback\docs\API-0.9-PORTING.md
2. G:\Paperback\docs\legacy\McReader.legacy.js  (extracted 0.8 bundle: parser + main class = behaviour spec)
3. G:\Paperback\src\McReader\pbconfig.ts  (final; keep)
4. G:\Paperback\src\McReader\main.ts  (stub to replace)

Deliverables (all under src\McReader\): pbconfig.ts (keep), main.ts, models.ts, network.ts, parsers.ts, forms.ts.
Design: pure HTML parsing in parsers.ts (take CheerioAPI + ids, return models); HTTP/interceptors in network.ts; constants/types in models.ts; AdvancedSearchForm in forms.ts.

PORT SPEC (preserve the exact 0.8 selectors/flow; adapt only to 0.9 shapes):
- Domain: DOMAIN = "https://www.mgeko.cc".
- HTTP: Application.scheduleRequest({url, method:"GET"}); html = Application.arrayBufferToUTF8String(data); cheerio.load(html). 403/503 -> throw new CloudflareError({url: DOMAIN, method:"GET"}).
- Middleware: BasicRateLimiter("main", {numberOfRequests:4, bufferInterval:1, ignoreImages:true}); MainInterceptor adds referer DOMAIN + "/" and user-agent (await Application.getDefaultUserAgent()); CookieStorageInterceptor({storage:"stateManager"}). Register all in initialise().
- getMangaDetails(mangaId): GET DOMAIN + "/manga/" + mangaId. Parse exactly like 0.8:
  titles[0] = decode($("img","div.fixed-img").attr("alt")?.trim() ?? ""); alt titles = decode(parts) from $("h2.alternative-title.text1row","div.main-head").text().trim().split(",");
  image = $("img","div.fixed-img").attr("data-src") ?? "";
  author = $("span","div.author").next().text().trim();
  description = decode(($("p.description").text().split("The Summary is\n\n")[1] ?? "").trim());
  tags = $("li","div.categories") each: label=text().trim(), id=encodeURI(label);
  status from $("small:contains(Status)","div.header-stats").prev().text().trim(): ONGOING->"Ongoing", COMPLETED->"Completed", default "Ongoing".
  SourceManga: primaryTitle=titles[0], secondaryTitles=rest; thumbnailUrl=image; synopsis=description; author/artist=author; contentRating MATURE; tagGroups [{id:"genres",title:"Genres",tags}]; shareUrl DOMAIN + "/manga/" + mangaId. Decode with Application.decodeHTMLEntities.
- getChapters(sourceManga): GET DOMAIN + "/manga/" + id + "/all-chapters"; iterate $("li","ul.chapter-list"):
  title=decode($("strong.chapter-title", li).text().trim()); chapterId from $("a", li).attr("href") strip trailing slash then last path segment (skip empty);
  datetime=$("time.chapter-update", li).attr("datetime") split on "," -> publishDate=new Date(datePieces[0]+", "+datePieces[1]) when valid;
  chapNum from title regex /(\d+)(?:[-.]\d+)?/ (convert "-" to "." if present).
  Return NEWEST FIRST chapters: chapterId, sourceManga, langCode "en", chapNum, title "Chapter N", publishDate, sortingIndex (descending so newest is highest). Informative Error when empty.
- getChapterDetails(chapter): GET DOMAIN + "/reader/en/" + chapter.chapterId; pages from $(".page-in img[onerror]").toArray(): attr("src") ?? attr("data-src"), skip empty; resolve protocol-relative "//..." as https: and relative "/..." against DOMAIN; ChapterDetails {id, mangaId, pages}. Informative Error when no pages.
- Discover: getDiscoverSections:
    {id:"most_viewed", title:"Most Viewed", type: DiscoverSectionType.prominentCarousel}
    {id:"new", title:"New", type: DiscoverSectionType.simpleCarousel}
    {id:"updated", title:"Latest Updated", type: DiscoverSectionType.simpleCarousel}
  getDiscoverSectionItems: fetch DOMAIN + "/jumbo/manga" once, parse all three sections, cache per instance ~60s (avoid 3 requests per home load). Parsers exactly like 0.8:
    most_viewed: $("li","div#recommend-novel-slider"): image data-src of first img, title alt of first img, id from $("a",li).href trailing-slash-stripped last segment, subtitle decode($("span.status",li).text().trim()) + " Stars".
    new: $("li","div#updated-novel-slider"): image data-src, title $("h4.novel-title",li).text().trim(), id href last segment, no subtitle.
    updated: $("li.novel-item","ul.novel-list"): image data-src, title alt, id href last segment, subtitle decode($("span",$("div.novel-stats",li)).first().text().replace("update","").trim()) + " ago".
  Item types: prominentCarouselItem (most_viewed), simpleCarouselItem (new/updated); skip !id||!title.
  Pagination metadata {page?:number, completed?:boolean}: view-more URLs DOMAIN + "/browse-comics/?results=<page>&filter=Views|Updated|New". Parse with 0.8 view-more parser: $("li.novel-item","ul.novel-list"): image data-src (prefix DOMAIN when startsWith("/")), title alt, id href last segment, subtitle from $("div.novel-stats > strong", li) chapter regex -> "Chapter N"/"Chapter N/A". Last page: isLastPage($) {pages = $(".mg-pagination-table").first().remove().text().trim().split(" / "); Number(pages[0]) >= Number(pages[1])}. Return {page: page+1} only when not last, else {completed:true}.
  Unknown section -> {items:[]}; {completed:true} -> {items:[]}.
- Search: getAdvancedSearchForm(query): fetch DOMAIN + "/browse-comics", parse $(".genre-select-i > label") attr("for") -> {id,title} (skip empty), cache in Application state ~24h with graceful fallback; return new McReaderSearchForm(genres, query): Section("filters",[SelectRow("genre",{title:"Genre", value:[genre], items:[{id:"",title:"Any"}, ...genres], minItemCount:1, maxItemCount:1, layout:"list", onValueChange: Application.Selector(this as McReaderSearchForm,"setGenre")})]); getSearchQueryMetadata() -> {genre: this.genre}.
  getSearchResults(query, metadata, sortingOption): page = metadata.page ?? 1; if metadata.completed return {items:[]}. If query.title non-empty: GET DOMAIN + "/search/?search=" + encodeURIComponent(query.title.trim()). Else GET DOMAIN + "/browse-comics?genre=" + encodeURIComponent((query.metadata as {genre?:string})?.genre ?? "") + "&results=" + page. Parse with 0.8 search parser: $("li.novel-item","ul.novel-list"): image data-src (prefix DOMAIN if startsWith("/")), title alt, id href last segment, subtitle "Chapter N" from $("div.novel-stats > strong"). SearchResultItem {mangaId,title decoded,imageUrl,subtitle decoded}. Pagination: same isLastPage; metadata {page: page+1} when not last else undefined.
- Cloudflare: implement cloudflareBypassCompleted(request, cookies, localStorage?) storing non-expired cookies in cookieStorage. Throw CloudflareError instead of the 0.8 string error.
- Errors: informative (mangaId/chapterId/URL), never TypeError from undefined.
- Export name must match folder: export const McReader = new McReaderExtension();

Common rules:
- Windows workspace: G:\Paperback. All teammates share the filesystem.
- FIRST read G:\Paperback\docs\API-0.9-PORTING.md completely (canonical 0.9 API + repo conventions).
- Target: @paperback/types 1.0.0-alpha.95 (installed). Native Paperback 0.9 extension in TypeScript.
- Only modify files under your own src\<Name>\ scope. Never touch package.json, tsconfig.json, docs/, bundles/, tools/, the other src folder, or the root extension dirs.
- Do not add dependencies. Available: @paperback/types, @paperback/toolchain, cheerio, @noble/ciphers.
- No GPL reference code may be copied; the port derives only from the user's 0.8 source in docs/legacy.
- strict + noUncheckedIndexedAccess + verbatimModuleSyntax; no unused imports; avoid any.
- Sites are ISP-blocked from this machine: no live requests. Verify statically + with the Lead harness.
- Verification commands (from G:\Paperback): npm run tsc ; npm run bundle ; node --check bundles\<Name>\index.js.
- If the harness G:\Paperback\tools\verify\run-verify.mjs exists when you finish, run: node tools\verify\run-verify.mjs
- Bundle rebuilds ALL sources; if a parallel build races, rerun once. The Lead runs the authoritative final build.

When done: report (files, decisions/NOTE comments, commands+results, risks, scope confirmation) and mark your shared task completed with team_task_get + team_task_update (latest revision).
