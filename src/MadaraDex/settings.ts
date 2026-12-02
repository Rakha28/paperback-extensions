/**
 * MadaraDex 0.9 settings form: Cloudflare bypass.
 *
 * 0.9 has no Discover-tab cloud button (that was 0.8). The supported entry point is a
 * WebViewRow in the extension's settings form: it opens a URL in the app's own web view,
 * the user finishes Cloudflare's check there, and the cookies the web view collected are
 * handed back to the extension.
 *
 * The cookies are stored in the same CookieStorageInterceptor the request interceptor
 * reads, so later API and chapter-image requests carry the session that passed the check
 * (the image CDN refuses requests without it).
 */

import { Form, LabelRow, Section, WebViewRow } from "@paperback/types";
import type { Cookie, FormSectionElement } from "@paperback/types";

export type BypassSettingsOptions = {
  /** Site root, e.g. https://hiperdex.com */
  siteUrl: string;
  /** URL the app's web view should open. */
  webViewUrl: () => string;
  /** Persist the cookies the web view collected. */
  storeCookies: (cookies: Cookie[]) => Promise<void>;
};

export class MadaraDexSettingsForm extends Form {
  private readonly options: BypassSettingsOptions;

  constructor(options: BypassSettingsOptions) {
    super();
    this.options = options;
  }

  override getSections(): FormSectionElement<unknown>[] {
    const siteUrl = this.options.siteUrl;
    return [
      Section(
        {
          id: "cloudflareBypass",
          header: "Cloudflare bypass",
          footer:
            "Repeat this whenever the site stops responding: the check expires with the site's cookies (usually after a restart or a couple of days).",
        },
        [
          LabelRow("cloudflareBypassHelp", {
            title: "Pass the browser check",
            subtitle: `Opens the last chapter page you read (or ${siteUrl}) inside the app. Tap "Load chapter" to run the site image check, then close the web view.`,
          }),
          WebViewRow("cloudflareBypassWebView", {
            title: "Open MadaraDex to pass the check",
            request: {
              url: this.options.webViewUrl(),
              method: "GET",
              headers: { referer: `${siteUrl}/` },
            },
            onComplete: Application.Selector(this as MadaraDexSettingsForm, "handleBypassComplete"),
            onCancel: Application.Selector(this as MadaraDexSettingsForm, "handleBypassCancel"),
          }),
        ],
      ),
    ];
  }

  async handleBypassComplete(cookies: Cookie[]): Promise<void> {
    await this.options.storeCookies(cookies);
  }

  async handleBypassCancel(): Promise<void> {
    // Closing the web view without finishing the check keeps the previous cookies.
  }
}
