# TextWise Logger (Chrome extension)

Logs the Instagram DM conversation you're viewing into your TextWise account. It runs in your
own logged-in browser — no password or session handling. It scrolls the open chat to load its
history, reads the messages off the page, and sends them to your TextWise site.

Note: this is automation Instagram doesn't officially allow (lower risk than a server login, but
not zero), and because Instagram's page layout changes, the part that reads messages may need
occasional updates.

## Install (once)

1. Log in to TextWise at https://dmcoach.onrender.com.
2. In TextWise, open **Account → Browser extension key → Generate extension key**, and copy the key it shows.
3. In Chrome, go to **chrome://extensions**.
4. Turn on **Developer mode** (top-right toggle).
5. Click **Load unpacked** and choose this `dmcoach-extension` folder.
6. Pin the extension (puzzle-piece icon → pin TextWise Logger).

## Use

1. Open **instagram.com** and click into a conversation (the URL looks like instagram.com/direct/t/…).
2. Click the **TextWise Logger** icon. First time only: open **Settings**, paste your extension key, and Save.
3. Click **Capture this conversation**. It starts at the newest message and records while scrolling up,
   until it reaches the start of the chat. Long chats take a few minutes.
4. You can close the popup; it keeps going and saves on its own. Reopen it to see progress.
   Keep the Instagram tab open and visible while it runs.
5. **Stop & save what's read so far** stops early and keeps what it read. The next capture fills in the rest.

When it finishes you get a confirmation: a green banner on the Instagram page with an
**Open in TextWise →** link, a desktop notification, and a ✓ on the extension icon. If saving fails, the
banner is red and says why (for example, TextWise isn't running).

**On the page:** while a chat is open, **Capture** and **💬 Reply ideas** buttons sit at the bottom-right.
Reply ideas saves the newest messages first, then shows suggested replies with a Copy button (one AI action).
The shortcut **Alt+Shift+C** also captures (change it at chrome://extensions/shortcuts).

**Only new messages:** after the first full capture, later captures stop once they reach what was already
saved. Tick **Re-read the whole chat** in the popup to read everything again.

**What gets saved besides text:** voice notes (their transcript), photos, videos, GIFs, stickers and shared
reels/posts as placeholders like `[Photo]`, story replies as `[You replied to their story] …`, and replies
to earlier messages as `[Replying to: "…"] …`.

**Test connection** (in Settings) checks your site address and key without capturing anything.

Messages get real dates from Instagram's time markers ("Jun 12, 2026, 10:03 PM"), repeated messages
like "yo", "yo" are kept, and re-capturing a chat only adds messages that are new.

## If it doesn't read messages correctly

Instagram's page uses scrambled class names that change over time, so the message-reading part
(`content.js`) can break. If Capture says "No messages found" or gets the sides wrong, tell the
developer which part is off and `content.js` can be adjusted.

## Hosted site

The extension sends captures to https://dmcoach.onrender.com. To use a different address, change it in the
extension Settings **and** in `host_permissions` in `manifest.json`, then reload the extension.
