'use strict';
// Well-known sites that can be opened by name.
const KNOWN_SITES = {
  gemini: 'https://gemini.google.com', chatgpt: 'https://chatgpt.com', claude: 'https://claude.ai', youtube: 'https://www.youtube.com',
  google: 'https://www.google.com', gmail: 'https://mail.google.com', maps: 'https://maps.google.com', 'google maps': 'https://maps.google.com',
  drive: 'https://drive.google.com', 'google drive': 'https://drive.google.com', whatsapp: 'https://web.whatsapp.com', instagram: 'https://www.instagram.com',
  facebook: 'https://www.facebook.com', twitter: 'https://x.com', x: 'https://x.com', linkedin: 'https://www.linkedin.com', github: 'https://github.com',
  netflix: 'https://www.netflix.com', spotify: 'https://open.spotify.com', amazon: 'https://www.amazon.in', flipkart: 'https://www.flipkart.com',
  wikipedia: 'https://www.wikipedia.org', reddit: 'https://www.reddit.com', 'google translate': 'https://translate.google.com', translate: 'https://translate.google.com',
  calendar: 'https://calendar.google.com', 'google calendar': 'https://calendar.google.com', photos: 'https://photos.google.com', telegram: 'https://web.telegram.org',
};
function knownSite(name) { return KNOWN_SITES[String(name || '').trim().toLowerCase().replace(/^(the )?/, '').replace(/ (app|website|site|web)$/, '')] || null; }
module.exports = { knownSite, KNOWN_SITES_LOOKUP: knownSite };
