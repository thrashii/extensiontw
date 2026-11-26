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

function announce(tabId, ok, title, text, link) {
  setStatus((ok ? "✅ " : "⚠️ ") + text);
  if (tabId != null) chrome.tabs.sendMessage(tabId, { type: "result", ok, title, text, link }).catch(() => {});
  chrome.notifications.create({ type: "basic", iconUrl: "icons/icon-128.png", title, message: text, priority: 2 });
  chrome.action.setBadgeText({ text: ok ? "✓" : "!" });
  chrome.action.setBadgeBackgroundColor({ color: ok ? "#15803d" : "#b91c1c" });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 15000);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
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
      announce(tabId, true, `TextWise: saved ${msg.name}`,
        `Saved "${msg.name}": ${msg.messages.length} messages read, ${added} new.`,
        contactId ? `${base}/app?c=${contactId}` : `${base}/app`);
    } catch (e) {
      announce(tabId, false, "TextWise: not saved", e.message || String(e));
    }
  })();
});
