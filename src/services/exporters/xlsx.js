const ExcelJS = require('exceljs');
const { toMatrix } = require('./tabular');
const { STATUS_META } = require('../../lib/helpers');

const FILL = {
  supported:     'FFDCFCE7',
  partial:       'FFFEF9C3',
  not_supported: 'FFFEE2E2',
  unknown:       'FFF3F4F6',
};
const FONT = {
  supported:     'FF15803D',
  partial:       'FFA16207',
  not_supported: 'FFB91C1C',
  unknown:       'FF6B7280',
};

function statusOfCell(text) {
  for (const [key, meta] of Object.entries(STATUS_META)) {
    if (String(text).startsWith(meta.label)) return key;
  }
  return null;
}

async function buildWorkbook(data) {
  const m = toMatrix(data);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WPDeveloper Plugin Comparison';
  wb.created = new Date();

  const ws = wb.addWorksheet('Comparison', { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] });

  const title = ws.addRow([`${data.primary.name} vs ${data.competitors.map((c) => c.name).join(', ') || '—'}`]);
  title.font = { bold: true, size: 14 };
  ws.addRow([`Feature list: ${data.category}`]).font = { color: { argb: 'FF6B7280' } };

  const head = ws.addRow(m.header);
  head.font = { bold: true, color: { argb: 'FF111827' } };
  head.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  // Highlight our column.
  head.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };

  ws.addRow(m.metaRow).font = { color: { argb: 'FF6B7280' }, size: 10 };
  ws.addRow(m.scoreRow).font = { color: { argb: 'FF6B7280' }, size: 10, bold: true };

  for (const row of m.rows) {
    const r = ws.addRow(row);
    r.alignment = { vertical: 'top', wrapText: true };
    for (let i = 3; i <= row.length; i += 1) {
      const status = statusOfCell(row[i - 1]);
      if (!status) continue;
      const cell = r.getCell(i);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[status] } };
      cell.font = { color: { argb: FONT[status] } };
    }
  }

  ws.columns = m.header.map((h, i) => ({ width: i === 0 ? 24 : i === 1 ? 34 : 30 }));

  const gaps = wb.addWorksheet('Gap summary');
  const gTitle = gaps.addRow([`Features competitors have that ${data.primary.name} doesn't`]);
  gTitle.font = { bold: true, size: 13 };
  gaps.addRow([]);
  const gHead = gaps.addRow(m.gapHeader);
  gHead.font = { bold: true };
  gHead.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } }; });
  if (m.gapRows.length) m.gapRows.forEach((row) => gaps.addRow(row).alignment = { wrapText: true, vertical: 'top' });
  else gaps.addRow(['—', 'No gaps found in the scored features', '', '', '']);
  gaps.columns = m.gapHeader.map((h, i) => ({ width: i < 2 ? 30 : 34 }));

  return wb;
}

module.exports = { buildWorkbook };
