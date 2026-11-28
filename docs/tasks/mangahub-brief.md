# Task brief: Port Mangahub 0.8 extension to native Paperback 0.9

Your shared task id: task-1. Claim it first: team_task_get task-1, then team_task_update with expected_revision and action=claim.

Read first:
1. G:\Paperback\docs\API-0.9-PORTING.md
2. G:\Paperback\docs\legacy\Mangahub.legacy.js  (extracted 0.8 bundle: parser + main class = behaviour spec)
3. G:\Paperback\src\Mangahub\pbconfig.ts  (final; keep)
4. G:\Paperback\src\Mangahub\main.ts  (stub to replace)

Deliverables (all under src\Mangahub\): pbconfig.ts (keep), main.ts, models.ts, network.ts, parsers.ts, crypto.ts, forms.ts.
Design: pure parsing in parsers.ts; HTTP/interceptors in network.ts; GraphQL response types + constants in models.ts; AES-GCM/base64url in crypto.ts; AdvancedSearchForm in forms.ts.

PORT SPEC (preserve 0.8 behaviour; adapt only to 0.9 shapes):
- Constants: DOMAIN https://mangahub.io ; GraphQL https://mangahub.io/graphql ; page CDN https://imgx.mghcdn.com ; thumb CDN https://thumb.mghcdn.com .
- HTTP: Application.scheduleRequest({url, method:"POST", headers, body: JSON.stringify({query})}); Application.arrayBufferToUTF8String(data); JSON.parse with informative errors. 403/503 -> throw new CloudflareError({url: DOMAIN, method:"GET"}). Handle GraphQL "errors" (retry path below).
- Middleware: BasicRateLimiter("main", {numberOfRequests:2, bufferInterval:1, ignoreImages:true}); MainInterceptor extends PaperbackInterceptor adding Referer/Origin/User-Agent (await Application.getDefaultUserAgent()) and x-mhub-access when known; CookieStorageInterceptor({storage:"stateManager"}). Register all three in initialise().
- getMangaDetails(mangaId): same query fields as 0.8. SourceManga.mangaInfo: primaryTitle=titles[0]; secondaryTitles=rest (alternativeTitle split on ";" and "|", trim, skip empty, dedupe); thumbnailUrl = THUMB_CDN + "/" + image or ""; synopsis decoded description; status: ONGOING->Ongoing, COMPLETED->Completed, default Ongoing; contentRating = ADULT if isPorn||isSoftPorn else MATURE; author/artist only if non-empty; tagGroups [{id:"genres", title:"Genres", tags:[{id,title}]}] where tags come from data.genres.split(",") (id lowercase, spaces->dashes); shareUrl DOMAIN + "/manga/" + mangaId. Decode entities with Application.decodeHTMLEntities.
- getChapters(sourceManga): query manga(x:m01,slug:"<id>"){chapters{number,title,slug,date}}. chapterId=String(number); chapNum=number; title=chapter.title || "Chapter N"; publishDate=valid Date from date; langCode "en"; sortingIndex; return NEWEST FIRST (descending chapNum). Informative Error when none.
- getChapterDetails(chapter): ensure mhub access key: cookieStorage.cookies find name "mhub_access", else Application.getState("mhub_key") string with /mhub_access=([^;]+)/ extraction. Query chapter(x:m01,slug:"<mangaId>",number:<Number(chapterId)>){pages,title,slug}. On GraphQL errors: refreshAPIKey then retry once; if still errors throw the 0.8 "API LIMIT EXCEEDED!" message.
  If pages starts with "enc:v1": GET DOMAIN + "/api/chapter-crypto" (Accept, Referer, UA, x-mhub-access + Cookie when known). Response has keys map and/or key+keyId. Payload split on ":" -> parts[2]=keyId, parts[3]=iv, parts[4]=authTag, parts[5]=ciphertext. base64url decode; AES-GCM decrypt ciphertext||tag using gcm(keyBytes, ivBytes) from @noble/ciphers/aes; utf8 decode with the 0.8 bytesToUtf8 helper. Then parse JSON page payload exactly like 0.8 (parsedPages.i plus parsedPages.p prefix; plain array; plain object values), building absolute URLs with imgx CDN for relative paths. Filter empty URLs.
  Return ChapterDetails {id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, pages}.
- refreshAPIKey(mangaId="the-last-human", chapterId="1"): clear state key "mhub_key"; remove mhub_access cookies from cookieStorage; GET DOMAIN + "/chapter/<mangaId>/chapter-<chapterId>?reloadKey=1" with Referer DOMAIN + "/manga/<mangaId>", UA, and Cookie mhub_access=<current> when known. Extract mhub_access from Set-Cookie (case-insensitive header lookup) or from cookieStorage after response. Store via Application.setState(key, value) (check alpha.95 argument order) and cookieStorage.setCookie({name:"mhub_access", value, domain:"mangahub.io"}). Cloudflare check response.
- Discover: getDiscoverSections:
    {id:"popular_manga", title:"Popular Manga", type: DiscoverSectionType.prominentCarousel}
    {id:"popular_update", title:"Popular Updates", type: DiscoverSectionType.simpleCarousel}
    {id:"latest_update", title:"Latest Updates", type: DiscoverSectionType.simpleCarousel}
    {id:"new_manga", title:"New Manga", type: DiscoverSectionType.simpleCarousel}
    {id:"completed_manga", title:"Completed Manga", type: DiscoverSectionType.simpleCarousel}
  getDiscoverSectionItems(section, metadata): pagination token {offset?:number, completed?:boolean}. popular/latest/new/completed: query search(x:m01, mod: POPULAR|LATEST|NEW|COMPLETED, limit:30, offset:<offset>) {rows{id,title,slug,image,latestChapter}}; items {mangaId:slug, title decoded, imageUrl thumb CDN, subtitle "Chapter N" when latestChapter}; dedupe within response; metadata {offset: offset+30} only when rows.length>=30 else {completed:true}.
  popular_update: query latestPopular(x:m01){id,title,slug,image,latestChapter} (array, no paging) -> items, metadata {completed:true}.
  Unknown section -> {items:[]}. Treat {completed:true} as end.
- Search: getAdvancedSearchForm(query) must be async: load/cache genres via GraphQL genres{id,slug,title} (sort by title, cache in Application state ~24h, graceful fallback to empty list on failure), then return new MangahubSearchForm(genres, query). Form extends AdvancedSearchForm: Section("filters",[SelectRow("genre",{title:"Genre", value:[genre], items:[{id:"",title:"Any"}, ...genres with id=slug,title], minItemCount:1, maxItemCount:1, layout:"list", onValueChange: Application.Selector(this as MangahubSearchForm,"setGenre")})]); getSearchQueryMetadata() returns {genre: this.genre}.
  getSearchResults(query, metadata, sortingOption): title=query.title.trim(); genre=(query.metadata as {genre?:string}|undefined)?.genre ?? ""; offset from metadata; if metadata.completed return {items:[]}. Run the two 0.8 queries in parallel (alt:false and alt:true, q, genre, offset, fields rows{id,title,slug,image,latestChapter,genres}); escape GraphQL string values safely (quotes/backslashes). Concat + dedupe by mangaId. SearchResultItem {mangaId:slug, title decoded, imageUrl thumb CDN, subtitle "Chapter N" when latestChapter}. metadata {offset: offset+30} when any rows, else undefined.
- Cloudflare: implement cloudflareBypassCompleted(request, cookies, localStorage?) storing non-expired cookies in cookieStorage (and extracting mhub_access into state if present). Throw CloudflareError; do not keep the 0.8 string-error workaround.
- Errors: informative (mangaId/chapterId/URL), never TypeError from undefined.
- Export name must match folder: export const Mangahub = new MangahubExtension();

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
