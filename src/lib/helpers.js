const STATUSES = ['supported', 'partial', 'not_supported', 'unknown'];

const STATUS_META = {
  supported:     { label: 'Supported',     badge: 'bg-green-50 text-green-700 ring-green-600/20',   dot: 'bg-green-500',  short: 'Yes' },
  partial:       { label: 'Partial',       badge: 'bg-yellow-50 text-yellow-700 ring-yellow-600/20', dot: 'bg-yellow-500', short: 'Partial' },
  not_supported: { label: 'Not supported', badge: 'bg-red-50 text-red-700 ring-red-600/20',         dot: 'bg-red-500',    short: 'No' },
  unknown:       { label: 'Unknown',       badge: 'bg-gray-50 text-gray-500 ring-gray-500/20',      dot: 'bg-gray-400',   short: '—' },
};

const SOURCE_TYPE_META = {
  official_site:    { label: 'Official site', badge: 'bg-indigo-50 text-indigo-700' },
  blog:             { label: 'Blog',          badge: 'bg-sky-50 text-sky-700' },
  youtube:          { label: 'YouTube',       badge: 'bg-red-50 text-red-700' },
  social:           { label: 'Social',        badge: 'bg-purple-50 text-purple-700' },
  wp_org_changelog: { label: 'WP.org',        badge: 'bg-slate-100 text-slate-700' },
  web_search:       { label: 'Web search',    badge: 'bg-amber-50 text-amber-700' },
};

function formatInstalls(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M+`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K+`;
  return String(n);
}

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(String(value).replace(' ', 'T') + (/[Z+]/.test(String(value)) ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function timeAgo(value) {
  if (!value) return 'never';
  const d = new Date(String(value).replace(' ', 'T') + (/[Z+]/.test(String(value)) ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return String(value);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.round(days / 30)}mo ago`;
}

function decodeEntities(str) {
  if (!str) return str;
  return String(str)
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&ndash;/g, '–').replace(/&mdash;/g, '—');
}

function truncate(str, n = 240) {
  if (!str) return '';
  const s = String(str).replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/**
 * wordpress.org names are marketing strings ("Page Builder Gutenberg Blocks –
 * CoBlocks"). Split on the usual separators and keep the segment that actually
 * names the product — matched via the slug, since the brand is as often last as
 * first. Falls back to the leading segment.
 */
function shortenName(name, slug = null) {
  if (!name) return name;
  const clean = decodeEntities(String(name)).trim();
  if (clean.length <= 26) return clean;

  const segments = clean.split(/\s*[–—|:,]\s*|\s+-\s+/).map((x) => x.trim()).filter((x) => x.length >= 2);
  if (!segments.length) return clean;

  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  let best = segments[0];
  if (slug) {
    const target = norm(slug);
    const hit = segments.find((seg) => norm(seg) && (norm(seg).includes(target) || target.includes(norm(seg))));
    if (hit) best = hit;
  }
  return best.length > 42 ? `${best.slice(0, 41)}…` : best;
}

// A stable accent per category, so the same list always reads the same colour.
const CATEGORY_ACCENTS = [
  { chip: 'bg-violet-50 text-violet-700 ring-violet-600/15',   bar: 'from-violet-500 to-indigo-500',   dot: 'bg-violet-500' },
  { chip: 'bg-sky-50 text-sky-700 ring-sky-600/15',            bar: 'from-sky-500 to-cyan-500',        dot: 'bg-sky-500' },
  { chip: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',bar: 'from-emerald-500 to-teal-500',    dot: 'bg-emerald-500' },
  { chip: 'bg-amber-50 text-amber-700 ring-amber-600/15',      bar: 'from-amber-500 to-orange-500',    dot: 'bg-amber-500' },
  { chip: 'bg-rose-50 text-rose-700 ring-rose-600/15',         bar: 'from-rose-500 to-pink-500',       dot: 'bg-rose-500' },
  { chip: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-600/15',bar: 'from-fuchsia-500 to-purple-500',  dot: 'bg-fuchsia-500' },
  { chip: 'bg-teal-50 text-teal-700 ring-teal-600/15',         bar: 'from-teal-500 to-emerald-500',    dot: 'bg-teal-500' },
  { chip: 'bg-blue-50 text-blue-700 ring-blue-600/15',         bar: 'from-blue-500 to-indigo-500',     dot: 'bg-blue-500' },
];

function categoryAccent(name) {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return CATEGORY_ACCENTS[hash % CATEGORY_ACCENTS.length];
}

/** Coverage score → traffic-light colour for bars and figures. */
function scoreTone(score) {
  if (score >= 80) return { text: 'text-emerald-600', bar: 'bg-emerald-500', soft: 'bg-emerald-50' };
  if (score >= 55) return { text: 'text-amber-600',  bar: 'bg-amber-500',  soft: 'bg-amber-50' };
  if (score >= 25) return { text: 'text-orange-600', bar: 'bg-orange-500', soft: 'bg-orange-50' };
  return { text: 'text-rose-600', bar: 'bg-rose-500', soft: 'bg-rose-50' };
}

const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

module.exports = {
  STATUSES, STATUS_META, SOURCE_TYPE_META,
  formatInstalls, formatDate, timeAgo, decodeEntities, truncate, nowIso, shortenName,
  categoryAccent, scoreTone,
};
