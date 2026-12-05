import { gcm } from "@noble/ciphers/aes";

export const DOMAIN = "https://mangahub.io";
export const PLACEHOLDER = "https://rakha28.github.io/paperback-extensions/Mangahub/static/placeholder.png";
export const API = "https://mangahub.io/graphql";

const b64url = (bytes) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// AES-GCM fixture: the extension must decrypt enc:v1:<keyId>:<iv>:<tag>:<ciphertext>
export const cryptoKey = new Uint8Array(32).fill(7);
export const cryptoIv = new Uint8Array(12).fill(3);
export const secretPages = JSON.stringify({ p: "library/99888/", i: ["001.webp", "002.webp", "003.webp"] });
const sealed = gcm(cryptoKey, cryptoIv).encrypt(new TextEncoder().encode(secretPages));
const sealedCiphertext = sealed.slice(0, sealed.length - 16);
const sealedTag = sealed.slice(sealed.length - 16);
export const encryptedPages = "enc:v1:key1:" + b64url(cryptoIv) + ":" + b64url(sealedTag) + ":" + b64url(sealedCiphertext);
export const cryptoResponse = JSON.stringify({ keys: { key1: b64url(cryptoKey) } });

const queryOf = (req) => {
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    return typeof body?.query === "string" ? body.query : "";
  } catch {
    return "";
  }
};

const json = (payload) => ({ "Content-Type": "application/json" });

export const mangaRow = (id, slug) => ({
  id,
  title: "Title " + slug,
  slug,
  image: "mh/" + slug + ".jpg",
  latestChapter: 12,
  genres: "Action, Fantasy",
  updatedDate: "2025-01-02T00:00:00.000Z",
});

export function createMangahubHandlers() {
  const state = { detailsHits: 0, chapterHits: 0, searchHits: 0, cryptoHits: 0 };

  const handlers = [
    {
      name: "graphql",
      match: (req) => req.url === API,
      body: (req) => {
        const query = queryOf(req);
        if (/latestPopular/i.test(query)) {
          return JSON.stringify({ data: { latestPopular: [mangaRow(21, "popular-update-1"), mangaRow(22, "popular-update-2")] } });
        }
        if (/latest\s*\(/i.test(query)) {
          const offset = Number(/offset:\s*(\d+)/i.exec(query)?.[1] ?? "0");
          const rows = offset === 0
            ? [
                {
                  id: 51,
                  title: "Update One",
                  slug: "update-one",
                  image: "mh/update-one.jpg",
                  latestChapter: 7,
                  chapters: [
                    { id: 1, number: 6, title: "Six", date: "2025-02-01T00:00:00.000Z" },
                    { id: 2, number: 7, title: "Seven", date: "2025-02-02T00:00:00.000Z" },
                  ],
                },
                { id: 52, title: "Update Two", slug: "update-two", image: "", latestChapter: 3, chapters: [] },
              ]
            : [];
          return JSON.stringify({ data: { latest: rows } });
        }
        if (/genres\s*\{/i.test(query)) {
          return JSON.stringify({ data: { genres: [
            { id: 1, slug: "action", title: "Action" },
            { id: 2, slug: "fantasy", title: "Fantasy" },
            { id: 3, slug: "romance", title: "Romance" },
          ] } });
        }
        if (/chapter\s*\(/i.test(query)) {
          state.chapterHits += 1;
          if (/enc\s*"|\$\{encryptedPages\}|enc:v1/i.test(query)) {
            // not used - the URL carries the chapter number
          }
          const number = /number:\s*([0-9.]+)/.exec(query)?.[1] ?? "1";
          if (number === "2") {
            return JSON.stringify({ data: { chapter: { pages: JSON.stringify({ p: "library/1234/", i: ["10.webp", "11.webp"] }), title: "Chapter 2", slug: "chapter-2" } } });
          }
          if (number === "2.5") {
            return JSON.stringify({ data: { chapter: { pages: encryptedPages, title: "Chapter 3", slug: "chapter-3" } } });
          }
          return JSON.stringify({ data: { chapter: { pages: JSON.stringify(["https://imgx.mghcdn.com/a/1.jpg", "/a/2.jpg"]), title: "Chapter 1", slug: "chapter-1" } } });
        }
        if (/alternativeTitle/i.test(query) && /slug:\s*"no-cover"/.test(query)) {
          return JSON.stringify({ data: { manga: { title: "No Cover Title", alternativeTitle: "", author: "", artist: "", image: "", status: "ONGOING", genres: "Action", description: "No cover.", isPorn: false, isSoftPorn: false } } });
        }
        if (/alternativeTitle/i.test(query)) {
          state.detailsHits += 1;
          return JSON.stringify({ data: { manga: {
            title: "Solo Leveling",
            alternativeTitle: "Na Honjaman Level Up; Only I Level Up",
            author: "Chugong",
            artist: "Dubu",
            image: "mh/solo-leveling.jpg",
            status: "COMPLETED",
            genres: "Action, Adventure, Fantasy",
            description: "Ten years ago, &quot;the gates&quot; opened.",
            isPorn: false,
            isSoftPorn: false,
          } } });
        }
        if (/chapters\s*\{/i.test(query)) {
          return JSON.stringify({ data: { manga: { title: "Solo Leveling", chapters: [
            { number: 1, title: "The Beginning", slug: "chapter-1", date: "2024-01-01T00:00:00.000Z" },
            { number: 2, title: "", slug: "chapter-2", date: "2024-01-02T00:00:00.000Z" },
            { number: 2.5, title: "Side Story", slug: "chapter-2-5", date: "2024-01-03T00:00:00.000Z" },
          ] } } });
        }
        if (/search\s*\(/i.test(query)) {
          const offset = Number(/offset:\s*(\d+)/i.exec(query)?.[1] ?? "0");
          if (/alt:\s*(true|false)/i.test(query)) {
            state.searchHits += 1;
            const includesAlt = /alt:\s*true/i.test(query);
            const rows = offset === 0
              ? [mangaRow(31, "alpha"), {
                  id: 32, title: "Beta Title", slug: "beta", image: "", latestChapter: 4, genres: "Action, Fantasy",
                }, ...(includesAlt ? [mangaRow(33, "gamma")] : [])]
              : [mangaRow(34, "delta")];
            return JSON.stringify({ data: { search: { rows, count: 4 } } });
          }
          if (/mod:/i.test(query)) {
            state.discoverHits = (state.discoverHits ?? 0) + 1;
            const rows = offset === 0
              ? Array.from({ length: 30 }, (_, index) => {
                  const row = mangaRow(300 + index, "discover-" + index);
                  if (index === 1) row.image = "";
                  if (index === 2) row.image = null;
                  return row;
                })
              : Array.from({ length: 5 }, (_, index) => mangaRow(400 + index, "more-" + index));
            return JSON.stringify({ data: { search: { rows } } });
          }
          return JSON.stringify({ errors: [{ message: "Harness: search query without alt/mod" }] });
        }
        if (/manga\s*\(/i.test(query)) {
          return JSON.stringify({ data: { manga: { title: "Solo Leveling" } } });
        }
        return JSON.stringify({ errors: [{ message: "Harness: unmatched GraphQL query: " + query.slice(0, 120) }] });
      },
    },
    {
      name: "chapter-crypto",
      match: (req) => req.url === DOMAIN + "/api/chapter-crypto",
      headers: json({}),
      body: () => { state.cryptoHits += 1; return cryptoResponse; },
    },
    {
      name: "chapter-page-refresh",
      match: (req) => req.method === "GET" && /^https:\/\/mangahub\.io\/chapter\//.test(req.url),
      body: "<html>chapter page</html>",
      headers: { "Content-Type": "text/html", "Set-Cookie": "mhub_access=test-key; Path=/; Domain=mangahub.io" },
      cookies: [{ name: "mhub_access", value: "test-key", domain: "mangahub.io", path: "/" }],
    },
    {
      name: "homepage",
      match: (req) => req.url === DOMAIN + "/",
      body: "<html>home</html>",
    },
  ];

  return { handlers, state };
}
