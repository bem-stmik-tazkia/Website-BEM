/**
 * Zero-dependency OOXML (.xlsx) & Excel-friendly CSV generator.
 * Ensures spreadsheets open with proper columns, auto widths, frozen headers,
 * wrapped multi-line cells, and text-safe IDs/phone numbers (no 2.61E+11 truncation).
 */

export interface ExcelSheetInput {
  name: string;
  headers: string[];
  rows: Array<Array<string | number | boolean | null | undefined>>;
  title?: string;
  subtitle?: string;
  headerTheme?: "navy" | "emerald" | "amber";
  tabColor?: string; // 6-char hex without '#', e.g. "1B4086"
}

const textEncoder = new TextEncoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(raw: unknown): string {
  const str = String(raw ?? "")
    // Strip XML 1.0 illegal control characters while preserving \t (0x09), \n (0x0A), \r (0x0D)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r\n?/g, "\n");
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = (name || `Sheet${index + 1}`)
    .replace(/[\\/?*\[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
}

function toColLetter(colIndexOneBased: number): string {
  let n = colIndexOneBased;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function computeColumnWidths(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): number[] {
  return headers.map((header, colIdx) => {
    let maxLen = Math.max(7, String(header || "").length + 4);
    for (const row of rows) {
      const cellStr = String(row[colIdx] ?? "");
      const lines = cellStr.split(/\r?\n/);
      for (const line of lines) {
        if (line.length + 3 > maxLen) {
          maxLen = line.length + 3;
        }
      }
    }
    return Math.min(48, Math.max(7, maxLen));
  });
}

function estimateRowHeight(
  row: Array<string | number | boolean | null | undefined>,
  colWidths: number[]
): number {
  let maxVisualLines = 1;
  for (let i = 0; i < colWidths.length; i++) {
    const val = String(row[i] ?? "");
    if (!val) continue;
    const effectiveWidth = Math.max(8, colWidths[i] - 3);
    let cellLines = 0;
    for (const seg of val.split(/\r?\n/)) {
      cellLines += Math.max(1, Math.ceil(seg.length / effectiveWidth));
    }
    if (cellLines > maxVisualLines) {
      maxVisualLines = cellLines;
    }
  }
  return Math.min(220, Math.max(22, maxVisualLines * 15 + 8));
}

function resolveDataCellStyle(
  cellText: string,
  headerText: string,
  isZebra: boolean
): number {
  const normalizedVal = cellText.trim().toLowerCase();
  const normalizedHeader = headerText.trim().toLowerCase();

  // Status badge coloring
  if (normalizedHeader === "status") {
    if (normalizedVal === "diterima" || normalizedVal === "accepted") return 5;
    if (normalizedVal === "menunggu" || normalizedVal === "pending") return 6;
    if (normalizedVal === "ditolak" || normalizedVal === "rejected") return 7;
  }

  // Clickable-style URL coloring
  if (cellText.startsWith("https://") || cellText.startsWith("http://")) {
    return isZebra ? 13 : 12;
  }

  // Centered index / numeric count columns
  if (
    normalizedHeader === "no" ||
    normalizedHeader === "anggota ke" ||
    normalizedHeader === "kuota dibutuhkan" ||
    normalizedHeader === "terisi aktif" ||
    normalizedHeader === "sisa kuota" ||
    normalizedHeader === "ditolak" ||
    normalizedHeader === "rating (1-5)" ||
    normalizedHeader === "jumlah masukan" ||
    normalizedHeader === "persentase"
  ) {
    return isZebra ? 9 : 8;
  }

  return isZebra ? 2 : 0;
}

function getHeaderStyleIndex(theme?: "navy" | "emerald" | "amber"): number {
  if (theme === "emerald") return 10;
  if (theme === "amber") return 11;
  return 1;
}

function getBannerTitleStyleIndex(theme?: "navy" | "emerald" | "amber"): number {
  if (theme === "emerald") return 14;
  if (theme === "amber") return 15;
  return 3;
}

function getBannerSubtitleStyleIndex(theme?: "navy" | "emerald" | "amber"): number {
  if (theme === "emerald") return 16;
  if (theme === "amber") return 17;
  return 4;
}

function buildWorksheetXml(sheet: ExcelSheetInput, sheetIndex: number): string {
  const colWidths = computeColumnWidths(sheet.headers, sheet.rows);
  const colCount = Math.max(1, sheet.headers.length);
  const lastCol = toColLetter(colCount);

  const hasTitle = Boolean(sheet.title && sheet.title.trim());
  const hasSubtitle = hasTitle && Boolean(sheet.subtitle && sheet.subtitle.trim());
  const headerRowNum = hasTitle ? (hasSubtitle ? 3 : 2) : 1;
  const totalRows = sheet.rows.length + headerRowNum;

  const colsXml = colWidths
    .map(
      (width, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${width.toFixed(1)}" customWidth="1"/>`
    )
    .join("");

  const rowsXmlParts: string[] = [];
  const mergeCells: string[] = [];

  if (hasTitle) {
    const titleStyle = getBannerTitleStyleIndex(sheet.headerTheme);
    const titleCells = sheet.headers
      .map((_, colIdx) => {
        const ref = `${toColLetter(colIdx + 1)}1`;
        if (colIdx === 0) {
          return `<c r="${ref}" s="${titleStyle}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(sheet.title)}</t></is></c>`;
        }
        return `<c r="${ref}" s="${titleStyle}"/>`;
      })
      .join("");
    rowsXmlParts.push(`<row r="1" ht="32" customHeight="1">${titleCells}</row>`);
    if (colCount > 1) {
      mergeCells.push(`<mergeCell ref="A1:${lastCol}1"/>`);
    }
  }

  if (hasSubtitle) {
    const subStyle = getBannerSubtitleStyleIndex(sheet.headerTheme);
    const subCells = sheet.headers
      .map((_, colIdx) => {
        const ref = `${toColLetter(colIdx + 1)}2`;
        if (colIdx === 0) {
          return `<c r="${ref}" s="${subStyle}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(sheet.subtitle)}</t></is></c>`;
        }
        return `<c r="${ref}" s="${subStyle}"/>`;
      })
      .join("");
    rowsXmlParts.push(`<row r="2" ht="22" customHeight="1">${subCells}</row>`);
    if (colCount > 1) {
      mergeCells.push(`<mergeCell ref="A2:${lastCol}2"/>`);
    }
  }

  const headerStyleIdx = getHeaderStyleIndex(sheet.headerTheme);
  const headerCellsXml = sheet.headers
    .map((h, colIdx) => {
      const ref = `${toColLetter(colIdx + 1)}${headerRowNum}`;
      return `<c r="${ref}" s="${headerStyleIdx}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(h)}</t></is></c>`;
    })
    .join("");
  rowsXmlParts.push(
    `<row r="${headerRowNum}" ht="30" customHeight="1">${headerCellsXml}</row>`
  );

  sheet.rows.forEach((row, rIdx) => {
    const excelRow = rIdx + headerRowNum + 1;
    const isZebra = rIdx % 2 === 1;
    const ht = estimateRowHeight(row, colWidths);
    const cellsXml = sheet.headers
      .map((headerText, colIdx) => {
        const ref = `${toColLetter(colIdx + 1)}${excelRow}`;
        const rawVal = row[colIdx];
        const cellText = rawVal === null || rawVal === undefined ? "" : String(rawVal);
        const styleIdx = resolveDataCellStyle(cellText, headerText, isZebra);
        return `<c r="${ref}" s="${styleIdx}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cellText)}</t></is></c>`;
      })
      .join("");
    rowsXmlParts.push(
      `<row r="${excelRow}" ht="${ht}" customHeight="1">${cellsXml}</row>`
    );
  });

  const tabSelectedAttr = sheetIndex === 0 ? ' tabSelected="1"' : "";
  const cleanTabColor = sheet.tabColor?.replace(/[^0-9A-Fa-f]/g, "").slice(0, 6);
  const tabColorXml =
    cleanTabColor && cleanTabColor.length === 6
      ? `<tabColor rgb="FF${cleanTabColor.toUpperCase()}"/>`
      : "";
  const mergeXml =
    mergeCells.length > 0
      ? `<mergeCells count="${mergeCells.length}">${mergeCells.join("")}</mergeCells>`
      : "";

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetPr>${tabColorXml}<pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView${tabSelectedAttr} workbookViewId="0"><pane ySplit="${headerRowNum}" topLeftCell="A${headerRowNum + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="20"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXmlParts.join("")}</sheetData>` +
    mergeXml +
    `<autoFilter ref="A${headerRowNum}:${lastCol}${totalRows}"/>` +
    `<pageMargins left="0.5" right="0.5" top="0.7" bottom="0.7" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`
  );
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="11">` +
    `<font><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>` + // 0: body
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` + // 1: header white bold
    `<font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` + // 2: banner title white bold
    `<font><i/><sz val="10"/><color rgb="FF1E3A8A"/><name val="Calibri"/></font>` + // 3: subtitle navy italic
    `<font><b/><sz val="10"/><color rgb="FF166534"/><name val="Calibri"/></font>` + // 4: status green bold
    `<font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>` + // 5: status amber bold
    `<font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>` + // 6: status red bold
    `<font><b/><sz val="11"/><color rgb="FF334155"/><name val="Calibri"/></font>` + // 7: index/number bold
    `<font><u/><sz val="10"/><color rgb="FF1D4ED8"/><name val="Calibri"/></font>` + // 8: url blue underline
    `<font><i/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>` + // 9: subtitle emerald italic
    `<font><i/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>` + // 10: subtitle amber italic
    `</fonts>` +
    `<fills count="14">` +
    `<fill><patternFill patternType="none"/></fill>` + // 0: none
    `<fill><patternFill patternType="gray125"/></fill>` + // 1: gray125 (reserved by Excel)
    `<fill><patternFill patternType="solid"><fgColor rgb="FF1B4086"/><bgColor indexed="64"/></patternFill></fill>` + // 2: navy header
    `<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>` + // 3: zebra soft blue
    `<fill><patternFill patternType="solid"><fgColor rgb="FF0F295C"/><bgColor indexed="64"/></patternFill></fill>` + // 4: deep navy title
    `<fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/><bgColor indexed="64"/></patternFill></fill>` + // 5: light blue subtitle
    `<fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/><bgColor indexed="64"/></patternFill></fill>` + // 6: emerald status bg
    `<fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/><bgColor indexed="64"/></patternFill></fill>` + // 7: amber status bg
    `<fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/><bgColor indexed="64"/></patternFill></fill>` + // 8: rose status bg
    `<fill><patternFill patternType="solid"><fgColor rgb="FF047857"/><bgColor indexed="64"/></patternFill></fill>` + // 9: emerald header
    `<fill><patternFill patternType="solid"><fgColor rgb="FFB45309"/><bgColor indexed="64"/></patternFill></fill>` + // 10: amber header
    `<fill><patternFill patternType="solid"><fgColor rgb="FF064E3B"/><bgColor indexed="64"/></patternFill></fill>` + // 11: deep emerald title
    `<fill><patternFill patternType="solid"><fgColor rgb="FF78350F"/><bgColor indexed="64"/></patternFill></fill>` + // 12: deep amber title
    `<fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/><bgColor indexed="64"/></patternFill></fill>` + // 13: light emerald subtitle
    `</fills>` +
    `<borders count="3">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` + // 0: none
    `<border>` + // 1: standard cell thin border
    `<left style="thin"><color rgb="FFCBD5E1"/></left>` +
    `<right style="thin"><color rgb="FFCBD5E1"/></right>` +
    `<top style="thin"><color rgb="FFCBD5E1"/></top>` +
    `<bottom style="thin"><color rgb="FFCBD5E1"/></bottom>` +
    `<diagonal/>` +
    `</border>` +
    `<border>` + // 2: header border with warm accent bottom
    `<left style="thin"><color rgb="FF94A3B8"/></left>` +
    `<right style="thin"><color rgb="FF94A3B8"/></right>` +
    `<top style="thin"><color rgb="FF94A3B8"/></top>` +
    `<bottom style="medium"><color rgb="FFF59E0B"/></bottom>` +
    `<diagonal/>` +
    `</border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="18">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` + // 0: body white
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` + // 1: header navy
    `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` + // 2: body zebra
    `<xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` + // 3: title navy
    `<xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` + // 4: subtitle navy
    `<xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` + // 5: status accepted
    `<xf numFmtId="0" fontId="5" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` + // 6: status pending
    `<xf numFmtId="0" fontId="6" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` + // 7: status rejected
    `<xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>` + // 8: centered bold white
    `<xf numFmtId="0" fontId="7" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>` + // 9: centered bold zebra
    `<xf numFmtId="0" fontId="1" fillId="9" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` + // 10: header emerald
    `<xf numFmtId="0" fontId="1" fillId="10" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` + // 11: header amber
    `<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` + // 12: url white
    `<xf numFmtId="0" fontId="8" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` + // 13: url zebra
    `<xf numFmtId="0" fontId="2" fillId="11" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` + // 14: title emerald
    `<xf numFmtId="0" fontId="2" fillId="12" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` + // 15: title amber
    `<xf numFmtId="0" fontId="9" fillId="13" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` + // 16: subtitle emerald
    `<xf numFmtId="0" fontId="10" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` + // 17: subtitle amber
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `<dxfs count="0"/>` +
    `</styleSheet>`
  );
}

interface ZipEntrySpec {
  name: string;
  content: Uint8Array;
}

function buildStoredZip(entries: ZipEntrySpec[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const dosTime = 0x0000;
  const dosDate = 0x5c21; // 2026-01-01
  const zipFlags = 0x0000; // Entries are strictly ASCII paths

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const data = entry.content;
    const sum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(localHeader.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, zipFlags, true);
    ldv.setUint16(8, 0, true); // compression = STORE
    ldv.setUint16(10, dosTime, true);
    ldv.setUint16(12, dosDate, true);
    ldv.setUint32(14, sum, true);
    ldv.setUint32(18, data.length, true);
    ldv.setUint32(22, data.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(centralHeader.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, zipFlags, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, dosTime, true);
    cdv.setUint16(14, dosDate, true);
    cdv.setUint32(16, sum, true);
    cdv.setUint32(20, data.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let cursor = 0;
  for (const p of localParts) {
    output.set(p, cursor);
    cursor += p.length;
  }
  for (const p of centralParts) {
    output.set(p, cursor);
    cursor += p.length;
  }
  output.set(eocd, cursor);
  return output;
}

export function buildXlsxBytes(sheetsInput: ExcelSheetInput[]): Uint8Array {
  const sheets = sheetsInput.map((s, idx) => ({
    ...s,
    name: sanitizeSheetName(s.name, idx),
  }));

  const usedNames = new Set<string>();
  for (const s of sheets) {
    let candidate = s.name;
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const tail = ` ${suffix++}`;
      candidate = `${s.name.slice(0, 31 - tail.length)}${tail}`;
    }
    s.name = candidate;
    usedNames.add(candidate.toLowerCase());
  }

  const sheetOverrides = sheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join("");

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheetOverrides +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookSheetsXml = sheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join("");

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews>` +
    `<sheets>${workbookSheetsXml}</sheets>` +
    `</workbook>`;

  const sheetRelsXml = sheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join("");

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheetRelsXml +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const zipEntries: ZipEntrySpec[] = [
    { name: "[Content_Types].xml", content: textEncoder.encode(contentTypesXml) },
    { name: "_rels/.rels", content: textEncoder.encode(rootRelsXml) },
    { name: "xl/workbook.xml", content: textEncoder.encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", content: textEncoder.encode(workbookRelsXml) },
    { name: "xl/styles.xml", content: textEncoder.encode(buildStylesXml()) },
    ...sheets.map((s, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: textEncoder.encode(buildWorksheetXml(s, idx)),
    })),
  ];

  return buildStoredZip(zipEntries);
}

/**
 * Generates semicolon-delimited UTF-8 CSV with CRLF line endings for Indonesian/European Excel compatibility
 * and neutralizes formula injection (=, +, -, @) while preserving numeric readability.
 */
export function buildSemicolonCsvContent(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
  delimiter = ";"
): string {
  const escapeCell = (raw: unknown): string => {
    let str = String(raw ?? "").replace(/\r\n?/g, "\n");
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };

  const lines = [
    headers.map(escapeCell).join(delimiter),
    ...rows.map((row) => headers.map((_, i) => escapeCell(row[i])).join(delimiter)),
  ];

  return "\uFEFF" + lines.join("\r\n");
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadXlsxWorkbook(
  filename: string,
  sheets: ExcelSheetInput[]
): void {
  const bytes = buildXlsxBytes(sheets);
  const safeName = filename.toLowerCase().endsWith(".xlsx")
    ? filename
    : `${filename}.xlsx`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerBlobDownload(blob, safeName);
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
  delimiter = ";"
): void {
  const csvContent = buildSemicolonCsvContent(headers, rows, delimiter);
  const safeName = filename.toLowerCase().endsWith(".csv")
    ? filename
    : `${filename}.csv`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  triggerBlobDownload(blob, safeName);
}
