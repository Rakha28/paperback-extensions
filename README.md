# Paperback 0.9 extensions: Mangahub & McReader

Native [Paperback](https://paperback.moe) **0.9** extensions (TypeScript, `@paperback/types` 1.0.0-alpha.95), ported by **Rakha28** from the original 0.8 sources.

## Install in the Paperback app

Repository URL:

```
https://rakha28.github.io/paperback-extensions
```

In Paperback, open the sources/extensions screen and add that repository URL (or open the URL above in a browser and tap **Add Repository to Paperback**).

Deep link:

```
paperback://addRepo?displayName=Mangahub%20%26%20McReader%20Extensions%20(0.9)&url=https%3A%2F%2Frakha28.github.io%2Fpaperback-extensions
```

Then install **Mangahub** and/or **McReader** from the repository.

The repository root is served from the `gh-pages` branch (built bundles: `versioning.json`, `index.html`, `<Extension>/index.js`, `<Extension>/info.json`, `<Extension>/static/`).

## Sources

| Extension | Site | Version | Features |
| --- | --- | --- | --- |
| **Mangahub** | https://mangahub.io | 3.2.1 | chapters (newest first), discover sections + pagination, title/genre advanced search, `enc:v1` AES-GCM chapter decryption, `mhub_access` key refresh, Cloudflare bypass, placeholder cover for titles the site has no image for |
| **McReader** | https://mcreader.net | 2.1.1 | chapters, discover sections, title/genre search, page resolution, Cloudflare bypass |

## Build locally

```bash
npm ci
npm run tsc
npm run bundle
```

The toolchain writes the installable repository to `bundles/`:

```
bundles/
  versioning.json
  index.html
  Mangahub/  (index.js, info.json, static/icon.png, static/placeholder.png)
  McReader/  (index.js, info.json, static/icon.png)
```

## Publishing

Every push to `main` runs GitHub Actions (see `.github/workflows/publish.yml`): it installs dependencies, typechecks, rebuilds the bundles and force-pushes them to the `gh-pages` branch, which is what GitHub Pages serves. No manual deploy step is needed.

The extension version in each `pbconfig.ts` is bumped for every published change so the app offers the update after the repository is refreshed.

## Notes

- Both sites are Cloudflare-protected. If a request returns 403/503 the extension raises a Cloudflare error and the app opens a web view; completing the challenge stores the cookies.
- Mangahub chapter pages may be AES-GCM encrypted (`enc:v1:...`); the extension fetches the per-chapter key from `/api/chapter-crypto` and decrypts locally with `@noble/ciphers`.
- Some Mangahub titles (especially the New/Latest/Completed lists) have no cover on the site itself; those items use the generic placeholder image under `Mangahub/static/placeholder.png` instead of an empty image URL, which the 0.9 app rejects.

## Author

**Rakha28** — https://github.com/Rakha28
