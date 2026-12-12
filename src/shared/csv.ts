export const CSV_BOM = '\uFEFF';

/** Una celda del CSV: sin fórmulas de Excel (`= + - @`) y entre comillas si lleva comas, comillas o saltos de línea. */
export function csvCell(value: string): string {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Arma un CSV con BOM (para Excel) y saltos `\r\n`. */
export function buildCsv(header: string[], rows: string[][]): string {
    return `${CSV_BOM}${[header, ...rows].map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
