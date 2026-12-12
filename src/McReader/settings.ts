/**
 * McReader 0.9 settings form: Cloudflare bypass.
 *
 * The app's WebViewRow opens the site in the app's own web view, but on device the script the app
 * injects into that web view throws ("SyntaxError: Return statements are only valid inside
 * functions"), so the row never hands cookies back. This form therefore exposes a ButtonRow:
 * pressing it runs the site through the extension's own `Application.executeInWebView`, which
 * uses our inject instead of the app's broken one.
 */

import { ButtonRow, Form, LabelRow, Section, ToggleRow } from "@paperback/types";
import type { FormSectionElement } from "@paperback/types";

export type BypassSettingsOptions = {
  /** Site root, e.g. https://example.com */
  siteUrl: string;
  /** Names of the bypass cookies already held, for the status line. */
  storedCookies: () => ReadonlyArray<string>;
  /** Runs the site in the extension's own web view; true when the check passed. */
  passCheck: () => Promise<boolean>;
  /** Current "Safe Mode" value; defaults to on, like the site. */
  safeMode?: () => boolean;
  /** Persist the "Safe Mode" toggle. */
  setSafeMode?: (value: boolean) => void;
};

export class McReaderSettingsForm extends Form {
  private readonly options: BypassSettingsOptions;

  constructor(options: BypassSettingsOptions) {
    super();
    this.options = options;
  }

  override getSections(): FormSectionElement<unknown>[] {
    const siteUrl = this.options.siteUrl;
    const stored = this.options.storedCookies();
    const storedNote =
      stored.length > 0
        ? ` Cookies already stored: ${stored.slice(0, 4).join(", ")}${stored.length > 4 ? "…" : ""}.`
        : "";

    const sections: FormSectionElement<unknown>[] = [];

    if (this.options.safeMode !== undefined) {
      sections.push(
        Section(
          {
            id: "preferences",
            header: "Content",
            footer:
              "Matches the site's own browse filter; turn it off to include adult titles in discover and search.",
          },
          [
            ToggleRow("safeMode", {
              title: "Safe Mode",
              subtitle: "Hide NSFW content in discover and search. Enabled by default.",
              value: this.options.safeMode(),
              onValueChange: Application.Selector(
                this as McReaderSettingsForm,
                "handleSafeModeChange",
              ),
            }),
          ],
        ),
      );
    }

    sections.push(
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
              `Runs ${siteUrl} in the extension's own web view and keeps the cookies it returns.` +
              storedNote,
          }),
          ButtonRow("cloudflareBypassButton", {
            title: "Pass the check now",
            onSelect: Application.Selector(this as McReaderSettingsForm, "handlePassCheck"),
          }),
        ],
      ),
    );

    return sections;
  }

  async handleSafeModeChange(value: boolean): Promise<void> {
    this.options.setSafeMode?.(value);
    this.reloadForm();
  }

  async handlePassCheck(): Promise<void> {
    await this.options.passCheck();
    this.reloadForm();
  }
}
