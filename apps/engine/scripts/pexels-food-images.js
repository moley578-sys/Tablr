#!/usr/bin/env node
/**
 * Optional stock food photos via Pexels free API (PEXELS_API_KEY in .env).
 * Usage: node scripts/pexels-food-images.js "beef tacos" "burrito"
 * Prints JSON array of image URLs.
 */
'use strict';

const https = require('https');

const queries = process.argv.slice(2);
const apiKey = (process.env.PEXELS_API_KEY || '').trim();

if (!apiKey || !queries.length) {
  process.stdout.write('[]');
  process.exit(0);
}

function pexelsSearch(query) {
  return new Promise((resolve) => {
    const q = encodeURIComponent(`${query} food photography restaurant`);
    const req = https.request(
      {
        hostname: 'api.pexels.com',
        path: `/v1/search?query=${q}&per_page=1&orientation=landscape`,
        method: 'GET',
        headers: { Authorization: apiKey },
        timeout: 8000,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            const photo = (data.photos || [])[0];
            resolve(photo?.src?.large || photo?.src?.medium || '');
          } catch {
            resolve('');
          }
        });
      },
    );
    req.on('error', () => resolve(''));
    req.on('timeout', () => {
      req.destroy();
      resolve('');
    });
    req.end();
  });
}

(async () => {
  const urls = [];
  const seen = new Set();
  for (const q of queries.slice(0, 8)) {
    const url = await pexelsSearch(q);
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }
  process.stdout.write(JSON.stringify(urls));
})();
