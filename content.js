// Runs on instagram.com/direct/* . Scrolls the open conversation (the RIGHT message pane)
// to load its history, reads the messages, and returns them to the popup.
//
// The message pane is the right portion of the window. Your messages (blue) hug the RIGHT
// edge; the other person's (grey) hug the LEFT. The person's name/username is at the top of
// the right pane. Instagram's class names are scrambled, so this reads by position/structure.

(function () {
  if (window.__dmcoachLoaded) return;
  window.__dmcoachLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const msgCount = (el) => el.querySelectorAll('div[dir="auto"], span[dir="auto"]').length;

  const isScrollable = (el) => {
    const s = getComputedStyle(el);
    return (s.overflowY === "auto" || s.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 20;
  };

  // Find the box that actually scrolls the messages: take the message bubbles on the right side
  // of the window, walk up from each to its nearest scrollable ancestor, and pick the ancestor
  // most bubbles share. (Nested wrappers and the left conversation list don't win this vote.)
  function findScroller() {
    const votes = new Map();
    const minLeft = window.innerWidth * 0.25;
    for (const n of document.querySelectorAll('div[dir="auto"], span[dir="auto"]')) {
      const r = n.getBoundingClientRect();
      if (r.width === 0 || r.left < minLeft) continue;
      for (let el = n.parentElement; el && el !== document.body; el = el.parentElement) {
        if (isScrollable(el)) { votes.set(el, (votes.get(el) || 0) + 1); break; }
      }
    }
    let best = null, bestVotes = 0;
    for (const [el, v] of votes) if (v > bestVotes && el.getBoundingClientRect().height > 150) { best = el; bestVotes = v; }
    if (best) return best;
    // fallback: the tallest scrollable box on the right side
    let tall = null, tallH = 0;
    for (const el of document.querySelectorAll("div")) {
      const r = el.getBoundingClientRect();
      if (r.left < minLeft || r.height < 150 || !isScrollable(el)) continue;
      if (el.scrollHeight > tallH) { tall = el; tallH = el.scrollHeight; }
    }
    return tall;
  }

  // Move the box by `dy` pixels (negative = up toward older messages). scrollBy works whether the
  // box scrolls normally or in reverse (Instagram's chat uses a reversed box where 0 = bottom).
  // Returns true if the position actually changed.
  async function nudge(sc, dy, wait) {
    const before = sc.scrollTop;
    sc.scrollBy(0, dy);
    await sleep(wait);
    return Math.abs(sc.scrollTop - before) > 1;
  }
  const spinner = () => document.querySelector('svg[aria-label*="Loading" i]');

  const sig = (m) => (m.sep ? "S" : m.from_me ? "1" : "0") + "|" + m.text;

  // We record while scrolling UP, so each new screenful is OLDER than what we already have.
  // Each half-screen step overlaps the previous view; find that overlap (the end of the new batch
  // matching the start of what we've captured) and put only the genuinely older part in front.
  // This also copes with Instagram unloading messages you've scrolled past.
  function mergeOlder(captured, batch) {
    if (!batch.length) return 0;
    if (!captured.length) { captured.push(...batch); return batch.length; }
    const maxK = Math.min(captured.length, batch.length);
    let k = 0;
    for (let n = maxK; n >= 1; n--) {
      let ok = true;
      for (let j = 0; j < n; j++) if (sig(batch[batch.length - n + j]) !== sig(captured[j])) { ok = false; break; }
      if (ok) { k = n; break; }
    }
    const older = batch.slice(0, batch.length - k);
    captured.unshift(...older);
    return older.length;
  }

  // One pass: jump to the newest message, then scroll up half a screen at a time, recording each
  // screenful as it goes. Stops when it can't scroll further and nothing new is loading.
  async function captureAll(onProgress, shouldStop = () => false) {
    const sc = findScroller();
    if (!sc) throw new Error("Couldn't find the message box. Click into the conversation on the right, then try again.");

    // start at the newest message (bottom)
    for (let i = 0; i < 50 && await nudge(sc, 100000, 120); i++) {}
    await sleep(300);

    const captured = [];
    let idle = 0;
    for (let i = 0; i < 20000 && !shouldStop(); i++) {
      const added = mergeOlder(captured, readVisible(sc));
      onProgress("read", i, captured.length);
      const moved = await nudge(sc, -Math.max(200, sc.clientHeight * 0.5), 300);
      // at the top Instagram fetches older messages: give it a moment before deciding we're done
      if (!moved) {
        for (let w = 0; w < 15 && spinner(); w++) await sleep(300);
        await sleep(600);
        const again = await nudge(sc, -Math.max(200, sc.clientHeight * 0.5), 300);
        if (!again && !added) { if (++idle >= 3) { mergeOlder(captured, readVisible(sc)); break; } }
        else idle = 0;
      } else idle = 0;
    }
    const complete = !shouldStop();
    for (let i = 0; i < 60 && await nudge(sc, 100000, 80); i++) {}   // back to the newest message
    return { sc, messages: captured, complete };
  }

  // Name + username from the top of the RIGHT pane (not the left nav). `sc` is the message
  // scroller, so its left edge tells us where the right pane starts.
  function otherParty(sc) {
    let name = "", username = "";
    const left = sc ? sc.getBoundingClientRect().left - 20 : window.innerWidth * 0.30;
    const inPane = (el) => { const r = el.getBoundingClientRect(); return r.top < 150 && r.left >= left && r.width > 0; };
    // username: a profile link near the top of the right pane
    for (const a of document.querySelectorAll('a[href^="/"]')) {
      if (!inPane(a)) continue;
      const m = (a.getAttribute("href") || "").match(/^\/([A-Za-z0-9._]+)\/?$/);
      if (m && !["direct", "explore", "reels", "p", "stories"].includes(m[1])) { username = m[1]; break; }
    }
    // name + username from the header text (name is usually first line, username second)
    const texts = [];
    for (const el of document.querySelectorAll("header span, header div, h1, h2, [role='heading']")) {
      if (!inPane(el) || el.children.length) continue;
      const t = (el.innerText || "").trim();
      if (t && t.length <= 60 && !/active|ago|·|message|call|info/i.test(t)) texts.push(t);
    }
    if (texts.length) {
      name = texts[0];
      if (!username) { const h = texts.find((t) => /^[a-z0-9._]+$/.test(t) && t !== name); if (h) username = h; }
      if (texts[0] === username && texts[1]) name = texts[1];
    }
    if (!name) name = username;
    return { name, username };
  }

  const JUNK = [
    /·\s*Instagram$/i,                             // shared profile card
    /^(Seen|Sent|Delivered|Active now|Reply|Enter|Send|Message|You sent|Forwarded|Typing…?)$/i,
    /profile picture/i,
    /^You replied to/i,
    /^Active \d+\s*\w+ ago$/i,
  ];
  const isJunk = (t) => JUNK.some((re) => re.test(t));

  // Instagram's centered time separators ("10:33 AM", "Yesterday 3:02 PM", "Thu 9:15 PM",
  // "Nov 20, 4:00 PM", "Jun 12, 2026, 10:03 PM"). Returns a timestamp in ms, or null.
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  function parseSep(text, now = new Date()) {
    const t = text.replace(/ | /g, " ").trim();
    const hm = (h, m, ap) => { h = +h % 12 + (/p/i.test(ap || "") ? 12 : 0); return [h, +m]; };
    let m;
    if ((m = t.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4}),? (\d{1,2}):(\d{2}) ?([AP]M)$/i))) {
      const [h, mi] = hm(m[4], m[5], m[6]); const mo = MONTHS[m[1].toLowerCase()];
      return mo == null ? null : new Date(+m[3], mo, +m[2], h, mi).getTime();
    }
    if ((m = t.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{1,2}):(\d{2}) ?([AP]M)$/i))) {
      const [h, mi] = hm(m[3], m[4], m[5]); const mo = MONTHS[m[1].toLowerCase()];
      if (mo == null) return null;
      const d = new Date(now.getFullYear(), mo, +m[2], h, mi);
      if (d > now) d.setFullYear(d.getFullYear() - 1);
      return d.getTime();
    }
    if ((m = t.match(/^(\d{1,2}):(\d{2}) ?([AP]M)$/i))) {
      const [h, mi] = hm(m[1], m[2], m[3]); return new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, mi).getTime();
    }
    if ((m = t.match(/^Yesterday,? (\d{1,2}):(\d{2}) ?([AP]M)$/i))) {
      const [h, mi] = hm(m[1], m[2], m[3]); return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, h, mi).getTime();
    }
    if ((m = t.match(/^([A-Za-z]{3})[a-z]*,? (\d{1,2}):(\d{2}) ?([AP]M)$/i)) && DAYS[m[1].toLowerCase()] != null) {
      const [h, mi] = hm(m[2], m[3], m[4]);
      let back = (now.getDay() - DAYS[m[1].toLowerCase()] + 7) % 7 || 7;
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, h, mi).getTime();
    }
    return null;
  }

  // Read what's CURRENTLY rendered in the scroller, top to bottom: message bubbles (side decided by
  // which edge of the pane they hug; right = you) and time separators (kept to date the messages).
  function readVisible(sc) {
    const scR = sc.getBoundingClientRect();
    const rows = [];
    for (const n of sc.querySelectorAll('div[dir="auto"], span[dir="auto"], div[role="separator"], span, div')) {
      const isBubble = n.matches('[dir="auto"]');
      if (!isBubble && n.children.length) continue;              // separators are plain leaf text
      if (isBubble && n.querySelector('[dir="auto"]')) continue;  // skip wrappers of bubbles
      const text = ((isBubble ? n.innerText : n.textContent) || "").trim();
      if (!text || text.length > 4000) continue;
      const r = n.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const ts = parseSep(text);
      if (ts) { rows.push({ sep: ts, text, y: r.top }); continue; }
      if (!isBubble || isJunk(text)) continue;
      const fromMe = (scR.right - r.right) < (r.left - scR.left);
      rows.push({ from_me: fromMe, text, y: r.top });
    }
    rows.sort((a, b) => a.y - b.y);
    const out = [];
    for (const m of rows) {   // drop the same element reported twice by nested nodes
      const last = out[out.length - 1];
      if (last && last.text === m.text && !!last.sep === !!m.sep && last.from_me === m.from_me && Math.abs(last.y - m.y) < 4) continue;
      out.push(m);
    }
    return out.map(({ y, ...rest }) => rest);
  }

  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  // Turn the captured sequence (bubbles + separators, oldest first) into messages with times and
  // stable ids, so re-capturing later adds only new messages and repeated texts ("yo", "yo") stay.
  // complete=false (stopped early): messages above the first date marker reached can't be placed
  // in time yet, so leave them for the next capture instead of guessing (guessing made duplicates).
  function finalize(seq, complete = true) {
    const out = [];
    let cur = null, k = 0;
    const firstSep = seq.find((x) => x.sep);
    const pre = [];
    for (const x of seq) {
      if (x.sep) { cur = x.sep; k = 0; continue; }
      if (cur == null) { pre.push(x); continue; }
      out.push({ from_me: x.from_me, text: x.text, ts: cur + k * 1000, id: `${cur}:${k}:${x.from_me ? 1 : 0}:${hash(x.text)}` });
      k++;
    }
    if (!complete && firstSep) return out;
    const base = firstSep ? firstSep.sep : Date.now();
    const lead = pre.map((x, i) => {
      const ts = base - (pre.length - i) * 1000;
      return { from_me: x.from_me, text: x.text, ts, id: `pre${base}:${i}:${x.from_me ? 1 : 0}:${hash(x.text)}` };
    });
    return lead.concat(out);
  }

  // Exposed for debugging/tests (harmless in normal use).
  window.__dmcoach = { findScroller, otherParty, readVisible, captureAll, finalize, parseSep };

  let running = false, stopRequested = false;
  // A small banner pinned to the bottom-right of the Instagram page: live progress while reading,
  // then the result (with a link to the chat in TextWise) when saving finishes.
  function banner(text, kind = "info", link = null) {
    let b = document.getElementById("dmcoach-banner");
    if (!b) {
      b = document.createElement("div");
      b.id = "dmcoach-banner";
      b.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;max-width:360px;padding:12px 14px;" +
        "border-radius:12px;font:14px/1.4 system-ui,-apple-system,sans-serif;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.45);" +
        "display:flex;gap:10px;align-items:flex-start";
      document.body.appendChild(b);
    }
    b.style.background = kind === "ok" ? "#15803d" : kind === "err" ? "#b91c1c" : "#1c1c1e";
    b.innerHTML = "";
    const msg = document.createElement("div");
    msg.style.flex = "1";
    msg.textContent = text;
    if (link) {
      const a = document.createElement("a");
      a.href = link; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Open in TextWise →";
      a.style.cssText = "display:block;margin-top:6px;color:#fff;font-weight:700";
      msg.appendChild(a);
    }
    const x = document.createElement("button");
    x.textContent = "×";
    x.style.cssText = "background:none;border:0;color:#fff;font-size:18px;line-height:1;cursor:pointer;padding:0";
    x.onclick = () => b.remove();
    b.append(msg, x);
    clearTimeout(b._t);
    if (kind !== "info") b._t = setTimeout(() => b.remove(), 30000);
  }

  const setStatus = (status, extra = {}) => {
    chrome.storage.local.set({ capture: { status, running, at: Date.now(), ...extra } });
    banner("TextWise: " + status, /^⚠️/.test(status) ? "err" : "info");
  };

  async function runCapture() {
    running = true; stopRequested = false;
    setStatus("Reading messages… 0 so far");
    try {
      const { sc, messages, complete } = await captureAll(
        (_p, _i, c) => setStatus(`Reading messages… ${c} so far (keep this tab open)`),
        () => stopRequested);
      const who = otherParty(sc);
      let name = who.name;
      if (!name) name = (prompt("TextWise couldn't read this person's name. Type it:", who.username || "") || "").trim();
      if (!name) { running = false; return setStatus("Cancelled: no name given."); }
      const msgs = finalize(messages, complete);
      running = false;
      setStatus(`Read ${msgs.length} messages from "${name}". Saving…`);
      chrome.runtime.sendMessage({ type: "captured", name, username: who.username || "", messages: msgs });
    } catch (e) {
      running = false;
      setStatus("⚠️ " + e.message);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "capture") {
      if (running) { sendResponse({ ok: false, error: "Already capturing this chat." }); return; }
      runCapture();
      sendResponse({ ok: true });
    } else if (msg.type === "stop") {
      stopRequested = true;
      sendResponse({ ok: true });
    } else if (msg.type === "result") {
      banner((msg.ok ? "✅ " : "⚠️ ") + msg.text, msg.ok ? "ok" : "err", msg.ok ? msg.link : null);
      sendResponse({ ok: true });
    } else if (msg.type === "ping") {
      sendResponse({ ok: true, running });
    }
  });
})();
