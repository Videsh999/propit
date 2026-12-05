export type CsvTable = { headers: string[]; rows: Array<Record<string, string>> };

export class CsvParseError extends Error {
  constructor(message: string) { super(message); this.name = "CsvParseError"; }
}

export function parseCsv(input: string, options: { delimiter?: string; maxRows?: number; maxBytes?: number } = {}): CsvTable {
  const delimiter = options.delimiter ?? ",";
  const maxRows = options.maxRows ?? 5_000;
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  if (delimiter.length !== 1 || delimiter === '"' || delimiter === "\r" || delimiter === "\n") throw new CsvParseError("Choose a valid one-character delimiter.");
  if (new TextEncoder().encode(input).byteLength > maxBytes) throw new CsvParseError("The file exceeds the configured file-size limit.");
  const text = input.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, afterQuote = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; afterQuote = true; }
      } else cell += char;
      continue;
    }
    if (afterQuote && char !== delimiter && char !== "\r" && char !== "\n" && char !== " " && char !== "\t") {
      throw new CsvParseError(`Unexpected character after a quoted field near character ${i + 1}.`);
    }
    if (char === '"') {
      if (cell.length) throw new CsvParseError(`Unexpected quote inside an unquoted field near character ${i + 1}.`);
      quoted = true; afterQuote = false; continue;
    }
    if (char === delimiter) { row.push(cell); cell = ""; afterQuote = false; continue; }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; afterQuote = false;
      if (row.some(value => value.trim() !== "")) records.push(row);
      row = [];
      if (records.length > maxRows + 1) throw new CsvParseError(`The file exceeds the ${maxRows.toLocaleString()} row limit.`);
      continue;
    }
    cell += char;
  }
  if (quoted) throw new CsvParseError("The file ends inside a quoted field.");
  row.push(cell);
  if (row.some(value => value.trim() !== "")) records.push(row);
  if (!records.length) throw new CsvParseError("The file does not contain a header row.");
  const headers = records.shift()!.map(value => value.normalize("NFKC").trim());
  if (!headers.length || headers.some(value => !value)) throw new CsvParseError("Every column needs a header.");
  const normalized = headers.map(value => value.toLocaleLowerCase("en-US"));
  if (new Set(normalized).size !== normalized.length) throw new CsvParseError("Column headers must be unique, ignoring case.");
  if (records.some(values => values.length !== headers.length)) throw new CsvParseError("Each row must have the same number of columns as the header.");
  if (records.length > maxRows) throw new CsvParseError(`The file exceeds the ${maxRows.toLocaleString()} row limit.`);
  return { headers, rows: records.map(values => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]))) };
}

export function safeCsvCell(value: unknown): string {
  const text = String(value ?? "");
  const safe = /^[\s]*[=+@\-\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function makeCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map(row => row.map(safeCsvCell).join(",")).join("\r\n") + "\r\n";
}
