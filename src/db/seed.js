/**
 * Idempotent seed: WPDeveloper's plugins, their main competitors, and a shared
 * feature list per category.
 *
 * Feature *statuses* are intentionally NOT seeded. Every plugin starts at
 * "unknown" so the table only ever shows support a team member actually
 * verified — guessing competitor parity here would defeat the point of the tool.
 */
const db = require('./index');

const PLUGINS = [
  // --- ours ---
  { name: 'Essential Blocks',              slug: 'essential-blocks',                     url: 'https://essential-blocks.com',  is_ours: 1, category: 'Blocks / Page Builder' },
  { name: 'Essential Addons for Elementor',slug: 'essential-addons-for-elementor-lite',  url: 'https://essential-addons.com',  is_ours: 1, category: 'Elementor Addons' },
  { name: 'BetterDocs',                    slug: 'betterdocs',                           url: 'https://betterdocs.co',         is_ours: 1, category: 'Documentation / Knowledge Base' },
  { name: 'Templately',                    slug: 'templately',                           url: 'https://templately.com',        is_ours: 1, category: 'Templates / Template Library' },
  { name: 'EmbedPress',                    slug: 'embedpress',                           url: 'https://embedpress.com',        is_ours: 1, category: 'Embeds / Media' },
  { name: 'easy.jobs',                     slug: 'easyjobs',                             url: 'https://easy.jobs',             is_ours: 1, category: 'Recruitment / Job Board' },
  { name: 'ThinkRank AI SEO',              slug: 'thinkrank',                            url: 'https://thinkrank.ai',          is_ours: 1, category: 'SEO' },
  { name: 'xSpeed Cache',                  slug: 'xspeed',                               url: 'https://wpdeveloper.com/xspeed', is_ours: 1, category: 'Performance / Caching' },

  // --- competitors ---
  { name: 'Spectra',                       slug: 'ultimate-addons-for-gutenberg',        url: 'https://wpspectra.com',            is_ours: 0, category: 'Blocks / Page Builder' },
  { name: 'Kadence Blocks',                slug: 'kadence-blocks',                       url: 'https://www.kadencewp.com',        is_ours: 0, category: 'Blocks / Page Builder' },
  { name: 'GenerateBlocks',                slug: 'generateblocks',                       url: 'https://generateblocks.com',       is_ours: 0, category: 'Blocks / Page Builder' },
  { name: 'Stackable',                     slug: 'stackable-ultimate-gutenberg-blocks',  url: 'https://wpstackable.com',          is_ours: 0, category: 'Blocks / Page Builder' },
  { name: 'Getwid',                        slug: 'getwid',                               url: 'https://motopress.com/products/getwid', is_ours: 0, category: 'Blocks / Page Builder' },

  { name: 'ElementsKit',                   slug: 'elementskit-lite',                     url: 'https://wpmet.com/plugin/elementskit', is_ours: 0, category: 'Elementor Addons' },
  { name: 'Happy Addons',                  slug: 'happy-elementor-addons',               url: 'https://happyaddons.com',          is_ours: 0, category: 'Elementor Addons' },
  { name: 'Premium Addons for Elementor',  slug: 'premium-addons-for-elementor',         url: 'https://premiumaddons.com',        is_ours: 0, category: 'Elementor Addons' },
  { name: 'Jeg Elementor Kit',             slug: 'jeg-elementor-kit',                    url: 'https://jegtheme.com',             is_ours: 0, category: 'Elementor Addons' },

  { name: 'weDocs',                        slug: 'wedocs',                               url: 'https://wedocs.co',                is_ours: 0, category: 'Documentation / Knowledge Base' },
  { name: 'Echo Knowledge Base',           slug: 'echo-knowledge-base',                  url: 'https://www.echoknowledgebase.com', is_ours: 0, category: 'Documentation / Knowledge Base' },

  { name: 'Starter Templates',             slug: 'astra-sites',                          url: 'https://startertemplates.com',     is_ours: 0, category: 'Templates / Template Library' },
  { name: 'PDF Embedder',                  slug: 'pdf-embedder',                         url: 'https://wp-pdf.com',               is_ours: 0, category: 'Embeds / Media' },

  { name: 'Rank Math SEO',                 slug: 'seo-by-rank-math',                     url: 'https://rankmath.com',             is_ours: 0, category: 'SEO' },
  { name: 'Yoast SEO',                     slug: 'wordpress-seo',                        url: 'https://yoast.com',                is_ours: 0, category: 'SEO' },
  { name: 'All in One SEO',                slug: 'all-in-one-seo-pack',                  url: 'https://aioseo.com',               is_ours: 0, category: 'SEO' },
  { name: 'SEOPress',                      slug: 'wp-seopress',                          url: 'https://www.seopress.org',         is_ours: 0, category: 'SEO' },

  { name: 'LiteSpeed Cache',               slug: 'litespeed-cache',                      url: 'https://www.litespeedtech.com',    is_ours: 0, category: 'Performance / Caching' },
  { name: 'W3 Total Cache',                slug: 'w3-total-cache',                       url: 'https://www.boldgrid.com/w3-total-cache/', is_ours: 0, category: 'Performance / Caching' },
  { name: 'WP Super Cache',                slug: 'wp-super-cache',                       url: 'https://wordpress.org/plugins/wp-super-cache/', is_ours: 0, category: 'Performance / Caching' },
  { name: 'Autoptimize',                   slug: 'autoptimize',                          url: 'https://autoptimize.com',          is_ours: 0, category: 'Performance / Caching' },
  { name: 'WP-Optimize',                   slug: 'wp-optimize',                          url: 'https://getwpo.com',               is_ours: 0, category: 'Performance / Caching' },
];

const FEATURES = {
  'Blocks / Page Builder': [
    ['Query Loop / Post Grid block', 'Dynamic listing of posts/CPTs with layout and filter controls'],
    ['Form builder block', 'Native form block with fields, validation and submissions'],
    ['Popup / modal builder', 'Trigger-based popups built from blocks'],
    ['Advanced tabs & accordion', 'Nested, styleable tab and accordion blocks'],
    ['Slider / carousel block', 'Content and image carousels with autoplay controls'],
    ['Pricing table block', 'Comparison-style pricing tables with feature rows'],
    ['Testimonial / review block', 'Testimonial layouts, optionally pulling real reviews'],
    ['Countdown timer', 'Evergreen and fixed-date countdowns'],
    ['WooCommerce product blocks', 'Product grids, carousels and cart-aware blocks'],
    ['Global colors & typography presets', 'Site-wide design tokens applied across blocks'],
    ['Per-breakpoint responsive controls', 'Independent desktop/tablet/mobile values'],
    ['Custom CSS per block', 'Block-scoped CSS without leaving the editor'],
    ['Entrance animations & interactions', 'Scroll and hover driven motion'],
    ['Pattern / template library', 'Ready-made patterns importable into the editor'],
    ['Dynamic content / custom field binding', 'Bind block content to meta, ACF or similar'],
    ['Conditional display rules', 'Show/hide blocks by role, date, device or logic'],
    ['Icon library', 'Bundled searchable icon set'],
    ['Conditional asset loading', 'Only load CSS/JS for blocks actually used on the page'],
    ['Full Site Editing template support', 'Blocks usable in FSE templates and template parts'],
    ['AI content or layout generation', 'AI-assisted copy, image or layout creation'],
  ],
  'Elementor Addons': [
    ['Post grid / blog widget', 'Dynamic post listings with multiple layouts'],
    ['Form styler widgets', 'Styling for Contact Form 7, WPForms, Fluent Forms etc.'],
    ['Advanced data table', 'Sortable, searchable tables with mixed content'],
    ['WooCommerce product widgets', 'Product grids, carousels and checkout widgets'],
    ['Mega menu builder', 'Elementor-built mega menus'],
    ['Popup / lightbox', 'Popup widgets or a full popup builder'],
    ['Interactive cards / flip box', 'Hover and flip interaction widgets'],
    ['Team member widget', 'Team/staff profile layouts'],
    ['Pricing table widget', 'Pricing comparison widgets'],
    ['Countdown widget', 'Deadline and evergreen countdowns'],
    ['Custom CSS per widget', 'Widget-scoped CSS'],
    ['Header & footer builder', 'Site-wide header/footer templates'],
    ['Cross-domain copy & paste', 'Copy sections between different sites'],
    ['Conditional display rules', 'Role, device and logic based visibility'],
    ['AI assistant', 'AI-assisted content or layout generation'],
  ],
  'Documentation / Knowledge Base': [
    ['Multiple knowledge bases', 'More than one docs site/space in a single install'],
    ['Instant answer / live search', 'Live search suggestions as the reader types'],
    ['AI chatbot', 'Chatbot answering from your docs content'],
    ['Article analytics', 'Views, searches and popular-article reporting'],
    ['Article reactions & feedback', 'Helpful / not helpful voting'],
    ['Private & role-restricted docs', 'Internal docs limited by role or login'],
    ['Category & tag hierarchy', 'Nested doc categories'],
    ['Automatic table of contents', 'TOC generated from article headings'],
    ['Drag & drop article ordering', 'Manual ordering of docs and categories'],
    ['Import from other KB plugins', 'Migration tooling from competing plugins'],
    ['Schema markup / SEO controls', 'FAQ/Article structured data'],
    ['Multi-language support', 'WPML/Polylang compatible docs'],
  ],
  'Templates / Template Library': [
    ['One-click template import', 'Import a template without manual setup'],
    ['Cloud storage / workspace', 'Save templates to a personal or team cloud'],
    ['Team collaboration', 'Shared workspaces for a team'],
    ['Gutenberg templates', 'Templates for the block editor'],
    ['Elementor templates', 'Templates for Elementor'],
    ['Block & section level templates', 'Import single sections, not just full pages'],
    ['WooCommerce templates', 'Store-specific ready-made pages'],
    ['Save custom template', 'Save your own designs back into the library'],
    ['Full site / ready site import', 'Complete multi-page site packs'],
    ['AI template generation', 'AI-generated layouts or content'],
  ],
  'Embeds / Media': [
    ['YouTube & Vimeo embeds', 'Video embeds with player controls'],
    ['PDF embed & viewer', 'Inline PDF viewing'],
    ['3D FlipBook', 'Page-turning document viewer'],
    ['Google Docs / Sheets / Slides', 'Google Workspace document embeds'],
    ['Social feed embeds', 'Instagram, Facebook, X feeds'],
    ['Google Reviews / business reviews', 'Review widgets pulled from Google'],
    ['Lazy loading for embeds', 'Defer heavy iframes until scrolled into view'],
    ['Custom player branding', 'Custom colors, logo and controls'],
    ['Content protection', 'Password or role gated embeds'],
    ['Embed analytics', 'Views and interaction tracking'],
  ],
  'Recruitment / Job Board': [
    ['Job listing page', 'Public list of open roles'],
    ['Career page builder', 'Branded careers landing page'],
    ['Application form builder', 'Custom fields on the application form'],
    ['Candidate pipeline', 'Stage-based candidate tracking'],
    ['Resume parsing', 'Extract structured data from uploaded CVs'],
    ['AI candidate scoring', 'AI ranking or screening of applicants'],
    ['Interview scheduling', 'Book and manage interview slots'],
    ['Email templates & automation', 'Templated candidate communication'],
    ['External job board sync', 'Publish to Indeed/LinkedIn style boards'],
    ['Multi-company support', 'More than one hiring company per install'],
  ],
  'SEO': [
    ['Title & meta tag control', 'Per-post SEO title, description and template variables'],
    ['XML sitemaps', 'Generated sitemaps including images and custom post types'],
    ['Schema / structured data', 'JSON-LD markup for articles, products, FAQs and more'],
    ['Local SEO', 'Business, location and opening-hours markup'],
    ['Google Search Console integration', 'Connect and surface Search Console data in wp-admin'],
    ['Content analysis', 'On-page readability and keyword scoring as you write'],
    ['AI content assistance', 'AI-generated titles, descriptions or content suggestions'],
    ['Redirection manager', 'Create and manage 301/302 redirects'],
    ['404 monitoring', 'Log and act on not-found URLs'],
    ['Breadcrumbs', 'Breadcrumb output with schema'],
    ['Open Graph & social previews', 'Facebook/X card control per post'],
    ['WooCommerce SEO', 'Product schema and store-specific optimisation'],
    ['Bulk SEO editing', 'Edit titles and descriptions across many posts at once'],
    ['Role-based access', 'Limit who can change SEO settings'],
    ['Import from other SEO plugins', 'Migrate settings and meta from a competitor'],
  ],
  'Performance / Caching': [
    ['Page caching', 'Full-page HTML cache'],
    ['Object caching', 'Redis/Memcached backed object cache'],
    ['Browser caching headers', 'Cache-Control and expiry header control'],
    ['CSS & JS minification', 'Minify static assets'],
    ['CSS & JS combination', 'Combine files to cut requests'],
    ['Critical CSS / unused CSS removal', 'Inline above-the-fold CSS and strip the rest'],
    ['Defer & delay JavaScript', 'Defer parsing and delay until interaction'],
    ['Image lazy loading', 'Defer offscreen images and iframes'],
    ['Image optimisation / WebP', 'Compress and serve next-gen image formats'],
    ['CDN integration', 'Rewrite assets to a CDN origin'],
    ['Database cleanup', 'Remove revisions, transients and overhead'],
    ['Preloading / cache warmup', 'Crawl the site to pre-build the cache'],
    ['Mobile-specific cache', 'Separate cache bucket for mobile'],
    ['Cache exclusions & rules', 'Per-URL, cookie and query-string rules'],
    ['Performance reporting', 'Built-in speed or Core Web Vitals reporting'],
    ['AI-assisted optimisation', 'AI recommendations or automatic tuning'],
  ],
};

const insertPlugin = db.prepare(`
  INSERT INTO plugins (name, slug, url, is_ours, category)
  VALUES (@name, @slug, @url, @is_ours, @category)
  ON CONFLICT (slug) DO NOTHING
`);
const pluginExistsByName = db.prepare('SELECT id FROM plugins WHERE name = ?');
const insertFeature = db.prepare(`
  INSERT INTO features (name, description, category, sort_order)
  VALUES (@name, @description, @category, @sort_order)
  ON CONFLICT (category, name) DO NOTHING
`);

function seed() {
  let plugins = 0;
  let features = 0;

  db.transaction(() => {
    for (const p of PLUGINS) {
      // `slug` is NULL for off-wp.org products, and NULL never conflicts — guard by name.
      if (!p.slug && pluginExistsByName.get(p.name)) continue;
      const info = insertPlugin.run(p);
      plugins += info.changes;
    }
    for (const [category, list] of Object.entries(FEATURES)) {
      list.forEach(([name, description], i) => {
        features += insertFeature.run({ name, description, category, sort_order: i }).changes;
      });
    }
  })();

  return { plugins, features };
}

if (require.main === module) {
  const result = seed();
  console.log(`Seeded ${result.plugins} new plugin(s) and ${result.features} new feature(s).`);
  console.log('All feature statuses start as "unknown" — verify them in the app.');
}

module.exports = { seed, PLUGINS, FEATURES };
