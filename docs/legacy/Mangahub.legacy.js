dReferences[level].entities;
    var isAttribute = scope === "attribute";
    var isStrict = scope === "strict";
    return text.replace(decodeRegExp, function(entity) {
      return getDecodedEntity(entity, references, isAttribute, isStrict);
    });
  }

  // src/Mangahub/MangahubParser.ts
  var MH_CDN_THUMBS_DOMAIN = "https://thumb.mghcdn.com";
  var parseMangaDetails = (data, mangaId) => {
    const titles = [];
    titles.push(decode(data.title));
    if (data.alternativeTitle) {
      for (const title of data.alternativeTitle.split(/\\|;/)) {
        if (title == "") continue;
        titles.push(decode(title.trim()));
      }
    }
    const author = decode(data.author ?? "");
    const artist = decode(data.artist ?? "");
    const description = decode(data.description ?? "No description available");
    const arrayTags = [];
    for (const tag of data.genres.split(",")) {
      const label = tag;
      const id = tag.toLowerCase().replace(" ", "-");
      if (!id || !label) continue;
      arrayTags.push({ id, label });
    }
    const tagSections = [App.createTagSection({ id: "0", label: "genres", tags: arrayTags.map((x) => App.createTag(x)) })];
    let status = "ONGOING";
    switch (data.status.toUpperCase()) {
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
        image: data?.image ? `${MH_CDN_THUMBS_DOMAIN}/${data.image}` : "",
        status,
        author: author == "" ? "" : author,
        artist: artist == "" ? "" : artist,
        tags: tagSections,
        desc: description
      })
    });
  };
  var parseChapters = (data, mangaId) => {
    const chapters = [];
    for (const chapter of data) {
      const number = chapter.number;
      const title = chapter.title ? chapter.title : "Chapter " + number;
      const date = new Date(chapter.date);
      chapters.push(App.createChapter({
        id: String(number),
        name: title,
        langCode: "\u{1F1EC}\u{1F1E7}",
        chapNum: number,
        time: date
      }));
    }
    if (chapters.length == 0) {
      throw new Error(`Couldn't find any chapters for mangaId: ${mangaId}!`);
    }
    return chapters;
  };
  var parseHomeSections = (data, sectionCallback) => {
    const sections = [
      {
        data: data.data.popular.rows,
        section: App.createHomeSection({
          id: "popular_manga",
          title: "Popular Manga",
          containsMoreItems: true,
          type: import_types.HomeSectionType.singleRowLarge
        })
      },
      {
        data: data.data.latest_popular,
        section: App.createHomeSection({
          id: "popular_update",
          title: "Popular Updates",
          containsMoreItems: false,
          type: import_types.HomeSectionType.singleRowNormal
        })
      },
      {
        data: data.data.latest,
        section: App.createHomeSection({
          id: "latest_update",
          title: "Latest Updates",
          containsMoreItems: true,
          type: import_types.HomeSectionType.singleRowNormal
        })
      },
      {
        data: data.data.new.rows,
        section: App.createHomeSection({
          id: "new_manga",
          title: "New Manga",
          containsMoreItems: true,
          type: import_types.HomeSectionType.singleRowNormal
        })
      },
      {
        data: data.data.completed.rows,
        section: App.createHomeSection({
          id: "completed_manga",
          title: "Completed Manga",
          containsMoreItems: true,
          type: import_types.HomeSectionType.singleRowNormal
        })
      }
    ];
    const collectedIds = [];
    for (const section of sections) {
      const mangaItemsArray = [];
      for (const manga of section.data) {
        const title = manga.title;
        const id = manga.slug;
        const image = manga?.image ? `${MH_CDN_THUMBS_DOMAIN}/${manga.image}` : "*";
        const subtitle = manga?.latestChapter ? "Chapter " + manga.latestChapter : "";
        if (!id || !title || collectedIds.includes(manga.id)) continue;
        mangaItemsArray.push(App.createPartialSourceManga({
          image,
          title: decode(title),
          mangaId: id,
          subtitle
        }));
        collectedIds.push(manga.id);
      }
      section.section.items = mangaItemsArray;
      sectionCallback(section.section);
    }
  };
  var parseViewMore = (homepageSectionId, data) => {
    const collectedIds = [];
    let mangaData;
    switch (homepageSectionId) {
      case "latest_update":
        mangaData = data.data.latest.rows;
        break;
      case "popular_manga":
        mangaData = data.data.popular.rows;
        break;
      case "new_manga":
        mangaData = data.data.new.rows;
        break;
      case "completed_manga":
        mangaData = data.data.completed.rows;
        break;
    }
    const moreManga = [];
    for (const manga of mangaData) {
      const title = manga.title ?? "";
      const id = manga.slug ?? "";
      const image = manga?.image ? `${MH_CDN_THUMBS_DOMAIN}/${manga.image}` : "";
      const subtitle = manga?.latestChapter ? "Chapter " + manga.latestChapter : "";
      if (!id || !title || collectedIds.includes(manga.id)) continue;
      moreManga.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle
      }));
      collectedIds.push(manga.id);
    }
    return moreManga;
  };
  var parseSearch = (data) => {
    const collectedIds = [];
    const searchResults = [];
    for (const manga of data.data.search.rows) {
      const title = manga.title ?? "";
      const id = manga.slug ?? "";
      const image = manga?.image ? `${MH_CDN_THUMBS_DOMAIN}/${manga.image}` : "";
      const subtitle = manga?.latestChapter ? "Chapter " + manga.latestChapter : "";
      if (!id || !title || collectedIds.includes(manga.id)) continue;
      searchResults.push(App.createPartialSourceManga({
        image,
        title: decode(title),
        mangaId: id,
        subtitle
      }));
      collectedIds.push(manga.id);
    }
    return searchResults;
  };

  // src/Mangahub/Mangahub.ts
  var MH_DOMAIN = "https://mangahub.io";
  var MH_API_DOMAIN = `${MH_DOMAIN}/graphql`;
  var MH_CDN_DOMAIN = "https://imgx.mghcdn.com";
  function base64UrlToBytes(str) {
    let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4 !== 0) {
      base64 += "=";
    }
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let buffer = 0;
    let bits = 0;
    const output = [];
    for (let i = 0; i < base64.length; i++) {
      const c = base64[i];
      if (c === "=") break;
      const val = chars.indexOf(c);
      if (val === -1) continue;
      buffer = buffer << 6 | val;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        output.push(buffer >> bits & 255);
      }
    }
    return new Uint8Array(output);
  }
  function bytesToUtf8(bytes) {
    let encoded = "";
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i];
      if (byte !== void 0) {
        encoded += "%" + ("00" + byte.toString(16)).slice(-2);
      }
    }
    return decodeURIComponent(encoded);
  }
  var MangahubInfo = {
    version: "3.1.4",
    name: "Mangahub",
    icon: "icon.png",
    author: "Netsky",
    authorWebsite: "https://github.com/TheNetsky",
    description: "Extension that pulls manga from mangahub.io",
    contentRating: import_types2.ContentRating.MATURE,
    websiteBaseURL: MH_DOMAIN,
    sourceTags: [
      {
        text: "Buggy",
        type: import_types2.BadgeColor.RED
      }
    ],
    intents: import_types2.SourceIntents.MANGA_CHAPTERS | import_types2.SourceIntents.HOMEPAGE_SECTIONS | import_types2.SourceIntents.CLOUDFLARE_BYPASS_REQUIRED
  };
  var Mangahub = class _Mangahub {
    constructor() {
      this.requestManager = App.createRequestManager({
        requestsPerSecond: 2,
        requestTimeout: 15e3,
        interceptor: {
          interceptRequest: async (request) => {
            const mhubAccess = await this.getMhubAccess();
            request.headers = {
              ...request.headers ?? {},
              ...{
                "Referer": request.headers?.["Referer"] ?? `${MH_DOMAIN}/`,
                "Origin": `${MH_DOMAIN}`,
                "User-Agent": await this.requestManager.getDefaultUserAgent(),
                ...mhubAccess ? { "x-mhub-access": mhubAccess } : {}
              }
            };
            return request;
          },
          interceptResponse: async (response) => {
            return response;
          }
        }
      });
      this.stateManager = App.createSourceStateManager();
      this.getMhubAccess = async () => {
        const cookies = this.requestManager.cookieStore?.getAllCookies() ?? [];
        const mhubCookie = cookies.find((x) => x.name === "mhub_access");
        if (mhubCookie?.value) {
          return mhubCookie.value;
        }
        const stored = await this.stateManager.retrieve("mhub_key");
        if (typeof stored === "string" && stored) {
          const match = /mhub_access=([^;]+)/.exec(stored);
          return match ? match[1] ?? "" : stored;
        }
        return "";
      };
    }
    CloudFlareError(status) {
      if (status === 503 || status === 403) {
        throw new Error(`CLOUDFLARE BYPASS ERROR:
Please go to the homepage of <${_Mangahub.name}> and press the cloud icon.`);
      }
    }
    getMangaShareUrl(mangaId) {
      return `${MH_DOMAIN}/manga/${mangaId}`;
    }
    async getMangaDetails(mangaId) {
      const request = App.createRequest({
        url: MH_API_DOMAIN,
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        data: {
          query: `query {
                    manga(x: m01, slug: "${mangaId}") {
                        title
                        alternativeTitle
                        author
                        artist
                        image
                        status
                        genres
                        description
                        isPorn
                        isSoftPorn                    
                    }
                 }`
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      let data;
      try {
        data = JSON.parse(response.data);
      } catch (e) {
        throw new Error(`${e}`);
      }
      if (!data.data?.manga) throw new Error(`Failed to parse manga property from data object mangaId:${mangaId}`);
      return parseMangaDetails(data.data.manga, mangaId);
    }
    async getChapters(mangaId) {
      const request = App.createRequest({
        url: MH_API_DOMAIN,
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        data: {
          query: `query {
                    manga(x: m01, slug: "${mangaId}") {
                        title
                        chapters {
                          number
                          title
                          slug
                          date
                        }                  
                    }
                 }`
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      let data;
      try {
        data = JSON.parse(response.data);
      } catch (e) {
        throw new Error(`${e}`);
      }
      if (!data.data?.manga) throw new Error(`Failed to parse manga property from data object mangaId:${mangaId}`);
      if (data.data.manga.chapters?.length == 0) throw new Error(`Failed to parse chapters property from manga object mangaId:${mangaId}`);
      return parseChapters(data.data.manga.chapters, mangaId);
    }
    async getChapterDetails(mangaId, chapterId) {
      if (!await this.getMhubAccess()) {
        await this.refreshAPIKey(mangaId, chapterId);
      }
      const createChapterRequest = async () => {
        const mhubAccess = await this.getMhubAccess();
        return App.createRequest({
          url: MH_API_DOMAIN,
          method: "POST",
          headers: {
            "Accept": "application/json",
            "Content-Type": "application/json",
            ...mhubAccess ? { "x-mhub-access": mhubAccess, "Cookie": `mhub_access=${mhubAccess};` } : {}
          },
          data: {
            query: `query {
                        chapter(x: m01, slug: "${mangaId}", number: ${Number(chapterId)}) {
                          pages
                          title
                          slug
                        }
                      }
                      `
          }
        });
      };
      let response = await this.requestManager.schedule(await createChapterRequest(), 1);
      this.CloudFlareError(response.status);
      let data;
      try {
        data = JSON.parse(response.data);
      } catch (e) {
        console.log(`${e}`);
      }
      if (data?.errors) {
        await this.refreshAPIKey(mangaId, chapterId);
        response = await this.requestManager.schedule(await createChapterRequest(), 1);
        this.CloudFlareError(response.status);
        try {
          data = JSON.parse(response.data);
        } catch (e) {
          console.log(`${e}`);
        }
        if (data?.errors) {
          throw new Error("API LIMIT EXCEEDED!\nTry doing to CloudFlare again bypass or come back later!");
        }
      }
      if (!data.data?.chapter?.pages) throw new Error(`Failed to parse chapter or pages property from data object mangaId:${mangaId} chapterId:${chapterId}`);
      let pagesString = data.data.chapter.pages;
      if (pagesString.startsWith("enc:v1")) {
        pagesString = await this.decryptPages(pagesString);
      }
      const pages = [];
      try {
        const parsedPages = JSON.parse(pagesString);
        if (parsedPages.i && Array.isArray(parsedPages.i)) {
          for (const img of parsedPages.i) {
            pages.push(`${MH_CDN_DOMAIN}/${parsedPages.p ?? ""}${img}`);
          }
        } else if (Array.isArray(parsedPages)) {
          for (const img of parsedPages) {
            pages.push(img.startsWith("http") ? img : `${MH_CDN_DOMAIN}/${String(img).replace(/^\//, "")}`);
          }
        } else if (typeof parsedPages === "object" && parsedPages !== null) {
          for (const img of Object.values(parsedPages)) {
            pages.push(String(img).startsWith("http") ? String(img) : `${MH_CDN_DOMAIN}/${String(img).replace(/^\//, "")}`);
          }
        }
      } catch (e) {
        throw new Error(`Failed to parse chapter pages JSON: ${e}`);
      }
      return App.createChapterDetails({
        id: chapterId,
        mangaId,
        pages
      });
    }
    async decryptPages(pages) {
      const mhubAccess = await this.getMhubAccess();
      const request = App.createRequest({
        url: `${MH_DOMAIN}/api/chapter-crypto`,
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Referer": `${MH_DOMAIN}/`,
          "User-Agent": await this.requestManager.getDefaultUserAgent(),
          ...mhubAccess ? { "x-mhub-access": mhubAccess, "Cookie": `mhub_access=${mhubAccess};` } : {}
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      let cryptoParams;
      try {
        cryptoParams = JSON.parse(response.data);
      } catch (e) {
        throw new Error(`Failed to parse chapter-crypto response: ${e}`);
      }
      const parts = pages.split(":");
      const keyId = parts[2];
      const iv = parts[3];
      const authTag = parts[4];
      const ciphertext = parts[5];
      if (!keyId || !iv || !authTag || !ciphertext) {
        throw new Error(`Malformed encrypted pages payload: ${pages}`);
      }
      const keyData = cryptoParams?.keys?.[keyId] ?? (cryptoParams?.key && (!cryptoParams?.keyId || cryptoParams?.keyId === keyId) ? cryptoParams.key : void 0);
      if (!keyData) {
        throw new Error(`Decryption key not found for keyId: ${keyId}`);
      }
      const keyBytes = base64UrlToBytes(keyData);
      const ivBytes = base64UrlToBytes(iv);
      const authTagBytes = base64UrlToBytes(authTag);
      const cipherBytes = base64UrlToBytes(ciphertext);
      const combined = new Uint8Array(cipherBytes.length + authTagBytes.length);
      combined.set(cipherBytes, 0);
      combined.set(authTagBytes, cipherBytes.length);
      const cipher = gcm(keyBytes, ivBytes);
      const decryptedBytes = cipher.decrypt(combined);
      return bytesToUtf8(decryptedBytes);
    }
    async getSearchTags() {
      const request = App.createRequest({
        url: MH_API_DOMAIN,
        method: "POST",
        headers: {
          "accept": "application/json",
          "content-type": "application/json"
        },
        data: {
          query: `query {
                    genres {
                      id
                      slug
                      title
                    }
                }`
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      let data;
      try {
        data = JSON.parse(response.data);
      } catch (e) {
        throw new Error(`${e}`);
      }
      if (data.data.genres?.length == 0) throw new Error("Failed to parse genres property from data object!");
      const arrayTags = [];
      for (const genre of data.data.genres) {
        arrayTags.push({ id: genre.slug, label: genre.title });
      }
      return [App.createTagSection({ id: "0", label: "genres", tags: arrayTags.map((x) => App.createTag(x)) })];
    }
    async getHomePageSections(sectionCallback) {
      const request = App.createRequest({
        url: MH_API_DOMAIN,
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        data: {
          query: `query {
                    latest_popular: latestPopular(x: m01) {
                        id
                        title
                        slug
                        image
                        latestChapter
                      }
                      latest: latest(x: m01, limit: 30) {
                        id
                        title
                        slug
                        image
                        latestChapter
                      }
                      popular: search(x: m01, mod: POPULAR, limit: 30) {
                        rows {
                          id
                          title
                          slug
                          image
                          latestChapter
                        }
                      }
                      new: search(x: m01, mod: NEW, limit: 30) {
                        rows {
                          id
                          title
                          slug
                          image
                          latestChapter
                        }
                      }
                      completed: search(x: m01, mod: COMPLETED, limit: 30) {
                        rows {
                          id
                          title
                          slug
                          image
                          latestChapter
                    }
                }
            }`
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      try {
        const data = JSON.parse(response.data);
        parseHomeSections(data, sectionCallback);
      } catch (e) {
        throw new Error(`${e}`);
      }
    }
    async getViewMoreItems(homepageSectionId, metadata) {
      const offset = metadata?.offset ?? 0;
      const request = App.createRequest({
        url: MH_API_DOMAIN,
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        data: {
          query: `query {
                    latest: search(x: m01, mod: LATEST, offset: ${offset}) {
                        rows {
                            id
                            title
                            slug
                            image
                            latestChapter
                        }
                      }
                      popular: search(x: m01, mod: POPULAR, offset: ${offset}) {
                        rows {
                            id
                            title
                            slug
                            image
                            latestChapter
                        }
                      }
                      new: search(x: m01, mod: NEW, offset: ${offset}) {
                        rows {
                            id
                            title
                            slug
                            image
                            latestChapter
                        }
                      }
                      completed: search(x: m01, mod: COMPLETED, offset: ${offset}) {
                        rows {
                            id
                            title
                            slug
                            image
                            latestChapter
                    }
                }
            }`
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      let data;
      try {
        data = JSON.parse(response.data);
      } catch (e) {
        throw new Error(`${e}`);
      }
      const manga = parseViewMore(homepageSectionId, data);
      metadata = { offset: offset + 30 };
      return App.createPagedResults({
        results: manga,
        metadata
      });
    }
    async getSearchResults(query, metadata) {
      const offset = metadata?.offset ?? 0;
      const searchTag = query?.includedTags?.map((x) => x.id);
      const requests = [
        //No Alt Titles
        {
          request: App.createRequest({
            url: MH_API_DOMAIN,
            method: "POST",
            headers: {
              "Accept": "application/json",
              "Content-Type": "application/json"
            },
            data: {
              query: `query {
                            search(x: m01, alt: false, q: "${query?.title ? query.title : ""}", genre: "${searchTag[0] ? searchTag[0] : ""}", offset:${offset}) {
                              rows {
                                id
                                title
                                slug
                                image
                                latestChapter
                                genres
                              }
                            }
                          }
                          `
            }
          })
        },
        {
          request: App.createRequest({
            url: MH_API_DOMAIN,
            method: "POST",
            headers: {
              "Accept": "application/json",
              "Content-Type": "application/json"
            },
            data: {
              query: `query {
                            search(x: m01, alt: true, q: "${query?.title ? query.title : ""}", genre: "${searchTag[0] ? searchTag[0] : ""}", offset:${offset}) {
                              rows {
                                id
                                title
                                slug
                                image
                                latestChapter
                                genres
                              }
                            }
                          }
                          `
            }
          })
        }
      ];
      const promises = [];
      let manga = [];
      for (const req of requests) {
        promises.push(this.requestManager.schedule(req.request, 1).then((response) => {
          this.CloudFlareError(response.status);
          let data;
          try {
            data = JSON.parse(response.data);
          } catch (e) {
            throw new Error(`${e}`);
          }
          manga = manga.concat(parseSearch(data));
        }));
      }
      await Promise.all(promises);
      const seen = /* @__PURE__ */ new Set();
      manga = manga.filter((x) => {
        const duplicate = seen.has(x.mangaId);
        seen.add(x.mangaId);
        return !duplicate;
      });
      metadata = { offset: offset + 30 };
      return App.createPagedResults({
        results: manga,
        metadata
      });
    }
    async getCloudflareBypassRequestAsync() {
      await this.stateManager.store("userAgent", "null");
      return App.createRequest({
        url: `${MH_DOMAIN}/chapter/the-last-human/chapter-1?reloadKey=1`,
        method: "GET",
        headers: {
          "Referer": `${MH_DOMAIN}/`,
          "User-Agent": await this.requestManager.getDefaultUserAgent()
        }
      });
    }
    async refreshAPIKey(mangaId = "the-last-human", chapterId = "1") {
      const currentKey = await this.getMhubAccess();
      await this.stateManager.store("mhub_key", "");
      this.requestManager?.cookieStore?.getAllCookies().forEach((x) => {
        if (x.name === "mhub_access") {
          this.requestManager?.cookieStore?.removeCookie(x);
        }
      });
      const request = App.createRequest({
        url: `${MH_DOMAIN}/chapter/${mangaId}/chapter-${chapterId}?reloadKey=1`,
        method: "GET",
        headers: {
          "Referer": `${MH_DOMAIN}/manga/${mangaId}`,
          "User-Agent": await this.requestManager.getDefaultUserAgent(),
          ...currentKey ? { "Cookie": `mhub_access=${currentKey};` } : {}
        }
      });
      const response = await this.requestManager.schedule(request, 1);
      this.CloudFlareError(response.status);
      const cookieHeaders = response.headers["Set-Cookie"] ?? response.headers["set-cookie"];
      let mhub_key = "";
      if (cookieHeaders) {
        const match = /mhub_access=([^;]+)/.exec(cookieHeaders);
        if (match) {
          mhub_key = match[1] ?? "";
        }
      }
      if (!mhub_key) {
        const cookie = this.requestManager?.cookieStore?.getAllCookies().find((x) => x.name === "mhub_access");
        if (cookie?.value) {
          mhub_key = cookie.value;
        }
      }
      if (mhub_key) {
        await this.stateManager.store("mhub_key", mhub_key);
        this.requestManager?.cookieStore?.addCookie(App.createCookie({
          name: "mhub_access",
          value: mhub_key,
          domain: "mangahub.io"
        }));
      }
    }
  };
  return __toCommonJS(Mangahub_exports);
})();
/*! Bundled license information:

@noble/ciphers/utils.js:
  (*! noble-ciphers - MIT License (c) 2023 Paul Miller (paulmillr.com) *)
*/
this.Sources = _Sources; if (typeof exports === 'object' && typeof module !== 'undefined') {module.exports.Sources = this.Sources;}
