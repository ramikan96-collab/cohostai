// The Google Apps Script the host pastes into the Gmail that receives their Airbnb and Booking.com
// emails. It reads (Gmail read-only permission) and hands each email to the desk's /api/inbound.
// It cannot send, delete or change mail: the manifest below asks Google for read-only access.

export const MAILBOX_MANIFEST = `{
  "timeZone": "Asia/Jerusalem",
  "dependencies": {},
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "oauthScopes": [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp"
  ]
}
`;

export function mailboxScript(deskOrigin: string, key: string): string {
  return `// CohostAI guest desk: mailbox script.
// Every 5 minutes it reads the Airbnb and Booking.com emails in this Gmail and hands each one to
// your desk. It has read-only access: it cannot send, delete or change any email.
// This file holds your desk's mailbox key. Do not share it.

var DESK = ${JSON.stringify(deskOrigin)};
var KEY = ${JSON.stringify(key)};
var SEARCH = '{from:airbnb.com from:booking.com}';
var FIRST_DAYS = 30;     // the first run brings in the last 30 days
var OVERLAP = 30 * 60;   // each run looks 30 minutes further back, for late emails; the desk skips repeats
var WINDOW = 86400;      // mail is read one day at a time, oldest first
var BUDGET = 270;        // seconds per run; Google stops a run at 6 minutes

// Run once: switches on the automatic run and brings in the last 30 days.
function setup() {
  stopTriggers_();
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(5).create();
  var n = sync();
  Logger.log('All set. ' + n + ' emails handed to the desk so far. From now on this runs every 5 minutes.');
}

// Says whether the automatic run is on and how far it has read.
function status() {
  var on = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'sync'; });
  var last = PropertiesService.getScriptProperties().getProperty('LAST_SYNC');
  Logger.log('Automatic run: ' + (on ? 'ON' : 'OFF, run setup') + '. Read up to: ' + (last ? new Date(Number(last) * 1000) : 'nothing yet'));
}

function sync() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return 0; // another run is still going
  try {
    var props = PropertiesService.getScriptProperties();
    var started = Math.floor(Date.now() / 1000);
    var last = Number(props.getProperty('LAST_SYNC') || 0);
    var from = last ? last - OVERLAP : started - FIRST_DAYS * 86400;
    var cache = CacheService.getScriptCache();
    var done = 0;
    while (from < started) {
      var to = Math.min(from + WINDOW, started);
      var found = collect_(from, to, started);
      if (found === null) break; // out of time: this window again next run
      var held = false;
      for (var i = 0; i < found.length; i++) {
        if (Date.now() / 1000 - started > BUDGET) { held = true; break; }
        var id = found[i].getId();
        if (cache.get(id)) continue;
        var r = hand_(found[i]);
        if (r === 'ok') { cache.put(id, '1', 21600); done++; }
        if (r === 'retry') held = true; // keep this window, carry on with the others
      }
      if (held) break;
      props.setProperty('LAST_SYNC', String(to));
      from = to;
    }
    checkIn_();
    return done;
  } finally {
    lock.releaseLock();
  }
}

// The Airbnb and Booking.com emails dated from..to (seconds), oldest first. Null when out of time.
function collect_(from, to, started) {
  var found = [];
  for (var start = 0; ; start += 50) {
    if (Date.now() / 1000 - started > BUDGET) return null;
    // One second wider on both ends, then filtered exactly, so no email falls between two windows.
    var threads = GmailApp.search(SEARCH + ' after:' + (from - 1) + ' before:' + (to + 1), start, 50);
    GmailApp.getMessagesForThreads(threads).forEach(function (msgs) {
      msgs.forEach(function (m) {
        var at = m.getDate().getTime() / 1000;
        if (at >= from && at < to && /@([a-z0-9-]+\\.)*(airbnb|booking)\\.com>?\\s*$/.test(String(m.getFrom()).toLowerCase())) found.push(m);
      });
    });
    if (threads.length < 50) break;
  }
  found.sort(function (a, b) { return a.getDate().getTime() - b.getDate().getTime(); });
  return found;
}

// Hands one email to the desk: 'ok', 'skip' (the desk cannot read this one) or 'retry'.
function hand_(m) {
  var res = post_({ raw: m.getRawContent() });
  var code = res.getResponseCode();
  if (code < 300) { forget_(m.getId()); return 'ok'; }
  if (code < 500 && code !== 429) return 'skip';
  // The desk failed. If it is down, stop and try the same mail next run, without counting.
  if (post_({ ping: true }).getResponseCode() >= 300) throw new Error('The desk could not be reached (' + code + '). It tries again in 5 minutes.');
  // The desk is up but fails on this email: give it three runs, then skip it.
  var fails = JSON.parse(PropertiesService.getScriptProperties().getProperty('FAILS') || '{}');
  fails[m.getId()] = (fails[m.getId()] || 0) + 1;
  var tries = fails[m.getId()];
  if (tries >= 3) delete fails[m.getId()];
  PropertiesService.getScriptProperties().setProperty('FAILS', JSON.stringify(fails));
  if (tries >= 3) { Logger.log('Skipped an email the desk failed on 3 times: ' + m.getSubject()); return 'skip'; }
  return 'retry';
}

function forget_(id) {
  var props = PropertiesService.getScriptProperties();
  var fails = JSON.parse(props.getProperty('FAILS') || '{}');
  if (fails[id]) { delete fails[id]; props.setProperty('FAILS', JSON.stringify(fails)); }
}

// Tells the desk this script is alive, so its Settings can show when Gmail was last checked.
function checkIn_() {
  post_({ ping: true });
}

function post_(body) {
  var res = UrlFetchApp.fetch(DESK + '/api/inbound', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + KEY },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() === 401) {
    stopTriggers_(); // an old copy of the script: switch it off instead of failing every 5 minutes
    throw new Error('The desk refused the mailbox key, so this copy switched itself off. Copy a fresh script from the desk Settings.');
  }
  return res;
}

function stopTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sync') ScriptApp.deleteTrigger(t);
  });
}
`;
}
