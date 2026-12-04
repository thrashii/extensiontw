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

  // Reply previews can appear or disappear when Instagram rerenders a row.
  // Match the message body when stitching windows, even if its quote changed.
  const overlapKey = (m) => m.sep ? `S|${m.sep}` :
    sig({ ...m, text: m.text.replace(/^\[Replying to: "[\s\S]*?"\] /, "") });

  function mergeOlder(captured, batch) {
    if (!batch.length) return 0;
    if (!captured.length) { captured.push(...batch); return batch.length; }

    const knownNodes = new Map(captured.flatMap((row, i) => row.node ? [[row.node, i]] : []));
    const fresh = batch.map(overlapKey);
    const old = captured.map(overlapKey);
    const anchor = batch.findIndex((row, i) => old[knownNodes.get(row.node)] === fresh[i]);
    if (anchor >= 0) {
      // Prepend only rows above the first captured DOM node. A shared node
      // later in the sequence means this render is already inside our window.
      if (knownNodes.get(batch[anchor].node) !== 0) return 0;
      captured.unshift(...batch.slice(0, anchor));
      return anchor;
    }

    // Instagram can replace its DOM nodes. Find the longest exact run ending
    // at either window's boundary before accepting any older messages.
    let start = 0, overlap = 0;
    for (let offset = 0; offset < fresh.length; offset++) {
      const count = Math.min(old.length, fresh.length - offset);
      if (count <= overlap) continue;
      if (old.slice(0, count).every((key, j) => key === fresh[offset + j])) {
        start = offset;
        overlap = count;
      }
    }
    if (overlap) {
      captured.unshift(...batch.slice(0, start));
      return start;
    }
    if (old.some((_, i) => fresh.every((key, j) => key === old[i + j]))) return 0;

    // A disjoint render could be the same messages under different markup.
    // Abort the upload rather than append a whole window with guessed IDs.
    throw new Error("Instagram changed the chat while it was being read. Nothing from this capture was uploaded. Refresh Instagram and try again.");
  }

  // One pass: jump to the newest message, then scroll up half a screen at a time, recording each
  // screenful as it goes. Stops when it can't scroll further and nothing new is loading.
  // The saved tail identifies the last uploaded message. Use the newest
  // matching run in the captured history and send only the records after it.
  function savedTailEnd(captured, tail) {
    if (!tail?.length) return -1;
    const messages = captured.flatMap((row, i) => row.sep ? [] : [{ key: sig(row), i }]);
    for (let i = messages.length - tail.length; i >= 0; i--) {
      if (tail.every((key, j) => key === messages[i + j].key)) {
        return messages[i + tail.length - 1].i;
      }
    }
    return -1;
  }

  function reachedSaved(captured, tail) {
    // Wait until we can date any new messages from a separator when possible.
    const end = savedTailEnd(captured, tail);
    return end >= 0 && captured.slice(0, end + 1).some(row => row.sep);
  }

  async function captureAll(onProgress, shouldStop = () => false, tail = null) {
    const sc = findScroller();
    if (!sc) throw new Error("Couldn't find the message box. Click into the conversation on the right, then try again.");

    // start at the newest message (bottom)
    for (let i = 0; i < 50 && await nudge(sc, 100000, 120); i++) {}
    await sleep(300);

    const captured = [];
    let idle = 0, caughtUp = false;
    for (let i = 0; i < 20000 && !shouldStop(); i++) {
      await expandVoiceNotes(sc, () => onProgress("voice", i, captured.length));
      const added = mergeOlder(captured, readVisible(sc));
      onProgress("read", i, captured.length);
      if (reachedSaved(captured, tail)) { caughtUp = true; break; }
      const moved = await nudge(sc, -Math.max(200, sc.clientHeight * 0.5), 300);
      // at the top Instagram fetches older messages: give it a moment before deciding we're done
      if (!moved) {
        for (let w = 0; w < 15 && spinner(); w++) await sleep(300);
        await sleep(600);
        const again = await nudge(sc, -Math.max(200, sc.clientHeight * 0.5), 300);
        if (!again && !added) { if (++idle >= 3) { await expandVoiceNotes(sc); mergeOlder(captured, readVisible(sc)); break; } }
        else idle = 0;
      } else idle = 0;
    }
    // complete = reached the very start of the chat. covered = everything older than what we read
    // is already saved (complete, or caught up with the last capture).
    const complete = !shouldStop() && !caughtUp;
    for (let i = 0; i < 60 && await nudge(sc, 100000, 80); i++) {}   // back to the newest message
    return { sc, messages: captured, complete, covered: complete || caughtUp, caughtUp };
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

  // Things that aren't plain text get a short placeholder so the coach still sees them.
  const SHARE_PATH = /^\/(reels?|p|tv|stories)\//i;
  const SHARE_KIND = { reel: "a reel", reels: "a reel", p: "a post", tv: "a video", stories: "a story" };
  // "You replied to their story", "Sam reacted to your story", "mentioned you in their story"
  const STORY_LABEL = /\b(replied|reacted) to (your|their|his|her|[\w.]+'s) story\b|\bmentioned (you|them|[\w.]+) in (your|their|his|her) story\b/i;
  // "You replied to Sam", "Sam replied to you" (a reply to an earlier message, which is shown quoted)
  const REPLY_LABEL = /^(?!.*\bstory\b)(you|[\w. ]{1,40}) replied to (you|yourself|themselves|themself|them|[\w.]+)$/i;
  const clip = (s, n = 120) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const internalPath = (a) => {
    try { const u = new URL(a.getAttribute("href") || "", location.origin); return u.host === location.host ? u.pathname : null; }
    catch { return null; }
  };

  // Read what's CURRENTLY rendered in the scroller, top to bottom: message bubbles (side decided by
  // which edge of the pane they hug; right = you), media placeholders, and time separators (kept to
  // date the messages). Reply/story labels are folded into the message they belong to.
  function readVisible(sc) {
    const scR = sc.getBoundingClientRect();
    const mine = (r) => (scR.right - r.right) < (r.left - scR.left);
    const shown = (r) => r.width > 0 || r.height > 0;
    const rows = [];
    const owned = [];   // elements already reported as one item; their insides are skipped
    const inOwned = (n) => owned.some((o) => o.contains(n));

    // voice notes that expandVoiceNotes() tagged: their transcript is the message
    for (const v of sc.querySelectorAll("[data-dmcoach-voice]")) {
      const r = v.getBoundingClientRect();
      owned.push(v);
      if (!shown(r)) continue;
      rows.push({ from_me: mine(r), text: v.dataset.dmcoachVoice || "[Voice note]", y: r.top, node: v });
    }
    // shared reels / posts / stories, and link-preview cards (the link itself is in the text bubble)
    for (const a of sc.querySelectorAll("a[href]")) {
      if (inOwned(a)) continue;
      const path = internalPath(a);
      if (path == null) { if (!a.closest('[dir="auto"]')) owned.push(a); continue; }
      const m = path.match(SHARE_PATH);
      if (!m) continue;
      owned.push(a);
      const r = a.getBoundingClientRect();
      if (!shown(r)) continue;
      let who = "";
      for (const e of a.querySelectorAll("span, div")) {
        const t = e.childElementCount ? "" : (e.textContent || "").trim();
        if (/^[a-z0-9._]{2,30}$/i.test(t) && /[a-z]/i.test(t)) { who = t; break; }
      }
      rows.push({ from_me: mine(r), text: `[Shared ${SHARE_KIND[m[1].toLowerCase()]}${who ? " from @" + who : ""}]`, y: r.top, node: a });
    }
    // videos, then photos / GIFs / stickers (avatars are small, so the size check skips them)
    const vids = [];
    for (const v of sc.querySelectorAll("video")) {
      if (inOwned(v)) continue;
      const r = v.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      vids.push(r);
      rows.push({ from_me: mine(r), text: "[Video]", y: r.top, node: v });
    }
    for (const img of sc.querySelectorAll("img")) {
      if (inOwned(img)) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      const alt = img.getAttribute("alt") || "";
      if (/profile picture/i.test(alt)) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (vids.some((v) => cx >= v.left && cx <= v.right && cy >= v.top && cy <= v.bottom)) continue;   // video poster
      rows.push({ from_me: mine(r), text: /sticker/i.test(alt) ? "[Sticker]" : /\bgif\b|giphy/i.test(alt) ? "[GIF]" : "[Photo]", y: r.top, node: img });
    }

    for (const n of sc.querySelectorAll('div[dir="auto"], span[dir="auto"], div[role="separator"], span, div')) {
      if (inOwned(n)) continue;
      const isBubble = n.matches('[dir="auto"]');
      if (isBubble && n.querySelector('[dir="auto"]')) continue;  // skip wrappers of bubbles
      if (!isBubble && n.children.length) {
        // labels like "You replied to <b>Sam</b>" can be split over a few children
        if (n.childElementCount > 3) continue;
        const t = (n.textContent || "").trim();
        if (t.length < 80 && (STORY_LABEL.test(t) || REPLY_LABEL.test(t))) {
          const r = n.getBoundingClientRect();
          if (shown(r)) rows.push({ label: STORY_LABEL.test(t) ? "story" : "reply", text: t, y: r.top, node: n });
        }
        continue;
      }
      const text = ((isBubble ? n.innerText : n.textContent) || "").trim();
      if (!text || text.length > 4000) continue;
      const r = n.getBoundingClientRect();
      if (!shown(r)) continue;
      const ts = parseSep(text);
      if (ts) { rows.push({ sep: ts, text, y: r.top, node: n }); continue; }
      if (text.length < 80 && STORY_LABEL.test(text)) { rows.push({ label: "story", text, y: r.top }); continue; }
      if (REPLY_LABEL.test(text)) { rows.push({ label: "reply", text, y: r.top, node: n }); continue; }
      if (!isBubble || isJunk(text)) continue;
      rows.push({ from_me: mine(r), text, y: r.top, node: n });
    }
    rows.sort((a, b) => a.y - b.y);
    const list = [];
    for (const m of rows) {   // drop the same element reported twice by nested nodes
      const last = list[list.length - 1];
      if (last && last.text === m.text && !!last.sep === !!m.sep && last.label === m.label &&
          (m.label || (last.from_me === m.from_me && Math.abs(last.y - m.y) < 4))) continue;
      list.push(m);
    }
    for (const [i, label] of list.entries()) {
      if (label.label !== "reply") continue;
      const first = list[i + 1], second = list[i + 2];
      if (!first?.node || first.label) continue;
      // The label and quote share a wrapper. Search only below the label and
      // stop before a wrapper that includes the following message.
      for (let wrapper = label.node.parentElement; wrapper && wrapper !== sc; wrapper = wrapper.parentElement) {
        const includesSecond = second?.node && wrapper.contains(second.node);
        if (includesSecond && label.node.closest('[role="row"]') !== wrapper) break;
        const preview = [...wrapper.querySelectorAll('div, span')]
          .find((node) => !node.childElementCount && node.textContent.trim() &&
            (label.node.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            !label.node.contains(node) && shown(node.getBoundingClientRect()) &&
            node.getBoundingClientRect().top >= label.y &&
            (first.node.contains(node) || node.getBoundingClientRect().top < first.y));
        if (!preview) continue;
        if (wrapper.contains(first.node)) {
          if (!second?.node || second.label || first.from_me !== second.from_me ||
              second.from_me !== /^you replied to /i.test(label.text)) break;
          const quoteRect = first.node.getBoundingClientRect();
          const bodyRect = second.node.getBoundingClientRect();
          const inset = first.from_me ? bodyRect.right - quoteRect.right : quoteRect.left - bodyRect.left;
          if (inset >= 8) {
            label.quote = first.text;
            label.previewIsBubble = true;
          }
        } else {
          label.quote = preview.closest('[dir="auto"]')?.innerText?.trim() || preview.textContent.trim();
        }
        break;
      }
    }
    return foldLabels(list).map(({ y, label, ...rest }) => rest);
  }

  // "You replied to Sam" + quoted message + your reply  →  one message: [Replying to: "…"] reply
  // "You replied to their story" + story thumbnail + text  →  one message: [You replied to their story] text
  function foldLabels(list) {
    const msgAt = (j) => (list[j] && !list[j].label && !list[j].sep ? list[j] : null);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m.label) { out.push(m); continue; }
      if (m.label === "story") {
        let j = i + 1;
        if (msgAt(j) && /^\[(Photo|Video|GIF|Shared a story[^\]]*)\]$/.test(msgAt(j).text) && msgAt(j + 1)) j++;
        const msg = msgAt(j);
        if (msg) { out.push({ ...msg, text: `[${m.text}] ${msg.text}` }); i = j; }
        else out.push({ from_me: /^you\b/i.test(m.text), text: `[${m.text}]`, y: m.y });
      } else {
        const j = i + (m.previewIsBubble ? 2 : 1);
        const msg = msgAt(j);
        if (m.quote && msg && msg.from_me === /^you replied to /i.test(m.text)) {
          out.push({ ...msg, text: `[Replying to: "${clip(m.quote)}"] ${msg.text}` });
          i = j;
        }
      }
    }
    return out;
  }

  // ---- Voice notes --------------------------------------------------------------------------
  // A voice note bubble shows a play button, a waveform, its length ("0:28") and a
  // "View transcription" button. Before reading a screenful we click each such button, wait for
  // Instagram to fill in the text, and tag the bubble with the transcript. readVisible() then
  // reports that transcript as the message instead of the button labels.
  const VOICE_LABEL = /^(view|see|hide) transcription$/i;
  const VOICE_NOISE = /^((view|see|hide) transcription|transcribing\.*…?|\d{1,2}:\d{2}|play|pause|audio|voice (message|note))$/i;
  const VOICE_FAIL = /transcription (isn'?t|is not|not) available|couldn'?t (be )?transcribe/i;

  function voiceButtons(sc) {
    const out = [];
    for (const el of sc.querySelectorAll("span, div, button")) {
      if (el.childElementCount) continue;
      if (VOICE_LABEL.test((el.textContent || "").trim())) out.push(el);
    }
    return out;
  }

  // The bubble = the smallest ancestor holding both the button and the duration ("0:28").
  // Fallback: the widest ancestor that's still clearly a single bubble (< 75% of the pane).
  function voiceBubble(btn, sc) {
    const maxW = sc.getBoundingClientRect().width * 0.75;
    let narrow = null;
    for (let el = btn.parentElement; el && el !== sc; el = el.parentElement) {
      if (voiceButtons(el).length > 1) break;              // gone past this bubble
      if (el.getBoundingClientRect().width < maxW) narrow = el;
      for (const t of el.querySelectorAll("span, div")) {
        if (!t.childElementCount && /^\d{1,2}:\d{2}$/.test((t.textContent || "").trim())) return el;
      }
    }
    return narrow;
  }

  // The text in the bubble once the labels, duration and reactions are stripped out.
  function voiceText(bubble) {
    const lines = (bubble.innerText || "").split("\n")
      .map((l) => l.replace(/^[^\p{L}\p{N}]*\d{1,2}:\d{2}[^\p{L}\p{N}]*$/u, "").trim())   // "▶ 0:28"
      .filter((l) => l && !VOICE_NOISE.test(l) && /[\p{L}\p{N}]/u.test(l));
    return lines.join(" ").trim();
  }

  async function expandVoiceNotes(sc, onStatus) {
    for (const btn of voiceButtons(sc)) {
      const bubble = voiceBubble(btn, sc);
      if (!bubble || bubble.dataset.dmcoachVoice != null) continue;
      const label = (btn.textContent || "").trim();
      // already open (e.g. re-rendered after scrolling): just read it
      if (/^hide/i.test(label) && voiceText(bubble)) { bubble.dataset.dmcoachVoice = voiceText(bubble); continue; }
      onStatus && onStatus();
      (btn.closest('[role="button"], button, a') || btn).click();
      // wait for the transcript to appear and stop changing (up to ~8s)
      let last = "", stable = 0, text = "";
      for (let i = 0; i < 32; i++) {
        await sleep(250);
        if (VOICE_FAIL.test(bubble.innerText || "")) break;
        text = voiceText(bubble);
        if (text && text === last) { if (++stable >= 2) break; } else stable = 0;
        last = text;
      }
      bubble.dataset.dmcoachVoice = text && !VOICE_FAIL.test(text) ? text : "";
    }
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
    const occurrences = new Map();
    const lead = pre.map((x, i) => {
      const ts = base - (pre.length - i) * 1000;
      const messageKey = `${x.from_me ? 1 : 0}:${hash(x.text)}`;
      const occurrence = (occurrences.get(messageKey) || 0) + 1;
      occurrences.set(messageKey, occurrence);
      const id = firstSep || !complete ? `pre${base}:${i}:${messageKey}` : `undated:${messageKey}:${occurrence}`;
      return { from_me: x.from_me, text: x.text, ts, id };
    });
    return lead.concat(out);
  }

  // Exposed for debugging/tests (harmless in normal use).
  window.__dmcoach = { findScroller, otherParty, readVisible, captureAll, finalize, parseSep, expandVoiceNotes, voiceButtons, reachedSaved, savedTailEnd, foldLabels, mergeOlder };

  let running = false, stopRequested = false, wantReplies = false;
  const threadId = () => (location.pathname.match(/^\/direct\/t\/([^/]+)/) || [])[1] || "";
  const FONT = "font:14px/1.4 system-ui,-apple-system,sans-serif;color:#fff";
  const BTN = "border:0;border-radius:999px;padding:8px 14px;font:600 13px system-ui,-apple-system,sans-serif;cursor:pointer;color:#fff";

  function el(tag, css, text) {
    const e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  }

  // Everything the extension shows on the page lives in one stack at the bottom-right, above
  // Instagram's message box: reply ideas, then the status banner, then the Capture buttons.
  function root() {
    let r = document.getElementById("dmcoach-root");
    if (!r) {
      r = el("div", "position:fixed;right:24px;bottom:96px;z-index:2147483647;display:flex;flex-direction:column;" +
        "align-items:flex-end;gap:8px;max-width:380px;" + FONT);
      r.id = "dmcoach-root";
      document.body.appendChild(r);
    }
    return r;
  }
  function slot(id, order) {
    let s = document.getElementById(id);
    if (!s) { s = el("div", `order:${order}`); s.id = id; root().appendChild(s); }
    return s;
  }
  const closeBtn = (onclick) => {
    const x = el("button", "background:none;border:0;color:#fff;font-size:18px;line-height:1;cursor:pointer;padding:0", "×");
    x.onclick = onclick;
    return x;
  };

  // Live progress while reading, then the result (with a link to the chat in TextWise).
  function banner(text, kind = "info", link = null, action = null) {
    const b = slot("dmcoach-banner", 2);
    b.style.cssText = "order:2;width:100%;box-sizing:border-box;padding:12px 14px;border-radius:12px;" +
      "box-shadow:0 10px 30px rgba(0,0,0,.45);display:flex;gap:10px;align-items:flex-start;background:" +
      (kind === "ok" ? "#15803d" : kind === "err" ? "#b91c1c" : "#1c1c1e");
    b.innerHTML = "";
    const msg = el("div", "flex:1", text);
    if (link) {
      const a = el("a", "display:block;margin-top:6px;color:#fff;font-weight:700", "Open in TextWise →");
      a.href = link; a.target = "_blank"; a.rel = "noopener";
      msg.appendChild(a);
    }
    if (action) {
      const btn = el("button", BTN + ";margin-top:8px;background:rgba(255,255,255,.2)", action.label);
      btn.onclick = action.onClick;
      msg.appendChild(btn);
    }
    b.append(msg, closeBtn(() => b.remove()));
    clearTimeout(b._t);
    if (kind !== "info") b._t = setTimeout(() => b.remove(), 30000);
  }

  // The Capture / Reply ideas buttons, shown only while a chat is open.
  function updateBar() {
    const onChat = !!threadId();
    let bar = document.getElementById("dmcoach-bar");
    if (!onChat) { if (bar) bar.remove(); return; }
    if (!bar) { bar = slot("dmcoach-bar", 3); bar.style.cssText = "order:3;display:flex;gap:6px"; }
    const state = running ? "running" : "idle";
    if (bar.dataset.state === state) return;
    bar.dataset.state = state;
    bar.innerHTML = "";
    if (running) {
      const stop = el("button", BTN + ";background:#3a3a3c", "Stop & save");
      stop.onclick = () => { stopRequested = true; };
      bar.append(stop);
    } else {
      const cap = el("button", BTN + ";background:#1c1c1e;box-shadow:0 6px 20px rgba(0,0,0,.35)", "Capture");
      cap.title = "Save this chat to TextWise (Alt+Shift+C)";
      cap.onclick = () => runCapture();
      const ideas = el("button", BTN + ";background:#1a6ef5;box-shadow:0 6px 20px rgba(0,0,0,.35)", "💬 Reply ideas");
      ideas.title = "Save the newest messages, then get suggested replies";
      ideas.onclick = () => runCapture({ replies: true });
      bar.append(cap, ideas);
    }
  }
  setInterval(updateBar, 1000);
  updateBar();

  const setStatus = (status, extra = {}) => {
    chrome.storage.local.set({ capture: { status, running, at: Date.now(), ...extra } });
    banner("TextWise: " + status, /^⚠️/.test(status) ? "err" : "info");
  };

  async function runCapture({ full = false, replies = false } = {}) {
    if (running) return;
    running = true; stopRequested = false; wantReplies = replies;
    updateBar();
    try {
      const { key } = await chrome.storage.local.get("key");
      if (!key) throw new Error("Paste your extension key first: click the TextWise icon → Settings.");
      const thread = threadId();
      const saved = thread ? (await chrome.storage.local.get("saved:" + thread))["saved:" + thread] : null;
      const tail = full ? null : saved?.tail;
      setStatus(tail ? "Reading new messages…" : "Reading messages… 0 so far");
      const { sc, messages, complete, covered, caughtUp } = await captureAll(
        (p, _i, c) => setStatus(p === "voice"
          ? `Transcribing a voice note… ${c} messages so far (keep this tab open)`
          : `Reading messages… ${c} so far (keep this tab open)`),
        () => stopRequested, tail);
      const who = otherParty(sc);
      let name = who.name;
      if (!name) name = (prompt("TextWise couldn't read this person's name. Type it:", who.username || "") || "").trim();
      if (!name) throw new Error("Cancelled: no name given.");
      const end = savedTailEnd(messages, tail);
      const firstNew = end >= 0 ? messages.slice(end + 1).find((row) => !row.sep) : null;
      if (end >= 0 && !firstNew) {
        running = false; updateBar();
        setStatus(`"${name}" is up to date: no new messages.`);
        if (wantReplies && saved?.cid) fetchReplies(saved.cid);
        wantReplies = false;
        return;
      }
      const finalized = finalize(messages, complete);
      const newCount = end < 0 ? finalized.length : messages.slice(end + 1).filter(row => !row.sep).length;
      const msgs = newCount ? finalized.slice(-newCount) : [];
      // the newest messages, remembered after saving so the next capture can stop when it reaches them
      const newest = covered ? messages.filter((m) => !m.sep).slice(-6).map(sig) : null;
      running = false; updateBar();
      setStatus(caughtUp ? `Caught up with your last capture of "${name}". Saving…` : `Read ${msgs.length} messages from "${name}". Saving…`);
      chrome.runtime.sendMessage({ type: "captured", name, username: who.username || "", messages: msgs, thread, tail: newest });
    } catch (e) {
      running = false; wantReplies = false; updateBar();
      setStatus("⚠️ " + e.message);
    }
  }

  // ---- Reply ideas ----------------------------------------------------------------------------
  function repliesPanel() {
    const p = slot("dmcoach-replies", 1);
    p.style.cssText = "order:1;width:380px;max-height:60vh;overflow:auto;box-sizing:border-box;padding:14px;border-radius:14px;" +
      "background:#1c1c1e;box-shadow:0 10px 30px rgba(0,0,0,.45)";
    p.innerHTML = "";
    const head = el("div", "display:flex;align-items:center;gap:8px;margin-bottom:8px");
    head.append(el("div", "flex:1;font-weight:700", "Reply ideas"), closeBtn(() => p.remove()));
    p.append(head);
    return p;
  }

  async function fetchReplies(cid, fresh = false, prev = null) {
    let p = repliesPanel();
    p.append(el("div", "color:#8e8e93", "Writing reply ideas…"));
    let res;
    try { res = await chrome.runtime.sendMessage({ type: "replies", cid, fresh, prev }); }
    catch (e) { res = { ok: false, error: "The extension was reloaded. Refresh this page and try again." }; }
    p = repliesPanel();
    if (!res || !res.ok) {
      p.append(el("div", "color:#fca5a5", "⚠️ " + ((res && res.error) || "Couldn't get reply ideas.")));
      return;
    }
    const d = res.data || {};
    if (d.answering) p.append(el("div", "color:#8e8e93;font-size:12px;margin-bottom:6px", "Answering: " + clip(String(d.answering), 160)));
    if (d.read) p.append(el("div", "color:#d1d1d6;font-size:13px;margin-bottom:10px", d.read));
    for (const r of d.replies || []) {
      const texts = (r.messages || []).filter(Boolean);
      const card = el("div", "background:#2c2c2e;border-radius:12px;padding:10px;margin-bottom:8px");
      for (const t of texts) card.append(el("div", "background:#1a6ef5;border-radius:14px;padding:6px 10px;margin:0 0 4px auto;width:fit-content;max-width:90%", t));
      if (r.why) card.append(el("div", "color:#8e8e93;font-size:12px;margin-top:4px", r.why));
      const copy = el("button", BTN + ";background:#3a3a3c;margin-top:6px;padding:6px 12px", "Copy");
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(texts.join("\n")); copy.textContent = "Copied ✓"; }
        catch { copy.textContent = "Couldn't copy"; }
        setTimeout(() => (copy.textContent = "Copy"), 1500);
      };
      card.append(copy);
      p.append(card);
    }
    const more = el("button", BTN + ";background:#3a3a3c;width:100%", d.cached ? "New ideas" : "More ideas");
    more.onclick = () => fetchReplies(cid, true, d.gen || null);
    p.append(more);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "capture") {
      if (running) { sendResponse({ ok: false, error: "Already capturing this chat." }); return; }
      runCapture({ full: !!msg.full, replies: !!msg.replies });
      sendResponse({ ok: true });
    } else if (msg.type === "stop") {
      stopRequested = true;
      sendResponse({ ok: true });
    } else if (msg.type === "result") {
      const ideas = msg.ok && msg.cid && !wantReplies ? { label: "💬 Reply ideas", onClick: () => fetchReplies(msg.cid) } : null;
      banner((msg.ok ? "✅ " : "⚠️ ") + msg.text, msg.ok ? "ok" : "err", msg.ok ? msg.link : null, ideas);
      if (wantReplies) { wantReplies = false; if (msg.ok && msg.cid) fetchReplies(msg.cid); }
      sendResponse({ ok: true });
    } else if (msg.type === "ping") {
      sendResponse({ ok: true, running });
    }
  });
})();
