import { Command } from "commander";
import {
  CONVERSION_ROUTES,
  FAMILY_LABELS,
  type FileFamily,
  UNIVERSAL_FORMAT_CATALOG,
} from "../core/universal-catalog.js";

const familyValues = Object.keys(FAMILY_LABELS) as FileFamily[];

export async function runCatalogCommand(argv: string[]): Promise<void> {
  const command = new Command("catalog");
  command
    .description("Browse AnyToAny's unified file format and conversion-route catalogue.")
    .option("-f, --family <family>", `Filter by family: ${familyValues.join(", ")}`)
    .option("--routes", "Show conversion routes instead of formats", false)
    .option("--json", "Print the selected catalogue view as JSON", false);
  command.action((options: Record<string, unknown>) => {
    const family = options.family ? (String(options.family) as FileFamily) : undefined;
    if (family && !familyValues.includes(family))
      throw new Error(`Unknown family: ${family}. Choose from: ${familyValues.join(", ")}`);
    if (options.json) {
      const view = options.routes
        ? CONVERSION_ROUTES.filter((route) => !family || route.from.includes(family))
        : UNIVERSAL_FORMAT_CATALOG.filter((format) => !family || format.family === family);
      console.log(JSON.stringify(view, null, 2));
      return;
    }
    console.log("\nAnyToAny — universal file catalogue");
    console.log("Halder Digital Studio · Created by Soumik Halder\n");
    if (options.routes) {
      const routes = CONVERSION_ROUTES.filter((route) => !family || route.from.includes(family));
      for (const route of routes) {
        console.log(`${route.status.toUpperCase().padEnd(18)} ${route.id}`);
        console.log(`  ${route.from.join(" / ")} → ${route.to.join(" / ")} · ${route.engine}`);
        console.log(`  ${route.operation}. ${route.note}`);
      }
      return;
    }
    const formats = UNIVERSAL_FORMAT_CATALOG.filter(
      (format) => !family || format.family === family,
    );
    const groups = new Map<FileFamily, typeof formats>();
    for (const format of formats)
      groups.set(format.family, [...(groups.get(format.family) ?? []), format]);
    for (const [key, entries] of groups) {
      console.log(`\n${FAMILY_LABELS[key].toUpperCase()}`);
      for (const format of entries) {
        const flags = format.readOnly ? " · read-only" : "";
        console.log(`  ${format.label}: ${format.extensions.join(", ")}${flags}`);
        if (format.note) console.log(`    ${format.note}`);
      }
    }
    console.log(
      `\n${formats.length} format groups listed. Availability depends on the installed local engines.`,
    );
  });
  await command.parseAsync(argv, { from: "user" });
}
