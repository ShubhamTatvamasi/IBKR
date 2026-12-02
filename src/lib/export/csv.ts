export type Cell = string | number | undefined | null;

function quote(v: Cell): string {
  if (v === undefined || v === null) return '';
  const s = String(v);
  // Spreadsheet programs may evaluate text formulas even inside quoted CSV cells. Preserve real
  // numeric strings as numbers, but neutralize formula-prefixed text from statements/user input.
  const numeric = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*$/;
  const safe = !numeric.test(s) && /^\s*[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** RFC 4180 CSV with CRLF line endings (what Excel and most CA tools expect). */
export function toCsv(rows: Cell[][]): string {
  return rows.map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n';
}
