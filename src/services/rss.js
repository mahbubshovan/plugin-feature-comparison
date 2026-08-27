const Parser = require('rss-parser');
const { truncate, decodeEntities } = require('../lib/helpers');

const parser = new Parser({
  timeout: 20000,
  headers: { 'User-Agent': 'WPDeveloper-Plugin-Comparison/1.0 (internal tool)' },
});

async function fetchFeed(feedUrl, { limit = 10 } = {}) {
  const feed = await parser.parseURL(feedUrl);
  return (feed.items || []).slice(0, limit).map((item) => ({
    title: decodeEntities(item.title || 'Untitled post'),
    url: item.link,
    snippet: truncate(decodeEntities(String(item.contentSnippet || item.content || '').replace(/<[^>]+>/g, ' ')), 400),
    published_at: item.isoDate ? item.isoDate.slice(0, 10) : (item.pubDate ? new Date(item.pubDate).toISOString().slice(0, 10) : null),
  })).filter((i) => i.url);
}

module.exports = { fetchFeed };
