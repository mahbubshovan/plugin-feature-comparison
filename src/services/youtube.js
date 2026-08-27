/** YouTube Data API v3 search — recent third-party coverage of a plugin. */
const { truncate, decodeEntities } = require('../lib/helpers');

const isConfigured = () => Boolean(process.env.YOUTUBE_API_KEY);

async function searchVideos(query, { limit = 8, publishedWithinDays = 365 } = {}) {
  if (!isConfigured()) {
    return { results: [], reason: 'No YOUTUBE_API_KEY configured.' };
  }
  const publishedAfter = new Date(Date.now() - publishedWithinDays * 86400000).toISOString();
  const qs = new URLSearchParams({
    key: process.env.YOUTUBE_API_KEY,
    part: 'snippet',
    q: query,
    type: 'video',
    order: 'date',
    maxResults: String(Math.min(limit, 25)),
    publishedAfter,
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${qs}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`YouTube API returned ${res.status}${body ? `: ${truncate(body, 160)}` : ''}`);
  }
  const json = await res.json();
  return {
    results: (json.items || []).map((item) => ({
      title: decodeEntities(item.snippet.title),
      url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
      snippet: truncate(decodeEntities(item.snippet.description || ''), 400),
      published_at: item.snippet.publishedAt ? item.snippet.publishedAt.slice(0, 10) : null,
      channel: item.snippet.channelTitle,
    })),
  };
}

module.exports = { searchVideos, isConfigured };
