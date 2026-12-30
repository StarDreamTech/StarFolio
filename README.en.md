# StarFolio 星藏

> Keep articles and discussions worth revisiting on your own device. / 把值得重读的文章与讨论，留在自己的设备。

[中文](README.md)

StarFolio is an open-source, local-first reader for archiving web pages. Queue a link for a configured local Agent to verify and archive, or import a browser-saved file yourself. Desktop StarFolio can also use EgoLite to save the visible body and static images from a WeChat Official Account article. Captures stay in your private local data directory, not in the organization repository.

## Install on Apple Silicon macOS 12+

```sh
brew install --cask stardreamtech/tap/starfolio
open -a StarFolio
```

Includes the `folio` CLI. This release is ad-hoc signed and has not been notarized by Apple. macOS may block first launch. Back up existing data and move any manual install aside first. In Settings, check for an update and choose **更新并重启** to upgrade through Homebrew and relaunch. Opt-in startup and daily checks are off by default.

Copy an X profile URL or @handle and select **粘贴入队**. The desktop app runs queued profiles in order, skips known posts and remembers your 5, 10, 20 or 40 post limit (default 40). Use **备份新帖** to check an archived profile again. Use an installed Ego Lite CLI to back up recent visible public posts and replies, or export a timeline or conversation with the bookmark. Only save material you may access. Coverage depends on what is visible. Stop at access restrictions. To migrate offline, import a collection directory or use `folio import-x-blog <author-folder>` with the legacy v3 index and posts directory.

## Browsing the shelf

Choose a list with thumbnails, a compact list, or a card grid. Douyin and Bilibili default to the grid and share a separate view preference. Previews use the first available local picture from the main post. The original files stay intact.

Use ⌘K to search the current page. Click × on a filter to remove just that condition. The queue lets you search links, titles and authors and filter by pending, blocked or archived status.

The thin line above the article shows reading progress. Switching between the original and a saved translation affects only the current reading session. Open the reader’s **更多阅读操作** menu to change the category, review an archive or adjust site styles.

The reader recognizes plain HTTP and HTTPS URLs in posts and replies. When an X archive has a separate link matching the URL in the text, the reader moves that link back into the paragraph and keeps its saved destination. This also works on existing archives. Standalone HTML stays unchanged.

## Media bookmarks

Use **新建归档 → 收藏链接** to save a link and optional title locally. Click an X, WeChat, Douyin, Zhihu or Bilibili icon to filter the shelf. Click again to clear it. Combine platform filters with folders and search. Queue a WeChat article to capture its visible text and static images with EgoLite. Douyin and Bilibili cards display available local covers and like counts.

Use **导入 → 选择目录** or `folio import-media <folder>` for an offline [media.json bundle](README.md#媒体收藏). The importer checks cover hashes and keeps existing snapshots and folder assignments. It never fetches videos or modifies an online collection.

## Folders

Create a folder with the plus button in the sidebar. Use the folder button on an article row or in the reader to move an article, create a folder, or return it to Unfiled. Each article can belong to one folder. Categories and tags are independent.

Browse folders in the sidebar or combine the folder filter with author, category, site and tag. Manage folders from the sidebar or filters. Removing a folder keeps all its articles in Unfiled. Include `folders.json` when backing up your local library.

## Features

Use the thumbnail strip or arrow keys to navigate a gallery. Click a preview to expand it and click again for original size. Press Esc to return. The toolbar follows the filtered list of articles. Arrows are disabled at each boundary.

- React 19 + Tauri 2 + Rust. Desktop targets: macOS, Windows, and Linux. Platform projects can also be generated for iOS and Android.
- For forum threads, capture publicly exposed posts where available: post number and ID, user ID, profile URL, timestamp, reply number, and visible body.
- Generic HTML article and detectable-comment extraction; removes scripts, forms, hidden content, ads, and common promotional regions.
- Deduplicates images by content hash, checks file formats, and saves them to the private archive. The original page remains a reference.
- Editable per-site CSS, stored locally and shared across captures from that site.
- For pages you can read normally in your browser, export a `starfolio.discourse-dom.v1` JSON file for import. Respect site rules; this app does not bypass sign-in, CAPTCHA, or paywalls.
- CLI: `cargo run --manifest-path src-tauri/Cargo.toml --bin folio -- save <url>`, `list`, and `verify <id>`.

## Link queue

The desktop app processes X profiles, Douyin image posts and WeChat Official Account articles in its browser queue. Individual X posts and other articles wait for a separate local Agent to verify and archive them. Without an Agent, requests stay pending. Blocked requests show a reason and can be retried. Manual browser-file import remains available. See the [local Agent interface](docs/archive-queue.md).

## Development

Rust 1.90+ and Node 22+ are required. macOS builds also need Xcode; Linux needs Tauri/WebKitGTK system development packages. Packaging for iOS and Android requires the respective Apple-signing and Android SDK/NDK toolchains.

```sh
npm ci
npm test
npm run tauri -- dev
npm run tauri -- build
```

Tauri runs `npm run build` to bundle `ui/app.jsx` into `dist/` before startup or packaging. Run `npm run test:ui` to test the bundled UI. The first Rust build downloads crates. See [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for Linux packages.

## Privacy and limitations

- Public source contains the app, not captured content. Downloads go under the current user's app data directory at `tech.stardream.starfolio/library/`, with mode 0700 on Unix and inherited user-profile permissions on Windows. Never commit that directory, browser exports, or real posts.
- This is not an encrypted vault. Protect your OS account, disk, sync provider, and backups.
- Explicit CLI fetches (`folio save`) use standard HTTP(S) ports and public addresses only, reject private-network redirects and HTTPS downgrades, and ignore system proxies. Limits: 3,000 posts, 12 MiB per image, and 200 MiB total images per capture. If challenged, import publicly visible content from your browser; verification is not bypassed.
- Websites change; posts may be missing, hot-linked media may fail, and copying may be restricted. A generic extractor cannot understand every site's layout. Missing items are reported.
- Removing ads from a capture does not alter the original site or linked pages.

## License

MIT. Archived content remains subject to its authors and source sites. Respect copyright, privacy, site terms, and applicable law. This public repository neither collects nor redistributes private captures.

## How AI participates

StarFolio first checks **local Ollama** on the fixed loopback address `127.0.0.1:11434` for `qwen2.5:3b`. No hosted model or gateway is used. For unfamiliar HTML sites, the model classifies numbered source DOM blocks as article, comment, noise or unclear. It cannot rewrite text. Discourse uses authoritative post records first. A second pass reviews batches of excerpts; suspicious records are flagged rather than deleted. Code verifies per-body SHA-256, image integrity, provenance and missing IDs. This is a sampled quality check, not line-by-line fact checking.

To enable local AI, install the weights with `ollama pull qwen2.5:3b` and confirm with `ollama list` before saving a link. StarFolio neither downloads models automatically nor accepts cloud models.

Unavailable models, invalid answers and budget limits are recorded. The library and review panel distinguish pending review from completed review. Once a local Ollama model is ready, open the review panel or run `folio review <id>` to recheck a saved snapshot without refetching it. Rechecking cannot recover never-captured content.

If a discussion is normally readable in your browser but automated downloads are restricted, open the local `tools/bookmark.html` and drag its link to your bookmarks. Activate it on the first post and scroll normally; the counter exports only posts actually displayed. Import that JSON in the app. No cookie access or automated paging. Ordinary articles can be imported as UTF-8 HTML; embedded images are preferable because arbitrary local image paths are never opened.

On Android, run `npm run tauri -- android init`, then `npm run tauri -- android build`. For iOS, use the project at `src-tauri/gen/apple` via `npm run tauri -- ios build`. A successful build is not device testing; consult CI for each platform.

## About and updates

Settings shows the version and a GitHub link. Signed desktop builds can check manually or opt into checks at startup (off by default). A new version is offered first; only **更新并重启** (Install and restart) downloads the package, verifies its signature and signed version, and installs it. Updates do not send or modify archives. Preview builds without a configured key and mobile builds do not offer in-app updates. See [packaging and local verification](docs/updates.md).

## Organizing and migrating archives (0.2)

Use **打开原文** (Open original) in the reader toolbar to open the archived source in your default browser, even while reading replies. The button is hidden when there is no source URL. Offline reading never visits the source automatically.

Combine category, domain, author, AI tag and text filters; **Untagged** includes older snapshots. Authors are ranked by the number of main posts under the current filters, excluding replies. Changing the domain clears the author selection. Use the reader's category editor to set a personal category, or clear it to restore the source category. The local model suggests up to five topic tags from the title and a main-text excerpt during capture. A missing model or invalid output never invents tags or clears previously assigned tags. Review again to retry without visiting the site.

The shelf shows 20 entries per page, with page controls below the list. Changing a filter returns to page one; returning from the reader keeps the current page. Author counts cover all matching entries, not just the displayed page. See [pagination verification](docs/shelf-pagination.md).

Open **阅读语言** (Reading language) from the shelf or reader. Follow the system, prefer Simplified Chinese, or prefer the source. If a translation is unavailable, StarFolio shows the original. English archives can receive a separate offline Chinese translation without replacing the source. See [bilingual archive design](docs/reading-language.md).

Ordinary X posts use the first nonempty line as a short title, limited to 30 characters including the ellipsis. The shelf and in-app reader shorten older display titles without changing the body, saved translations, or existing standalone HTML. X Articles keep their original titles.

Open **显示时区** (Display timezone) from the shelf or reader. It defaults to the system timezone and can be set to Beijing time, UTC, or another supported timezone. Capture and publication times are labeled separately. Times without a source timezone stay as saved. This only changes the app display; raw timestamps and standalone HTML are unchanged.


Import legacy X v3 JSON from the shelf. A translated main post is rejected; translated replies explicitly marked in historical files are retained with a notice. `tools/x-bookmark.html` can export originals and replies you explicitly record while reading a public thread. No automatic paging, login handling, nested-reply expansion or video extraction; stop at a challenge. Status IDs, attribution and links, reply type, available timestamps, media and historical metrics are retained when the source contains them.

`folio import-collection <directory>` checks the catalog's record and local image hashes, never downloads missing images, and can resume without duplicating unchanged records. Set `STARFOLIO_LIBRARY` for an isolated CLI shelf. The GUI always uses its private data directory; there is no automatic GitHub publishing or sync.

### Copy text and pictures (0.2.1)

Open an archive and choose **复制图文** (Copy text and pictures), then paste into an editor. By default this copies the title, main text and its saved pictures in order. Check **含评论** to include replies, their authors and pictures. No scrolling or network access is needed. Missing images are marked. Plain-text fields receive text with image descriptions; some rich-text editors may also strip images.

Only an explicit copy writes to the system clipboard. On desktop, **粘贴入队** reads clipboard text once and queues a single public link. The app does not monitor the clipboard. OS clipboard history or cross-device sync may retain a copy. A single copy is limited to 64 MiB, with a lower system clipboard limit on Android. Oversized copies show an error rather than silently dropping images.

### Offline author avatars (0.2.2)

Posts and replies can show local author portraits from X, Discourse or explicitly marked HTML bylines. Ambiguous identities and missing portraits stay blank. Repeated authors reuse their records, identical image bytes share one file, and the observation date does not claim the photo was current when the post was written. Byline portraits are excluded from **Copy text & images**.

Use `folio import-avatars <avatar-directory>` to enrich an existing shelf offline without fetching articles or changing their body text or inline media. Rerunning skips existing data. For an authorized public X collection, `python3 tools/backfill-x-avatars.py <collection> <private-checkpoint-directory>` fetches missing public profile metadata and portraits only. It respects access blocks; keep checkpoints outside the public collection. Private-site portraits are never automatically published.


### X articles, quoted posts, and image collections

Open the original page in Ego Lite before capturing. The X bookmark distinguishes regular posts from articles: a verified cover goes first, while inline images stay in order. When image bytes are available from the browser, use `folio import-collection` for a fully offline import. Use `folio restore-x-cover <snapshot-id> <verified-cover-url> <local-image>` to fill a known missing cover without duplicating an existing capture.

A verified quote permalink is stored as `quoteUrl` and appears as a source link in the reader. If the card has no visible permalink, open it normally and verify the author and destination before adding that field. Do not guess the link or treat the quoted text as a reply. V2EX captures can use a `starfolio.v2ex.v1` browser record for the topic, visible replies, and local images through collection import.

For standalone images on macOS, run `swift tools/image-ocr.swift <image>` for on-device text recognition. Check the result and prepare JSON with `title`, `text`, `description`, and `tags`, optionally `source_url` for a known source, then run `folio import-image <image> <metadata-json>`. Use a separate visual description when the image has no legible text. The original image stays local and is deduplicated by content; the shelf searches the caption, recognized text, description, and tags. The importer does not call a remote OCR or tagging service.
