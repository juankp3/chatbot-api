import { tavily } from '@tavily/core';

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

export async function search(query, { maxResults = 5 } = {}) {
  const res = await client.search(query, {
    maxResults,
    searchDepth: 'basic',
  });
  return res.results.map(({ title, url, content }) => ({ title, url, content }));
}
