# DM Exporter for X

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/dfchaidibnkafaglnojohocbekpidgbm?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/dfchaidibnkafaglnojohocbekpidgbm)

A small Chrome extension that loads the **whole history** of an X (Twitter) chat conversation and exports **every message** to JSON, TXT or CSV.

X has no "export this conversation" button. Scrolling to the top by hand takes forever, and the page only keeps the messages that are on screen, so copying from the page misses most of them. This extension scrolls up for you and reads the messages from the app's own data.

![The DM Exporter for X panel on an X chat conversation (mockup, made-up conversation)](docs/screenshot.png)

<sub>Mockup with a made-up conversation, not a capture of a real account.</sub>

## Install

### From the Chrome Web Store

[**DM Exporter for X** on the Chrome Web Store](https://chromewebstore.google.com/detail/dfchaidibnkafaglnojohocbekpidgbm)

Submitted in December 2026 and waiting for Google's review: the link works once the extension is approved. Until then, install it from the source below.

### From the source

Load it unpacked:

1. Download this repository (`git clone https://github.com/ilianAZZ/x-dm-exporter.git`, or **Code > Download ZIP** and unzip it).
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the repository folder.
4. Reload x.com.

It works in Chrome, Edge, Brave and other Chromium browsers (Chrome 111 or later).

## Use

1. Open a conversation on x.com (`https://x.com/i/chat/...`).
2. A small panel appears at the bottom left. Click **Scroll up + extract**.
3. Wait for **Done: N messages**. The conversation goes back to the latest message by itself.
4. Click **JSON**, **TXT** or **CSV** to download the conversation.

**Stop** interrupts the loading at any time. Whatever was loaded so far can still be exported.

The panel shows the date of the **oldest message** collected, with its first words: if it matches the start of the conversation, the whole history was loaded. The **–** button collapses the panel into a small icon; click the icon to open it again.

The panel is in French when the browser is in French, in English otherwise.

### Output

| Format | Content |
| ------ | ------- |
| TXT | One line per message: `[date] Sender: text`, with `[media]` when the message has an attachment |
| CSV | `id, seq, time, sender_id, sender, text, media`, UTF-8 with BOM so Excel opens accents correctly |
| JSON | Conversation id, your user id, the other person's name, and every message with id, sequence number, time, sender and text |

Messages are sorted by their sequence number, the order XChat itself uses.

### From the console

Everything is also available from the DevTools console on x.com:

```js
await xdm.run()   // load the history and collect the messages
xdm.messages()    // the collected messages, in order
xdm.exportJson()  // also exportTxt(), exportCsv()
xdm.stop()
```

## How it works

X's chat ("XChat") is end-to-end encrypted: the network only carries ciphertext, so reading the API responses gives nothing usable. The decrypted messages only exist inside the page, and that is where the extension reads them.

1. **Runs in the page.** The content script runs in the page's own JavaScript world (`"world": "MAIN"` in the manifest). An ordinary content script runs in an isolated world and cannot see the properties React attaches to elements.
2. **Finds the chat inside a shadow root.** XChat is rendered inside an open shadow root (host `[data-testid="xchatEmbedRoute"]`), which `document.querySelector` does not search. The extension walks into open shadow roots to find the message list, `[data-testid="dm-message-scroller"]`.
3. **Reads React's data, not the screen.** The list is virtualized: only the rows on screen exist in the DOM, around twenty at a time. React keeps every element's component on a hidden `__reactFiber$…` property. From the message list, the extension walks up these components and searches their array props for message objects (`{ id, sender, messageText, sequenceNumber, … }`). That array holds every loaded message, rendered or not.
4. **Loads older messages until there are none left.** It scrolls the list to the top gently, and calls the list's own "load older" functions (`onNearEnd` and similar). It stops when 4 rounds in a row bring no new message. It only calls functions whose name is about loading, never one that sends, deletes, calls or reacts.
5. **Goes back to the bottom** with XChat's own "Scroll to bottom" button.

Nothing leaves your browser: no server, no analytics, no network request of its own. The files are made in the page and downloaded directly.

## Limitations

- **X changes its page often.** The extension relies on `data-testid` names and on the shape of XChat's internal objects. A redesign can break it. See [Troubleshooting](#troubleshooting).
- **Dates are best effort.** XChat is written in Kotlin and compiled to JavaScript, so many field names are minified. The extension takes the first field that reads as a plausible date. The sequence number, which gives the order, is reliable.
- **Media are not downloaded.** Messages with an attachment are marked `[media]`, without the file.
- **Groups:** senders are named when XChat gives a name, otherwise by user id.
- **Old (non-XChat) DM pages** at `x.com/messages/...` are not supported.

## Troubleshooting

If the extension stops working after an X update, [`tools/diag.js`](tools/diag.js) finds where things moved:

1. Open the conversation, open the DevTools console (`Cmd+Option+J` / `Ctrl+Shift+J`).
2. Paste the content of `tools/diag.js`, press Enter, then run, with a few words of a message visible in the conversation:
   ```js
   await xdmDiag("a few words of a message")
   ```
3. It downloads `xdm-diag.json`: scrollable areas, shadow roots, the elements above that message and where its text sits in React's props and state, IndexedDB, storage, and OPFS files.

The report contains short excerpts of your messages (cut to 60-80 characters). Read it before sharing it in an issue.

The JSON export also ends with `_debugMessageShape` (the fields of one message object) and `_debugListComponents` (the components above the message list), which usually show what changed.

## Privacy

The extension collects nothing, sends nothing and stores nothing: see [PRIVACY.md](PRIVACY.md).

## Publishing

`store/` holds what the Chrome Web Store listing uses: the listing text ([`store/listing.md`](store/listing.md)), the 1280x800 screenshot and the 440x280 promo tile, made from [`docs/mockup.html`](docs/mockup.html) and [`store/promo.html`](store/promo.html). To build the package to upload:

```bash
zip -X dist/dm-exporter-for-x-$(jq -r .version manifest.json).zip manifest.json content.js icons/*.png
```

## Disclaimer

This is an unofficial tool, not affiliated with or endorsed by X Corp. Use it to export your own conversations. The people you talk to share them with you, not with the world: be careful with what you do with the exports.

## License

[MIT](LICENSE)
