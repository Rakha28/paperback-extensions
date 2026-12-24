// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ToonTop interceptor (Paperback 0.9).
 *
 * Adapted from kitty-extensions-0.9 src/ToonTop/network.ts
 * (Copyright © 2026 kittycatgit, GPL-3.0-or-later, commit 24b0cd7a).
 *
 * Live checks on 2026-12-24:
 *   - toontop.io, api.toontop.io and the /_next/data routes answer 200 to a plain GET;
 *   - rx.toontop.io (covers) and tb.ttfiles.site (chapter pages) answer 403 to a bare
 *     request and 200 image/webp only when `Referer: https://toontop.io/` is sent.
 * The Referer is therefore pinned on every request, including image requests.
 */
import {
  CloudflareError,
  PaperbackInterceptor,
  type Request,
  type Response,
} from "@paperback/types";
import { DOMAIN } from "./models";

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return "";
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return String(headers[key] ?? "");
  }
  return "";
}

export class ToonTopInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    request.headers = {
      ...(request.headers ?? {}),
      "user-agent": await Application.getDefaultUserAgent(),
      referer: `${DOMAIN}/`,
      accept: "*/*",
      "accept-language": "en-US,en;q=0.9",
    };
    return request;
  }

  override async interceptResponse(
    request: Request,
    response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    // The site is fronted by Cloudflare. Raising a CloudflareError lets the app
    // show its bypass prompt; the cookies come back via cloudflareBypassCompleted.
    const body = response.status === 200 ? "" : Application.arrayBufferToUTF8String(data);
    const challenged =
      headerValue(response.headers, "cf-mitigated").toLowerCase() === "challenge" ||
      ((response.status === 403 || response.status === 503) &&
        /recaptcha|challenge-platform|Attention Required|just a moment|cf-chl|enable javascript and cookies/i.test(body));

    if (challenged) {
      throw new CloudflareError(
        {
          url: DOMAIN,
          method: "GET",
          headers: {
            referer: `${DOMAIN}/`,
            "user-agent": await Application.getDefaultUserAgent(),
          },
        },
        "ToonTop is behind a Cloudflare check. Pass the check from the app's Cloudflare bypass prompt, then retry.",
      );
    }

    if (response.status !== 200) {
      throw new Error(`ToonTop request failed with status ${response.status}: ${request.url}`);
    }

    return data;
  }
}
