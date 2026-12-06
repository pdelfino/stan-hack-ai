// The one stylesheet and the one script. Pages use them through the helpers and classes listed at the top
// of src/ui/layout.ts. The Content-Security-Policy allows no other style and no other script.

/**
 * The stylesheet served at /app.css. No web fonts, no images from other sites.
 * Ink on paper, with one rubber stamp: red is for the badge, a danger, an error and the focus ring. Nothing else.
 */
export const APP_CSS: string = `
:root {
  --paper: #f5f0e6;
  --ink: #1a1714;
  --muted: #6b6258;
  --line: #d9d0c1;
  --stamp: #c0341d;
  --sheet: rgba(255, 255, 255, 0.5);
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  color-scheme: light;
}

*, *::before, *::after { box-sizing: border-box; }

html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }

body {
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 1.0625rem;
  line-height: 1.5;
  overflow-wrap: break-word;
}

h1, h2, h3 { margin: 0; font-family: var(--serif); font-weight: 600; line-height: 1.15; }
h1 { font-size: 2.25rem; letter-spacing: -0.01em; }
h2 { font-size: 1.5rem; }
h3 { font-size: 1.1875rem; }
p, ul, ol, figure, form { margin: 0; }
ul, ol { padding-left: 1.5rem; }
li + li { margin-top: 0.5rem; }
a { color: inherit; text-decoration-thickness: 1px; text-underline-offset: 0.2em; }
strong { font-weight: 600; }

:focus-visible { outline: 3px solid var(--stamp); outline-offset: 3px; }

/* The frame of every page: a phone column, or the full width for the host's screen. */
.top { border-bottom: 1px solid var(--line); }
.foot { border-top: 1px solid var(--line); color: var(--muted); font-size: 0.875rem; }
.top-in, .foot-in, .page { width: 100%; max-width: 30rem; margin: 0 auto; padding-left: 1.5rem; padding-right: 1.5rem; }
.wide .top-in, .wide .foot-in, .wide .page {
  max-width: none;
  padding-left: clamp(1.5rem, 4vw, 4rem);
  padding-right: clamp(1.5rem, 4vw, 4rem);
}
.top-in { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-top: 1rem; padding-bottom: 1rem; }
.brand { display: inline-flex; align-items: center; gap: 0.5rem; font-family: var(--serif); font-size: 1.375rem; font-weight: 700; text-decoration: none; }
.brand-mark { width: 1.625rem; height: 1.625rem; flex: none; }
.nav { display: flex; gap: 1.25rem; font-size: 0.9375rem; }
.nav a { padding: 0.25rem 0; color: var(--muted); text-decoration: none; }
.nav a:hover { color: var(--ink); text-decoration: underline; }
.page { flex: 1 0 auto; padding-top: 2rem; padding-bottom: 3rem; }
.foot-in { padding-top: 1.25rem; padding-bottom: 2rem; }

/* Layout. */
.stack { display: flex; flex-direction: column; gap: 1.25rem; }
.stack.tight { gap: 0.5rem; }
.stack.loose { gap: 2.5rem; }
.stack > * { min-width: 0; }
.two-col { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem; align-items: start; }
.card { padding: 1.25rem; border: 1px solid var(--line); border-radius: 12px; background: var(--sheet); }
.list { list-style: none; padding: 0; border-top: 1px solid var(--line); }
.list > li { margin: 0; padding: 0.75rem 0; border-bottom: 1px solid var(--line); }
.row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
.row > :first-child { min-width: 0; overflow-wrap: anywhere; }
.row > form { flex: none; }

/* Text. */
.muted { color: var(--muted); }
.small { font-size: 0.875rem; }
.big { font-family: var(--serif); font-size: 1.75rem; line-height: 1.2; }
.tagline { font-family: var(--serif); font-style: italic; font-size: 1.375rem; color: var(--muted); }
.code {
  padding: 1rem 0 1rem 0.3em;
  font-family: var(--mono);
  font-size: clamp(3rem, 17vw, 5.5rem);
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.3em;
  text-align: center;
  white-space: nowrap;
}
.copy {
  padding: 0.875rem 1rem;
  border: 1.5px dashed var(--muted);
  border-radius: 10px;
  background: #ffffff;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  -webkit-user-select: all;
  user-select: all;
}
.notice, .error {
  padding: 0.875rem 1rem;
  border: 1px solid var(--line);
  border-left: 4px solid var(--ink);
  border-radius: 6px;
  background: var(--sheet);
}
.error { border-left-color: var(--stamp); }

/* Buttons: full width and tall on a phone. */
.btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 56px;
  padding: 0.75rem 1.25rem;
  border: 2px solid var(--ink);
  border-radius: 10px;
  background: var(--ink);
  color: var(--paper);
  font-family: var(--sans);
  font-size: 1.0625rem;
  font-weight: 600;
  line-height: 1.2;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  touch-action: manipulation;
}
.btn:hover { opacity: 0.86; }
.btn:active { transform: translateY(1px); }
.btn-quiet { background: transparent; color: var(--ink); }
.btn-danger { background: transparent; border-color: var(--stamp); color: var(--stamp); }
.row .btn { display: inline-flex; width: auto; min-height: 44px; padding: 0.5rem 1rem; font-size: 0.9375rem; }

/* Forms. */
.field { display: flex; flex-direction: column; gap: 0.375rem; }
.field-label { font-size: 0.9375rem; font-weight: 600; }
.field input, .field textarea {
  width: 100%;
  min-height: 56px;
  padding: 0.75rem 1rem;
  border: 1.5px solid var(--muted);
  border-radius: 10px;
  background: #ffffff;
  color: var(--ink);
  font: inherit;
  -webkit-appearance: none;
  appearance: none;
}
.field textarea { min-height: 7rem; line-height: 1.4; resize: vertical; }
.field input:focus-visible, .field textarea:focus-visible { border-color: var(--ink); outline-offset: 2px; }
.field input::placeholder, .field textarea::placeholder { color: var(--muted); opacity: 0.75; }
.hint { color: var(--muted); font-size: 0.875rem; }

/* The badge. Met is the one rubber stamp of the page. */
.badge { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; }
.badge-mark {
  display: inline-block;
  padding: 0.5em 0.6em 0.5em 0.85em;
  border: 2px solid var(--muted);
  border-radius: 8px;
  color: var(--muted);
  font-family: var(--serif);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.25em;
  text-transform: uppercase;
  white-space: nowrap;
}
.badge-met .badge-mark {
  margin: 0.5rem 0.375rem;
  border: 3px double var(--stamp);
  color: var(--stamp);
  font-size: 1.75rem;
  transform: rotate(-4deg);
}
.badge-pending .badge-mark { border-style: dashed; }
.badge-review .badge-mark { border-style: solid; }
.badge-detail { color: var(--muted); font-size: 0.9375rem; }

/* The QR code on a white card. */
.qr-block { display: flex; flex-direction: column; gap: 0.75rem; }
.qr-card { padding: 0.75rem; border: 1px solid var(--line); border-radius: 12px; background: #ffffff; }
.qr { display: block; width: 100%; height: auto; max-height: 80vh; }
.wide .qr { max-height: 60vh; }
.qr-block figcaption { color: var(--muted); font-size: 0.9375rem; text-align: center; }

/* The map of the room: an SVG in a viewBox of about 480 by 300. */
.map { display: block; width: 100%; height: auto; max-height: 60vh; border: 1px solid var(--line); border-radius: 12px; background: var(--sheet); }
.map-edge { fill: none; stroke: var(--ink); stroke-width: 1.5; stroke-linecap: round; opacity: 0.5; }
.map-node { fill: var(--ink); stroke: var(--paper); stroke-width: 2; }
.map-root { fill: var(--stamp); }
.map-label {
  fill: var(--ink);
  stroke: var(--paper);
  stroke-width: 3px;
  stroke-linejoin: round;
  paint-order: stroke;
  font-family: var(--sans);
  font-size: 11px;
  font-weight: 500;
}

@media (min-width: 900px) {
  .two-col { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 3rem; }
  .wide h1 { font-size: 3rem; }
  .wide h2 { font-size: 1.875rem; }
  .wide .btn { display: inline-flex; width: auto; min-width: 12rem; }
  .wide .row .btn { min-width: 0; }
}
`;

/**
 * The script served at /app.js. It does two things.
 *
 * First, for every element with data-poll="<url>" and data-every="<seconds>" it fetches the url on that
 * interval (same-origin, with the cookie) and, on a 200, replaces the element's content with the returned
 * fragment. It stops while the tab is hidden.
 *
 * It leaves a region alone when the fragment is the one it got last time, when the fragment is what the
 * region already shows, and for as long as the region holds the focused element (a field being typed in,
 * a button being pressed). A failed request, a redirect or any status but 200 leaves the old content.
 *
 * Second, it holds back a second submit of the same POST form within 10 seconds (a double tap on
 * "Check in" would spend the door's ticket twice and sign the person out). A page shown again, also from
 * the back-forward cache, can be sent again. GET forms and other forms are never held back.
 */
export const APP_JS: string = `
(function () {
  "use strict";

  var wakers = [];

  function holdsFocus(el) {
    var active = document.activeElement;
    return !!active && active !== document.body && active !== document.documentElement && el.contains(active);
  }

  // True when the fragment, read by the browser, is what the region shows already.
  function showsAlready(el, text) {
    var probe = document.createElement("template");
    probe.innerHTML = text;
    return probe.innerHTML === el.innerHTML;
  }

  function start(el) {
    if (el.thomasPoll) return;
    el.thomasPoll = true;

    var url = el.getAttribute("data-poll");
    var seconds = parseFloat(el.getAttribute("data-every"));
    if (!url || !(seconds > 0)) return;
    var last = null;
    var busy = false;

    function stop() {
      clearInterval(timer);
      var at = wakers.indexOf(tick);
      if (at !== -1) wakers.splice(at, 1);
    }

    function tick() {
      if (el.isConnected === false) { stop(); return; }
      if (document.hidden || busy) return;
      busy = true;
      var abort = typeof AbortController === "function" ? new AbortController() : null;
      var giveUp = setTimeout(function () { if (abort) abort.abort(); }, 10000);
      fetch(url, {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: abort ? abort.signal : undefined
      })
        .then(function (res) { return res.status === 200 ? res.text() : null; })
        .then(function (text) {
          if (text === null || text === last) return;
          if (showsAlready(el, text)) { last = text; return; }
          if (holdsFocus(el)) return;
          el.innerHTML = text;
          last = text;
          scan(el);
          markCountdowns(el);
        })
        .catch(function () {})
        .then(function () { clearTimeout(giveUp); busy = false; });
    }

    var timer = setInterval(tick, Math.max(1, seconds) * 1000);
    wakers.push(tick);
  }

  function scan(root) {
    var found = root.querySelectorAll("[data-poll][data-every]");
    for (var i = 0; i < found.length; i++) start(found[i]);
  }

  // Back on the tab, or back with the browser's back button: refresh at once, since a code may be old.
  // Each turn checks for itself whether the tab is hidden.
  function wake() {
    var all = wakers.slice();
    for (var i = 0; i < all.length; i++) all[i]();
  }

  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", function (event) { if (event.persisted) wake(); });
  scan(document);

  // Under a code that changes: "New code in N s", counted down each second from the number the server wrote
  // in data-countdown. Each new fragment brings a new line, so the count starts again from the server's number.
  function markCountdowns(root) {
    var found = root.querySelectorAll("[data-countdown]");
    for (var i = 0; i < found.length; i++) {
      if (typeof found[i].thomasCountdownAt !== "number") found[i].thomasCountdownAt = Date.now();
    }
    return found;
  }

  function countdown() {
    var found = markCountdowns(document);
    var now = Date.now();
    for (var i = 0; i < found.length; i++) {
      var el = found[i];
      var from = parseInt(el.getAttribute("data-countdown"), 10);
      if (!(from >= 0)) continue;
      var elapsed = Math.floor((now - el.thomasCountdownAt) / 1000);
      // A clock set back counts as no time gone.
      if (!(elapsed >= 0)) elapsed = 0;
      var text = "New code in " + Math.max(0, from - elapsed) + " s";
      if (el.textContent !== text) el.textContent = text;
    }
    setTimeout(countdown, 1000);
  }

  markCountdowns(document);
  setTimeout(countdown, 1000);

  // A second tap on the same POST form before the page changes would send it twice: the door's ticket
  // is spent by the first, the second is refused, and the browser shows the refusal and drops the cookie
  // of the first. So the same form is held back for HOLD_MS after it went. Buttons stay enabled: a
  // disabled button is left out of the form data.
  var HOLD_MS = 10000;
  var sent = [];

  function methodOf(form) {
    var method = form.method;
    if (typeof method !== "string" && form.getAttribute) method = form.getAttribute("method");
    return String(method || "get").toLowerCase();
  }

  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!form || methodOf(form) !== "post") return;
    var now = Date.now();
    var since = typeof form.thomasSentAt === "number" ? now - form.thomasSentAt : -1;
    // A clock set back (since below 0) lets the form go, so it is never held for good.
    if (since >= 0 && since < HOLD_MS) {
      event.preventDefault();
      return;
    }
    form.thomasSentAt = now;
    if (sent.indexOf(form) === -1) sent.push(form);
  }, true);

  // A page shown again (also from the browser's back-forward cache) can be sent again.
  window.addEventListener("pageshow", function () {
    for (var i = 0; i < sent.length; i++) sent[i].thomasSentAt = undefined;
    sent = [];
  });
})();
`;

/** A short fingerprint of a text. Not for secrets: only to give a changed asset a new address. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** The addresses the layout links to. The query changes when the content does, so a deploy never shows an old style. */
export const APP_CSS_PATH = `/app.css?v=${fingerprint(APP_CSS)}`;
export const APP_JS_PATH = `/app.js?v=${fingerprint(APP_JS)}`;
