? fromCodePoint4(decodeCode) : fromCharCode(numericUnicodeMap[decodeCode] || decodeCode);
      }
    }
    return decodeResult;
  }
  function decode(text3, _a5) {
    var _b = _a5 === void 0 ? defaultDecodeOptions : _a5, _c = _b.level, level = _c === void 0 ? "all" : _c, _d = _b.scope, scope = _d === void 0 ? level === "xml" ? "strict" : "body" : _d;
    if (!text3) {
      return "";
    }
    var decodeRegExp = decodeRegExps[level][scope];
    var references = allNamedReferences[level].entities;
    var isAttribute = scope === "attribute";
    var isStrict = scope === "strict";
    return text3.replace(decodeRegExp, function(entity) {
      return getDecodedEntity(entity, references, isAttribute, isStrict);
    });
  }

  // src/McReader/McReaderParser.ts
  var parseMangaDetails = ($2, mangaId) => {
    const titles = [];
    titles.push(decode($2("img", "div.fixed-img").attr("alt")?.trim() ?? ""));
    const altTitles = $2("h2.alternative-title.text1row", "div.main-head").text().trim().split(",");
    for (const title of altTitles) {
      titles.push(decode(title));
    }
    const image = $2("img", "div.fixed-img").attr("data-src") ?? "";
    const author = $2("span", "div.author").next().text().trim();
    const description = decode($2("p.description").text().split("The Summary is\n\n")[1]?.trim() ?? "");
    const arrayTags = [];
    for (const tag of $2("li", "div.categories").toArray()) {
      const label = $2(tag).text().trim();
      const id = encodeURI($2(tag).text().trim());
      if (!id || !label) continue;
      arrayTags.push({ id, label });
    }
    const tagSections = [App.createTagSection({ id: "0", label: "genres", tags: arrayTags.map((x) => App.createTag(x)) })];
    const rawStatus = $2("small:contains(Status)", "div.header-stats").prev().text().trim();
    let status = "ONGOING";
    switch (rawStatus.toUpperCase()) {
      case "ONGOING":
        status = "Ongoing";
        break;
      case "COMPLETED":
        status = "Completed";
        break;
      default:
        status = "Ongoing";
        break;
    }
    return App.createSourceManga({
      id: mangaId,
      mangaInfo: App.createMangaInfo({
        titles,
        image,
        status,
        author,
        artist: author,
        tags: tagSections,
        desc: description
      })
    });
  };
  var parseChapters = ($2, mangaId) => {
    const chapters = [];
    let sortingIndex = 0;
    for (const chapter of $2("li", "ul.chapter-list").toArray()) {
      const title = decode($2("strong.chapter-title", chapter).text().trim());
      const chapterId = $2("a", chapter).attr("href")?.replace(/\/$/, "")?.split("/").pop() ?? "";
      if (!chapterId) continue;
      const datePieces = $2("time.chapter-update", chapter).attr("datetime")?.split(",") ?? [];
      const date = new Date(String(`${datePieces[0]}, ${datePieces[1]}`));
      const chapNumRegex = title.match(/(\d+)(?:[-.]\d+)?/);
      let chapNum = 0;
      if (chapNumRegex && chapNumRegex[1]) {
        let chapRegex = chapNumRegex[1];
        if (chapRegex.includes("-")) chapRegex = chapRegex.replace("-", ".");
        chapNum = Number(chapRegex);
      }
      chapters.push({
        id: chapterId,
        name: `Chapter ${chapNum}`,
        langCode: "\u{1F1EC}\u{1F1E7}",
        chapNum,
        time: date,
        sortingIndex,
        volume: 0,
        group: ""
      });
      sortingIndex--;
    }
    if (chapters.length == 0) {
      throw new Error(`Couldn't find any chapters for mangaId: ${mangaId}!`);
    }
    return chapters.map((chapter) => {
      chapter.sortingIndex += chapters.length;
      return App.createChapter(chapter);
    });
  };
  var parseChapterDetails = ($2, mangaId, chapterId) => {
    const pages = [];
    for (const img of $2(".page-in img[onerror]").toArray()) {
      let image = $2(img).attr("src") ?? "";
      if (!image) image = $2(img).attr("data-src") ?? "";
      if (!image) continue;
      pages.push(image);
    }
    const chapterDetails = App.createChapterDetails({
      id: chapterId,
      mangaId,
      pages
    });
    return chapterDetails;
  };
  var parseHomeSections = ($2, sectionCallback) => {
    const mostViewedSection = App.createHomeSection({
      id: "most_viewed",
      title: "Most Viewed",
      containsMoreItems: true,
      type: import_types2.HomeSectionType.singleRowLarge
    });
    const newSection = App.createHomeSection({
      id: "new",
      title: "New",
      containsMoreItems: true,
      type: import_types2.HomeSectionType.singleRowNormal
    });
    const updateSection = App.createHomeSection({
      id: "updated",
      title: "Latest Updated",
      containsMoreItems: true,
      type: import_types2.HomeSectionType.singleRowNormal
    });
    const mostViewedSection_Array = [];
    for (const manga of $2("li", "div#recommend-novel-slider").toArray()) {
      const image = $2("img", manga).first().attr("data-src") ?? "";
      const title = $2("img", manga).first().attr("alt") ?? "";
      const id = $2("a", manga).attr("href")?.replace(/\/$/, "")?.split("/").pop() ?? "";
      const subtitle = $2("span.status", manga).text().trim() ?? "";
      if (!id || !title) continue;
      mostViewedSection_Array.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle: decode(subtitle) + " Stars"
      }));
    }
    mostViewedSection.items = mostViewedSection_Array;
    sectionCallback(mostViewedSection);
    const newSection_Array = [];
    for (const manga of $2("li", "div#updated-novel-slider").toArray()) {
      const image = $2("img", manga).first().attr("data-src") ?? "";
      const title = $2("h4.novel-title", manga).text().trim() ?? "";
      const id = $2("a", manga).attr("href")?.replace(/\/$/, "")?.split("/").pop() ?? "";
      if (!id || !title) continue;
      newSection_Array.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle: void 0
      }));
    }
    newSection.items = newSection_Array;
    sectionCallback(newSection);
    const updateSection_Array = [];
    for (const manga of $2("li.novel-item", "ul.novel-list").toArray()) {
      const image = $2("img", manga).first().attr("data-src") ?? "";
      const title = $2("img", manga).first().attr("alt") ?? "";
      const id = $2("a", manga).attr("href")?.replace(/\/$/, "")?.split("/").pop() ?? "";
      const subtitle = $2("span", $2("div.novel-stats", manga)).first().text().replace("update", "").trim() ?? "";
      if (!id || !title) continue;
      updateSection_Array.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle: decode(subtitle + " ago")
      }));
    }
    updateSection.items = updateSection_Array;
    sectionCallback(updateSection);
  };
  var parseViewMore = ($2) => {
    const manga = [];
    const collectedIds = [];
    for (const obj of $2("li.novel-item", "ul.novel-list").toArray()) {
      const image = $2("img", obj).first().attr("data-src") ?? "";
      const title = $2("img", obj).first().attr("alt") ?? "";
      const id = $2("a", obj).attr("href")?.replace(/\/$/, "")?.split("/").pop() ?? "";
      const getChapter = $2("div.novel-stats > strong", obj).text().trim();
      const chapNumRegex = getChapter.match(/(\d+\.?\d?)+/);
      let chapNum = 0;
      if (chapNumRegex && chapNumRegex[1]) chapNum = Number(chapNumRegex[1]);
      const subtitle = chapNum ? "Chapter " + chapNum : "Chapter N/A";
      if (!id || !title || collectedIds.includes(id)) continue;
      manga.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle: decode(subtitle)
      }));
      collectedIds.push(id);
    }
    return manga;
  };
  var parseTags = ($2) => {
    const arrayTags = [];
    for (const tag of $2(".genre-select-i > label").toArray()) {
      const title = $2(tag).attr("for") ?? "";
      if (!title) continue;
      arrayTags.push({ id: title, label: title });
    }
    const tagSections = [App.createTagSection({ id: "0", label: "genres", tags: arrayTags.map((x) => App.createTag(x)) })];
    return tagSections;
  };
  var parseSearch = ($2) => {
    const mangas = [];
    for (const obj of $2("li.novel-item", "ul.novel-list").toArray()) {
      let image = $2("img", obj).first().attr("data-src") ?? "";
      if (image.startsWith("/")) image = "https://www.mcreader.net" + image;
      const title = $2("img", obj).first().attr("alt") ?? "";
      const id = $2("a", obj).attr("href")?.replace(/\/$/, "")?.split("/").pop() ?? "";
      const getChapter = $2("div.novel-stats > strong", obj).text().trim();
      const chapNumRegex = getChapter.match(/(\d+\.?\d?)+/);
      let chapNum = 0;
      if (chapNumRegex && chapNumRegex[1]) chapNum = Number(chapNumRegex[1]);
      const subtitle = chapNum ? "Chapter " + chapNum : "Chapter N/A";
      if (!id || !title) continue;
      mangas.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle: decode(subtitle)
      }));
    }
    return mangas;
  };
  var isLastPage = ($2) => {
    let isLast = false;
    const pages = $2(".mg-pagination-table").first().remove().text().trim().split(" / ");
    const currentPage = Number(pages[0]);
    const lastPage = Number(pages[1]);
    if (currentPage >= lastPage) isLast = true;
    return isLast;
  };

  // src/McReader/McReader.ts
  var MCR_DOMAIN = "https://www.mgeko.cc";
  var McReaderInfo = {
    version: "2.0.12",
    name: "McReader",
    icon: "icon.png",
    author: "Netsky",
    authorWebsite: "https://github.com/TheNetsky",
    description: "Extension that pulls manga from mcreader.net (Manga-Raw.club)",
    contentRating: import_types3.ContentRating.MATURE,
    websiteBaseURL: MCR_DOMAIN,
    sourceTags: [],
    intents: import_types3.SourceIntents.MANGA_CHAPTERS | import_types3.SourceIntents.HOMEPAGE_SECTIONS | import_types3.SourceIntents.CLOUDFLARE_BYPASS_REQUIRED
  };
  var McReader = class _McReader {
    constructor() {
      this.requestManager = App.createRequestManager({
        requestsPerSecond: 4,
        requestTimeout: 15e3,
        interceptor: {
          interceptRequest: async (request) => {
            request.headers = {
              ...request.headers ?? {},
              ...{
                "referer": `${MCR_DOMAIN}/`,
                "user-agent": await this.requestManager.getDefaultUserAgent()
              }
            };
            return request;
          },
          interceptResponse: async (response) => {
            return response;
          }
        }
      });
    }
    getMangaShareUrl(mangaId) {
      return `${MCR_DOMAIN}/manga/${mangaId}`;
    }
    async getMangaDetails(mangaId) {
      const request = App.createRequest({
        url: `${MCR_DOMAIN}/manga/${mangaId}`,
        method: "GET"
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      const $2 = load(response.data);
      return parseMangaDetails($2, mangaId);
    }
    async getChapters(mangaId) {
      const request = App.createRequest({
        url: `${MCR_DOMAIN}/manga/${mangaId}/all-chapters`,
        method: "GET"
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      const $2 = load(response.data);
      return parseChapters($2, mangaId);
    }
    async getChapterDetails(mangaId, chapterId) {
      const request = App.createRequest({
        url: `${MCR_DOMAIN}/reader/en/${chapterId}`,
        method: "GET"
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      const $2 = load(response.data);
      return parseChapterDetails($2, mangaId, chapterId);
    }
    async getHomePageSections(sectionCallback) {
      const request = App.createRequest({
        url: `${MCR_DOMAIN}/jumbo/manga`,
        method: "GET"
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      const $2 = load(response.data);
      parseHomeSections($2, sectionCallback);
    }
    async getViewMoreItems(homepageSectionId, metadata) {
      if (metadata?.completed) return metadata;
      const page = metadata?.page ?? 1;
      let param = "";
      switch (homepageSectionId) {
        case "most_viewed":
          param = `browse-comics/?results=${page}&filter=Views`;
          break;
        case "updated":
          param = `browse-comics/?results=${page}&filter=Updated`;
          break;
        case "new":
          param = `browse-comics/?results=${page}&filter=New`;
          break;
        default:
          throw new Error("Requested to getViewMoreItems for a section ID which doesn't exist");
      }
      const request = App.createRequest({
        url: `${MCR_DOMAIN}/${param}`,
        method: "GET"
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      const $2 = load(response.data);
      const manga = parseViewMore($2);
      metadata = !isLastPage($2) ? { page: page + 1 } : void 0;
      return App.createPagedResults({
        results: manga,
        metadata
      });
    }
    async getSearchTags() {
      const request = App.createRequest({
        url: `${MCR_DOMAIN}/browse-comics`,
        method: "GET"
      });
      const response = await this.requestManager.schedule(request, 1);
      const $2 = load(response.data);
      return parseTags($2);
    }
    async getSearchResults(query, metadata) {
      const page = metadata?.page ?? 1;
      let request;
      if (query.title) {
        request = App.createRequest({
          url: `${MCR_DOMAIN}/search/?search=${encodeURI(query.title ?? "")}`,
          method: "GET"
        });
      } else {
        request = App.createRequest({
          url: `${MCR_DOMAIN}/browse-comics?genre=${query?.includedTags?.map((x) => x.id)[0]}&results=${page}`,
          method: "GET"
        });
      }
      const response = await this.requestManager.schedule(request, 1);
      const $2 = load(response.data);
      const manga = parseSearch($2);
      metadata = !isLastPage($2) ? { page: page + 1 } : void 0;
      return App.createPagedResults({
        results: manga,
        metadata
      });
    }
    CloudFlareError(status) {
      if (status == 503 || status == 403) {
        throw new Error(`CLOUDFLARE BYPASS ERROR:
Please go to the homepage of <${_McReader.name}> and press the cloud icon.`);
      }
    }
    async getCloudflareBypassRequestAsync() {
      return App.createRequest({
        url: MCR_DOMAIN,
        method: "GET",
        headers: {
          "referer": `${MCR_DOMAIN}/`,
          "user-agent": await this.requestManager.getDefaultUserAgent()
        }
      });
    }
  };
  return __toCommonJS(McReader_exports);
})();
this.Sources = _Sources; if (typeof exports === 'object' && typeof module !== 'undefined') {module.exports.Sources = this.Sources;}
