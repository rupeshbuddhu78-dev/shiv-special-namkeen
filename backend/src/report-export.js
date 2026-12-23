// Authorized financial report exports: CSV, Excel (SpreadsheetML .xls) and a
// branded PDF summary. All cells are sanitised against spreadsheet formula
// injection (=, +, -, @ prefixes) before they reach any file.

const BRAND = 'Shiv Special Namkeen';

export function sanitizeCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return text.replace(/[\r\n]+/g, ' ').slice(0, 500);
}

export function csvEscape(value) {
  const text = sanitizeCell(value);
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows, headers) {
  const head = headers.map((h) => csvEscape(h.label)).join(',');
  const body = rows.map((row) => headers.map((h) => csvEscape(h.value(row))).join(',')).join('\r\n');
  return `\uFEFF${head}\r\n${body}\r\n`;
}

function xmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

/** SpreadsheetML 2003 — opens natively in Excel and LibreOffice, no deps. */
export function toExcelXml(rows, headers, sheetName = 'Report') {
  const cell = (row, h) => `<Cell><Data ss:Type="String">${xmlEscape(sanitizeCell(h.value(row)))}</Data></Cell>`;
  const headerRow = `<Row>${headers.map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEscape(h.label)}</Data></Cell>`).join('')}</Row>`;
  const body = rows.map((row) => `<Row>${headers.map((h) => cell(row, h)).join('')}</Row>`).join('');
  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="hdr"><Font ss:Bold="1"/></Style></Styles>
<Worksheet ss:Name="${xmlEscape(sheetName.slice(0, 30))}"><Table>${headerRow}${body}</Table></Worksheet>
</Workbook>`;
}

// ---------------------------------------------------------------------------
// Minimal single-page PDF writer using built-in Helvetica fonts. Text-only
// summary reports keep the dependency footprint at zero.
// ---------------------------------------------------------------------------
function pdfEscape(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function pdfTextLine(x, y, size, text, bold = false) {
  const font = bold ? '/F2' : '/F1';
  return `BT ${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${pdfEscape(text)}) Tj ET\n`;
}

export function toPdfSummary({ title, subtitle, generatedAt, lines, sections = [] }) {
  const contentParts = [];
  let y = 800;
  contentParts.push(pdfTextLine(60, y, 20, BRAND, true)); y -= 24;
  contentParts.push(pdfTextLine(60, y, 13, title)); y -= 18;
  contentParts.push(pdfTextLine(60, y, 9, subtitle || '')); y -= 14;
  contentParts.push(pdfTextLine(60, y, 9, `Generated (Asia/Kolkata): ${generatedAt}`)); y -= 24;
  for (const line of lines || []) {
    contentParts.push(pdfTextLine(60, y, 11, String(line.label).slice(0, 80), false));
    contentParts.push(pdfTextLine(430, y, 11, String(line.value).slice(0, 40), true));
    y -= 16;
  }
  for (const section of sections) {
    y -= 10;
    contentParts.push(pdfTextLine(60, y, 12, String(section.title).slice(0, 90), true)); y -= 16;
    for (const row of section.rows || []) {
      contentParts.push(pdfTextLine(60, y, 10, String(row.label).slice(0, 90)));
      contentParts.push(pdfTextLine(430, y, 10, String(row.value).slice(0, 40), true));
      y -= 14;
      if (y < 60) break;
    }
  }
  const content = contentParts.join('');
  const objects = [];
  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [3 0 R] /Count 1 >>`);
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources 4 0 R /Contents 5 0 R >>`);
  objects.push(`<< /Font << /F1 6 0 R /F2 7 0 R >> >>`);
  objects.push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

export function inrPaise(paise) {
  const [int, dec] = (Number(paise || 0) / 100).toFixed(2).split('.');
  return `Rs. ${Number(int).toLocaleString('en-IN')}.${dec}`;
}
