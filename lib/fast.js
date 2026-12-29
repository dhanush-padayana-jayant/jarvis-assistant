'use strict';
// Instant handling of simple commands, so they do not wait for the AI model.
// Returns { reply, actions } or null when the request should go to Gemini.
const { KNOWN_SITES_LOOKUP } = require('./sites');

const LAPTOP_WORDS = '(?:laptop|computer|pc|desktop)';
function titleCase(s) { return s.replace(/\b\w/g, c => c.toUpperCase()); }

async function tryFast({ text, device, tz, helperOnline, tools, devices, now }) {
  let t = String(text || '').toLowerCase().trim()
    .replace(/^(?:hey |ok |okay )?jarvis[ ,.!:]*/, '').replace(/^(?:please |can you |could you |would you )+/, '')
    .replace(/[.!?]+$/, '').replace(/\s+please$/, '').trim();
  if (!t || t.length > 80) return null;
  const laptopMsg = 'The laptop helper is not running, so I cannot do that on your laptop. Start it on the laptop with the helper program.';
  const onLaptop = async (action, value, okReply) => {
    if (!helperOnline) return { reply: laptopMsg, actions: [] };
    const out = await tools.run('laptop_control', { action, value });
    const r = out.result || {};
    return { reply: r.ok ? okReply : ('I could not do that. ' + (r.error || r.message || 'The helper reported a problem.')), actions: [] };
  };

  let m;
  // ----- time and date -----
  if (/^(?:what(?:'s| is) the time|what time is it|time(?: now)?|tell me the time)$/.test(t))
    return { reply: 'It is ' + new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(now) + '.', actions: [] };
  if (/^(?:what(?:'s| is) (?:the )?(?:date|day)(?: today)?|what day is it|today'?s date)$/.test(t))
    return { reply: 'Today is ' + new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now) + '.', actions: [] };

  // ----- timer -----
  if ((m = t.match(/^(?:set (?:a |an )?)?timer (?:for )?(\d+|an?) ?(second|sec|minute|min|hour|hr)s?$/))) {
    const n = /^an?$/.test(m[1]) ? 1 : Number(m[1]);
    const unit = m[2].startsWith('h') ? 3600 : m[2].startsWith('m') ? 60 : 1;
    const out = await tools.run('set_timer', { seconds: n * unit, label: 'Timer' });
    if (!(out.result && out.result.ok)) return null;
    return { reply: 'Timer set for ' + n + ' ' + (unit === 3600 ? 'hour' : unit === 60 ? 'minute' : 'second') + (n === 1 ? '' : 's') + '.', actions: out.actions || [] };
  }

  // ----- laptop volume / media / lock -----
  if ((m = t.match(/^(?:set )?(?:the )?volume (?:to |at )?(\d{1,3}) ?(?:%|percent)?(?: on (?:my |the )?[a-z]+)?$/)) && Number(m[1]) <= 100)
    return onLaptop('volume_set', m[1], 'Volume set to ' + m[1] + ' percent.');
  if (/^(?:volume up|turn (?:the )?volume up|turn it up|louder|increase (?:the )?volume)$/.test(t)) return onLaptop('volume_up', '', 'Volume up.');
  if (/^(?:volume down|turn (?:the )?volume down|turn it down|quieter|lower (?:the )?volume|decrease (?:the )?volume)$/.test(t)) return onLaptop('volume_down', '', 'Volume down.');
  if (/^(?:mute|unmute)(?: (?:the )?(?:laptop|sound|volume|audio))?$/.test(t)) return onLaptop('mute', '', 'Toggled mute.');
  if (/^(?:pause|resume|play|stop)(?: (?:the )?(?:music|song|video|media|playback))?$/.test(t)) return onLaptop('play_pause', '', 'Done.');
  if (/^(?:next|skip)(?: (?:song|track))?$/.test(t)) return onLaptop('next_track', '', 'Next track.');
  if (/^(?:previous|last|go back)(?: (?:song|track))?$/.test(t)) return onLaptop('previous_track', '', 'Previous track.');
  if (/^lock (?:the |my )?(?:screen|laptop|computer|pc)$/.test(t)) return onLaptop('lock_screen', '', 'Locking the screen.');

  // ----- open an app or site -----
  if ((m = t.match(new RegExp('^(?:open|launch) (?:up )?(?:the )?(.+?)(?: (?:app|website|site|page))?(?: (?:on|in) (?:my |the )?(' + LAPTOP_WORDS + '))?$')))) {
    const name = m[1].trim();
    if (!name || name.split(' ').length > 3 || /^(?:a|an|my|some|any|new|all)\b/.test(name)) return null;
    const explicitLaptop = !!m[2];
    const toLaptop = explicitLaptop || device === 'laptop';
    const site = KNOWN_SITES_LOOKUP(name);
    const label = titleCase(name);
    if (toLaptop) {
      if (helperOnline) {
        if (site) { const out = await tools.run('open_website', { url: site, where: 'laptop' }); return { reply: out.result && out.result.ok ? 'Opening ' + label + '.' : 'I could not open it. ' + ((out.result && out.result.error) || ''), actions: [] }; }
        return onLaptop('open_app', name, 'Opening ' + label + '.');
      }
      if (site && device === 'laptop') return { reply: 'Opening ' + label + '.', actions: [{ type: 'open_url', url: site }] };
      if (explicitLaptop || !site) return { reply: laptopMsg, actions: [] };
      return null;
    }
    if (device === 'phone-native') return { reply: 'Opening ' + label + '.', actions: [{ type: 'open_app', name: titleCase(name) }] };
    if (site) return { reply: 'Opening ' + label + '.', actions: [{ type: 'open_url', url: site }] };
    return null;
  }
  return null;
}
module.exports = { tryFast };
