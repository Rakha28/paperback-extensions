/**
 * MadaraDex 0.9 settings form: Cloudflare bypass.
 *
 * 0.9 has no Discover-tab cloud button (that was 0.8). The supported entry point is a
 * WebViewRow in the extension's settings form: it opens the last chapter page (or the site
 * root) in the app's own web view, the user taps "Load chapter" so the site's Turnstile
 * check runs, and the cookies it collected are handed back to the extension.
 *
 * The request carries the app user agent and the session the extension already holds; if
 * the app applies them the web view starts past the check it is meant to solve, and if it
 * ignores them nothing changes.
 */

import { Form, LabelRow, Section, WebViewRow } from "@paperback/types";
import type { Cookie, FormSectionElement, Request } from "@paperback/types";

export type BypassSettingsOptions = {
  /** Site root, e.g. https://madaradex.org */
  siteUrl: string;
  /** URL the app's web view should open. */
  webViewUrl: () => string;
  /** Headers the web view request should carry (app user agent, site referer). */
  webViewHeaders: () => Record<string, string>;
  /** Cookies the extension already holds, to seed the web view with. */
  webViewCookies: () => Readonly<Record<string, string>>;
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
    const stored = Object.keys(this.options.webViewCookies());
    const storedNote =
      stored.length > 0
        ? ` Cookies already stored: ${stored.slice(0, 4).join(", ")}${stored.length > 4 ? "…" : ""}.`
        : "";

    const request: Request = {
      url: this.options.webViewUrl(),
      method: "GET",
      headers: this.options.webViewHeaders(),
      cookies: { ...this.options.webViewCookies() },
    };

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
            subtitle:
              `Opens the last chapter page you read (or ${siteUrl}) inside the app. Tap "Load chapter" to run the site image check, then close the web view.` +
              storedNote,
          }),
          WebViewRow("cloudflareBypassWebView", {
            title: "Open MadaraDex to pass the check",
            request,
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
