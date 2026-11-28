import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";

const TABULAR_INPUTS = new Set([
  ".csv",
  ".tsv",
  ".xlsx",
  ".xls",
  ".xlsm",
  ".ods",
  ".json",
  ".jsonl",
  ".ndjson",
]);
const TABULAR_OUTPUTS = new Set([
  ".xlsx",
  ".xls",
  ".ods",
  ".csv",
  ".tsv",
  ".json",
  ".html",
  ".md",
  ".txt",
]);

function workbookFromJson(source: string, extension: string): XLSX.WorkBook {
  const parsed =
    extension === ".jsonl" || extension === ".ndjson"
      ? source
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line))
      : JSON.parse(source);
  const records = Array.isArray(parsed) ? parsed : [parsed];
  const normalized = records.map((record) =>
    record && typeof record === "object" ? record : { value: record },
  );
  const sheet = XLSX.utils.json_to_sheet(normalized);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Data");
  return workbook;
}

function readWorkbook(input: string, bytes: Buffer): XLSX.WorkBook {
  const extension = path.extname(input).toLowerCase();
  if (extension === ".json" || extension === ".jsonl" || extension === ".ndjson") {
    return workbookFromJson(bytes.toString("utf8"), extension);
  }
  if (!TABULAR_INPUTS.has(extension))
    throw new Error(`The tabular converter cannot read ${extension || "this extension"}.`);
  return XLSX.read(bytes, { type: "buffer", cellDates: true, raw: false });
}

function workbookText(workbook: XLSX.WorkBook): string {
  return workbook.SheetNames.map(
    (name) => `## ${name}\n${XLSX.utils.sheet_to_csv(workbook.Sheets[name], { FS: "\t" })}`,
  ).join("\n\n");
}

function workbookJson(workbook: XLSX.WorkBook): string {
  return JSON.stringify(
    Object.fromEntries(
      workbook.SheetNames.map((name) => [
        name,
        XLSX.utils.sheet_to_json(workbook.Sheets[name], { defval: null }),
      ]),
    ),
    null,
    2,
  );
}

function workbookMarkdown(workbook: XLSX.WorkBook): string {
  return workbook.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
      header: 1,
      defval: "",
    }) as unknown[][];
    const values = rows.map((row) =>
      row.map((cell) =>
        String(cell ?? "")
          .replace(/\|/g, "\\|")
          .replace(/[\r\n]+/g, " "),
      ),
    );
    if (!values.length) return `## ${name}\n\n`;
    const width = Math.max(...values.map((row) => row.length), 1);
    const normalized = values.map((row) => [
      ...row,
      ...Array(Math.max(0, width - row.length)).fill(""),
    ]);
    return `## ${name}\n\n| ${normalized[0].join(" | ")} |\n| ${normalized[0].map(() => "---").join(" | ")} |\n${normalized
      .slice(1)
      .map((row) => `| ${row.join(" | ")} |`)
      .join("\n")}`;
  }).join("\n\n");
}

export async function convertTabularFile(input: string, output: string): Promise<void> {
  const extension = path.extname(output).toLowerCase();
  if (!TABULAR_OUTPUTS.has(extension))
    throw new Error(`Unsupported tabular output: ${extension || "no extension"}.`);
  const bytes = await readFile(input);
  const workbook = readWorkbook(input, bytes);
  if (!workbook.SheetNames.length)
    throw new Error("The source contains no readable worksheets or records.");
  let result: string | Uint8Array;
  if (extension === ".csv" || extension === ".tsv") {
    result = XLSX.utils.sheet_to_csv(workbook.Sheets[workbook.SheetNames[0]], {
      FS: extension === ".tsv" ? "\t" : ",",
    });
  } else if (extension === ".json") {
    result = workbookJson(workbook);
  } else if (extension === ".html") {
    result = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${path.basename(input)}</title></head><body>${workbook.SheetNames.map((name) => `<section><h2>${name.replace(/[&<>"']/g, "")}</h2>${XLSX.utils.sheet_to_html(workbook.Sheets[name])}</section>`).join("\n")}</body></html>`;
  } else if (extension === ".txt") {
    result = workbookText(workbook);
  } else if (extension === ".md") {
    result = workbookMarkdown(workbook);
  } else {
    const bookType = extension === ".xls" ? "biff8" : extension === ".ods" ? "ods" : "xlsx";
    result = XLSX.write(workbook, { bookType, type: "buffer" });
  }
  await writeFile(output, result);
}

export function isTabularInput(input: string): boolean {
  return TABULAR_INPUTS.has(path.extname(input).toLowerCase());
}
