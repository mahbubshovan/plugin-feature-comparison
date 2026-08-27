/**
 * Web search abstraction. Supports SerpAPI, Google Custom Search JSON API and
 * Bing Web Search — whichever is configured via env. Returns [] (plus a reason)
 * when nothing is configured, so the research feed degrades gracefully rather
 * than erroring out the whole refresh.
 */
const { truncate } = require('../lib/helpers');

function provider() {
  if (process.env.SERPAPI_KEY) return 'serpapi';
  if (process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_ID) return 'google_cse';
  if (process.env.BING_SEARCH_KEY) return 'bing';
  return null;
}

const isConfigured = () => provider() !== null;

async function getJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Search API returned ${res.status}`);
  return res.json();
}

async function search(query, { limit = 8 } = {}) {
  const which = provider();
  if (!which) return { results: [], provider: null, reason: 'No web search API key configured (set SERPAPI_KEY, GOOGLE_CSE_KEY + GOOGLE_CSE_ID, or BING_SEARCH_KEY).' };

  let results = [];
  if (which === 'serpapi') {
    const qs = new URLSearchParams({ engine: 'google', q: query, num: String(limit), api_key: process.env.SERPAPI_KEY });
    const json = await getJson(`https://serpapi.com/search.json?${qs}`);
    results = (json.organic_results || []).map((r) => ({
      title: r.title, url: r.link, snippet: r.snippet || '', published_at: r.date || null,
    }));
  } else if (which === 'google_cse') {
    const qs = new URLSearchParams({ key: process.env.GOOGLE_CSE_KEY, cx: process.env.GOOGLE_CSE_ID, q: query, num: String(Math.min(limit, 10)) });
    const json = await getJson(`https://www.googleapis.com/customsearch/v1?${qs}`);
    results = (json.items || []).map((r) => ({
      title: r.title, url: r.link, snippet: r.snippet || '', published_at: null,
    }));
  } else {
    const qs = new URLSearchParams({ q: query, count: String(limit), responseFilter: 'Webpages' });
    const json = await getJson(`https://api.bing.microsoft.com/v7.0/search?${qs}`, {
      headers: { 'Ocp-Apim-Subscription-Key': process.env.BING_SEARCH_KEY },
    });
    results = ((json.webPages && json.webPages.value) || []).map((r) => ({
      title: r.name, url: r.url, snippet: r.snippet || '', published_at: r.datePublished || null,
    }));
  }

  return {
    provider: which,
    results: results.filter((r) => r.url).slice(0, limit).map((r) => ({ ...r, snippet: truncate(r.snippet, 400) })),
  };
}

module.exports = { search, isConfigured, provider };
