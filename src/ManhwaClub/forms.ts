import {
  AdvancedSearchForm,
  LabelRow,
  Section,
  SelectRow,
  closureSelector,
  type FormSectionElement,
  type Metadata,
} from "@paperback/types";
import {
  readSearchMetadata,
  type ManhwaClubFilterOptions,
  type ManhwaClubSearchMetadata,
} from "./models";

/** Keep only options the site currently offers, in the selection order and without duplicates. */
function allowedSelection(value: string[], options: ManhwaClubFilterOptions["genres"]): string[] {
  const allowed = new Set(options.map((option) => option.id));
  return [...new Set(value)].filter((id) => allowed.has(id));
}

/** Advanced search: the site's genre and status checkboxes, loaded from its own form. */
export class ManhwaClubSearchForm extends AdvancedSearchForm {
  private options?: ManhwaClubFilterOptions | Error;
  private selectedGenres: string[];
  private selectedStatuses: string[];

  constructor(metadata: Metadata | undefined, options: Promise<ManhwaClubFilterOptions>) {
    super();
    const initial = readSearchMetadata(metadata);
    this.selectedGenres = [...(initial.genres ?? [])];
    this.selectedStatuses = [...(initial.statuses ?? [])];

    options
      .then((loaded) => {
        this.options = loaded;
        // Restore only selections the live form still offers. Search metadata can
        // be stale after the site retires a genre or status.
        this.selectedGenres = allowedSelection(this.selectedGenres, loaded.genres);
        this.selectedStatuses = allowedSelection(this.selectedStatuses, loaded.statuses);
      })
      .catch((error: unknown) => {
        this.options = error instanceof Error ? error : new Error(String(error));
      })
      .finally(() => this.reloadForm());
  }

  override getSections(): FormSectionElement<unknown>[] {
    if (this.options === undefined) {
      return [Section("loading", [LabelRow("loading", { title: "Loading search filters" })])];
    }
    if (this.options instanceof Error) {
      return [
        Section("error", [
          LabelRow("error", {
            title: "Could not load search filters",
            subtitle: this.options.message,
          }),
        ]),
      ];
    }

    const { genres, statuses } = this.options;
    const sections: FormSectionElement<unknown>[] = [];

    if (genres.length > 0) {
      sections.push(
        Section(
          {
            id: "genres",
            header: "Genres",
            footer: "Pick one or more genres; leave empty to search all genres.",
          },
          [
            SelectRow("genres", {
              title: "Genres",
              layout: "flow",
              value: this.selectedGenres,
              items: genres,
              minItemCount: 0,
              maxItemCount: genres.length,
              onValueChange: closureSelector(this, "genres", async (value: string[]) => {
                this.selectedGenres = allowedSelection(value, genres);
                this.reloadForm();
              }),
            }),
          ],
        ),
      );
    }

    if (statuses.length > 0) {
      sections.push(
        Section(
          {
            id: "statuses",
            header: "Status",
            footer: "Pick one or more publication statuses; leave empty to include every status.",
          },
          [
            SelectRow("statuses", {
              title: "Status",
              layout: "flow",
              value: this.selectedStatuses,
              items: statuses,
              minItemCount: 0,
              maxItemCount: statuses.length,
              onValueChange: closureSelector(this, "statuses", async (value: string[]) => {
                this.selectedStatuses = allowedSelection(value, statuses);
                this.reloadForm();
              }),
            }),
          ],
        ),
      );
    }

    return sections;
  }

  override getSearchQueryMetadata(): ManhwaClubSearchMetadata {
    const metadata: ManhwaClubSearchMetadata = {};
    if (this.selectedGenres.length > 0) metadata.genres = [...this.selectedGenres];
    if (this.selectedStatuses.length > 0) metadata.statuses = [...this.selectedStatuses];
    return metadata;
  }
}
