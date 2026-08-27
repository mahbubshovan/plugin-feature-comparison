/** Shared row model used by every export target (CSV, XLSX, Sheets, Docs). */
const { STATUS_META, formatInstalls } = require('../../lib/helpers');

function toMatrix(data) {
  const header = ['Feature category', 'Feature', ...data.plugins.map((p) => p.name + (p.is_ours ? ' (ours)' : ''))];

  const metaRow = ['', 'Active installs', ...data.plugins.map((p) => formatInstalls(p.active_installs))];
  const scoreRow = ['', 'Coverage score', ...data.stats.map((s) => `${s.score}%`)];

  const rows = [];
  for (const group of data.groups) {
    for (const row of group.rows) {
      rows.push([
        group.category,
        row.feature.name,
        ...row.cells.map((c) => {
          const label = STATUS_META[c.status].label;
          const extras = [c.notes, c.source_url].filter(Boolean).join(' — ');
          return extras ? `${label} (${extras})` : label;
        }),
      ]);
    }
  }

  const gapRows = data.gaps.map((g) => [
    g.feature.category,
    g.feature.name,
    g.supporting.map((c) => c.plugin.name).join(', ') || '—',
    g.partial.map((c) => c.plugin.name).join(', ') || '—',
    STATUS_META[g.primaryCell.status].label,
  ]);

  return {
    header,
    metaRow,
    scoreRow,
    rows,
    gapHeader: ['Feature category', 'Feature', 'Competitors with full support', 'Competitors with partial support', `${data.primary.name} status`],
    gapRows,
  };
}

const csvEscape = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function toCsv(data) {
  const m = toMatrix(data);
  const lines = [
    [`${data.primary.name} vs ${data.competitors.map((c) => c.name).join(', ')}`],
    [`Feature list: ${data.category}`],
    [],
    m.header, m.metaRow, m.scoreRow,
    ...m.rows,
    [],
    [`Gap summary — features competitors have that ${data.primary.name} doesn't`],
    m.gapHeader,
    ...(m.gapRows.length ? m.gapRows : [['—', 'No gaps found in the scored features', '', '', '']]),
  ];
  return lines.map((row) => (row || []).map(csvEscape).join(',')).join('\n');
}

module.exports = { toMatrix, toCsv };
