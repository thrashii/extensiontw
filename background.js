// Sends captured chats to your TextWise site. Runs in the background, so the capture is saved
// even if you closed the popup. When it's done it tells you: a banner on the Instagram page,
// a desktop notification, and the popup's status line.

const DEFAULT_SITE = "https://dmcoach.onrender.com";
// Older versions saved the Mac address (127.0.0.1 / localhost); those now point to the hosted site.
function siteOrDefault(site) {
  site = (site || "").trim().replace(/\/$/, "");
  return !site || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(site) ? DEFAULT_SITE : site;
}

function setStatus(status) {
  chrome.storage.local.set({ capture: { status, running: false, at: Date.now() } });
}

function announce(tabId, ok, title, text, link, cid = null) {
  setStatus((ok ? "✅ " : "⚠️ ") + text);
  if (tabId != null) chrome.tabs.sendMessage(tabId, { type: "result", ok, title, text, link, cid }).catch(() => {});
  chrome.notifications.create({ type: "basic", iconUrl: "icons/icon-128.png", title, message: text, priority: 2 });
  chrome.action.setBadgeText({ text: ok ? "✓" : "!" });
  chrome.action.setBadgeBackgroundColor({ color: ok ? "#15803d" : "#b91c1c" });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 15000);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "replies") { getReplies(msg).then(sendResponse); return true; }
  if (msg.type !== "captured") return;
  const tabId = sender.tab ? sender.tab.id : null;
  (async () => {
    const { site, key = "" } = await chrome.storage.local.get(["site", "key"]);
    const base = siteOrDefault(site);
    if (!key) return announce(tabId, false, "TextWise: not saved", "No extension key saved. Open the extension → Settings, paste your key, then capture again.");
    if (!msg.messages.length) return announce(tabId, false, "TextWise: nothing to save", "No messages were read from this chat.");
    try {
      let added = 0, contactId = null;
      const chunk = 1500;   // send long chats in pieces
      for (let i = 0; i < msg.messages.length; i += chunk) {
        let r;
        try {
          r = await fetch(base + "/api/ext/ingest", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Ext-Token": key },
            body: JSON.stringify({ name: msg.name, username: msg.username, messages: msg.messages.slice(i, i + chunk) }),
          });
        } catch (e) {
          throw new Error(`Couldn't reach TextWise at ${base}. Is the site running? (Start it, then capture again.)`);
        }
        const data = await r.json().catch(() => ({}));
        if (r.status === 404) throw new Error(`TextWise at ${base} is an older version without extension support. Update the site and restart it.`);
        if (!r.ok) throw new Error(data.error || `TextWise returned an error (${r.status}).`);
        added += data.added || 0;
        contactId = data.contact_id || contactId;
      }
      // Remember this chat's newest messages (so the next capture stops when it reaches them) and
      // its TextWise id (for reply ideas). The tail is only sent when nothing older is missing.
      if (msg.thread) {
        const k = "saved:" + msg.thread;
        const prev = (await chrome.storage.local.get(k))[k] || {};
        await chrome.storage.local.set({ [k]: { tail: msg.tail || (prev.captureVersion === 2 ? prev.tail : null), captureVersion: 2, cid: contactId || prev.cid || null, at: Date.now() } });
      }
      announce(tabId, true, `TextWise: saved ${msg.name}`,
        added ? `Saved "${msg.name}": ${added} new message${added === 1 ? "" : "s"}.` : `"${msg.name}" is up to date: no new messages.`,
        contactId ? `${base}/app?c=${contactId}` : `${base}/app`, contactId);
    } catch (e) {
      announce(tabId, false, "TextWise: not saved", e.message || String(e));
    }
  })();
});

// Suggested replies for a saved chat, written by TextWise (costs one AI action, like in the app).
async function getReplies({ cid, fresh, prev }) {
  const { site, key = "" } = await chrome.storage.local.get(["site", "key"]);
  const base = siteOrDefault(site);
  if (!key) return { ok: false, error: "No extension key saved. Open the extension → Settings and paste your key." };
  let r;
  try {
    r = await fetch(base + "/api/ext/replies", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Ext-Token": key },
      body: JSON.stringify({ contact_id: cid, fresh: !!fresh, prev: prev || null }),
    });
  } catch {
    return { ok: false, error: `Couldn't reach TextWise at ${base}.` };
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 404 && !data.error) return { ok: false, error: "Your TextWise site doesn't support reply ideas from the extension yet. Update the site." };
  if (r.status === 409) return { ok: false, error: "Turn on AI in TextWise first (open the chat in TextWise and allow AI), then try again." };
  if (!r.ok) return { ok: false, error: data.error || `TextWise returned an error (${r.status}).` };
  return { ok: true, data };
}

// Keyboard shortcut (Alt+Shift+C by default; change it at chrome://extensions/shortcuts).
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "capture-chat") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/instagram\.com\/direct\/t\//.test(tab.url || "")) {
    chrome.notifications.create({ type: "basic", iconUrl: "icons/icon-128.png", title: "TextWise",
      message: "Open a chat on instagram.com first, then press the shortcut." });
    return;
  }
  try { await chrome.tabs.sendMessage(tab.id, { type: "capture" }); }
  catch {   // the page loaded before the extension: inject and retry
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    await chrome.tabs.sendMessage(tab.id, { type: "capture" });
  }
});
