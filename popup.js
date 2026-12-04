const $ = (id) => document.getElementById(id);
const DEFAULT_SITE = "https://dmcoach.onrender.com";
// Older versions saved the Mac address (127.0.0.1 / localhost); those now point to the hosted site.
function siteOrDefault(site) {
  site = (site || "").trim().replace(/\/$/, "");
  return !site || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(site) ? DEFAULT_SITE : site;
}

// Status comes from storage, written by the page (while reading) and the background (when saving),
// so reopening the popup mid-capture shows where it's at.
function show(cap) {
  if (!cap) return;
  $("status").textContent = cap.status || "";
  $("capture").disabled = !!cap.running;
  $("stop").hidden = !cap.running;
}
chrome.storage.local.get(["site", "key", "capture"], (v) => {
  $("site").value = siteOrDefault(v.site);
  if (v.key) $("key").value = v.key;
  if (!v.key) $("setup").open = true;
  // a "running" flag older than 2 minutes without updates means the tab was closed or reloaded
  if (v.capture && v.capture.running && Date.now() - v.capture.at > 120000) v.capture.running = false;
  show(v.capture);
});
chrome.storage.onChanged.addListener((ch) => { if (ch.capture) show(ch.capture.newValue); });

$("save").onclick = () => {
  const site = siteOrDefault($("site").value);
  const key = $("key").value.trim();
  chrome.storage.local.set({ site, key }, () => ($("status").textContent = "Saved."));
};

// Checks the site address and key without capturing anything.
$("test").onclick = async () => {
  const site = siteOrDefault($("site").value);
  const key = $("key").value.trim();
  chrome.storage.local.set({ site, key });
  $("status").textContent = "Testing…";
  try {
    const r = await fetch(site + "/api/ext/ping", { headers: { "X-Ext-Token": key } });
    const data = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error(`The site at ${site} is an older version without extension support. Update it and restart.`);
    if (!r.ok) throw new Error(data.error || `Site returned ${r.status}.`);
    $("status").textContent = `✅ Connected to TextWise as ${data.email}. Captures will save to this account.`;
  } catch (e) {
    $("status").textContent = "⚠️ " + (e instanceof TypeError ? `Can't reach TextWise at ${site}. Is the site running? Open ${site} in a tab to check.` : e.message);
  }
};

async function instaTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/instagram\.com\/direct\//.test(tab.url || "")) return null;
  return tab;
}

$("capture").onclick = async () => {
  const key = $("key").value.trim();
  if (!key) { $("setup").open = true; $("status").textContent = "Paste your extension key first (Settings above)."; return; }
  chrome.storage.local.set({ site: siteOrDefault($("site").value), key });
  const tab = await instaTab();
  if (!tab) { $("status").textContent = "Open a chat on instagram.com first (instagram.com/direct/…)."; return; }
  try {
    let res;
    const req = { type: "capture", full: $("full").checked };
    try { res = await chrome.tabs.sendMessage(tab.id, req); }
    catch {  // the page loaded before the extension: inject and retry
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      res = await chrome.tabs.sendMessage(tab.id, req);
    }
    if (!res || !res.ok) throw new Error((res && res.error) || "Couldn't start.");
  } catch (e) {
    $("status").textContent = "⚠️ " + e.message;
  }
};

$("stop").onclick = async () => {
  const tab = await instaTab();
  if (tab) chrome.tabs.sendMessage(tab.id, { type: "stop" }).catch(() => {});
  $("status").textContent = "Stopping… saving what's been read.";
};
