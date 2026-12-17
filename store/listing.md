# Chrome Web Store listing

Text used for the store listing, kept here so it stays in step with the code.

Item ID: `dfchaidibnkafaglnojohocbekpidgbm`, listing: https://chromewebstore.google.com/detail/dfchaidibnkafaglnojohocbekpidgbm

## Summary (132 characters max)

Loads the whole history of an X (Twitter) chat conversation and exports every message as JSON, TXT or CSV.

## Description

X has no button to export a conversation. Scrolling to the top by hand takes forever, and the page only keeps the messages that are on screen, so copying from it misses most of them.

DM Exporter for X does it in one click:

1. Open a conversation on x.com.
2. Click "Scroll up + extract" in the small panel at the bottom left.
3. When it says "Done", download the conversation as TXT, CSV or JSON.

It loads the history up to the very first message, collects every message with its sender, text and order, then brings you back to the latest message.

Privacy: everything happens in your browser. The extension makes no network request, sends nothing anywhere and stores nothing. The source code is public on GitHub.

Unofficial tool, not affiliated with or endorsed by X Corp. Use it to export your own conversations.

Source code: https://github.com/ilianAZZ/x-dm-exporter

## Category

Productivity (Tools)

## Single purpose

Export the messages of the X (Twitter) chat conversation the user has open, to a file the user downloads.

## Permission justification

- Host access (content script on x.com and twitter.com): the extension has to run on the X chat page to read the messages of the open conversation and add its panel. It requests no other permission.
- Remote code: none. All code ships in the package.

## Data usage

No user data is collected or transmitted. Messages are read in the page only to build the file the user downloads.

## Privacy policy URL

https://github.com/ilianAZZ/x-dm-exporter/blob/main/PRIVACY.md
