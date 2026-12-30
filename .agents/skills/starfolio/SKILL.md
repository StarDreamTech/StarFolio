---
name: starfolio
description: 维护星藏 StarFolio 的本地书架、X 归档迁移、桌面版更新和发布。
---

# 星藏开发与验证

- 阅读 README.md 和 docs/updates.md。真实数据、测试导出的文件、应用私有目录都不进版本库。CLI 用 STARFOLIO_LIBRARY 指定隔离书架，桌面应用使用固定的本机数据目录。 [2026-12-15 | Codex | GPT-6]
- X 单帖与博主时间线共用 tools/x-export.js。修改后同步 tools/x-bookmark.html 的编码内容，运行 npm test 检查逐字节一致。tools/x-profile.mjs 由 src-tauri/src/profile.rs 注入校验过的账号、数量和书签读取函数。旧博客目录走 x_backup.rs，已打包的资料集走 collection.rs。离线阅读页需要通过逐字节校验，应用内显示增强限定在 app_times 分支。 [2026-12-15 | Codex | GPT-6]
- 版本联动 package.json、package-lock.json、src-tauri/Cargo.toml、Cargo.lock 和 tauri.conf.json。tools/package-macos.sh 在 macOS Apple Silicon 打包，产物在 target/。Cask 更新由 brew.rs 实现，升级后校验应用标识、版本和签名完整性再重启。 [2026-12-15 | Codex | GPT-6]
- 书签按媒体路径合并多次渲染的图片并按原帖 photo 序号排序。验证归档哈希仅覆盖已记录的资源，检查漏图时应对照原页媒体序号和本地清单。 [2026-12-16 | Codex | GPT-6]
- 前端入口 ui/app.jsx，React 19 + esbuild。npm run build 生成 dist/，Tauri dev 和 build 启动前会运行该命令。npm run test:ui 使用 jsdom 加载构建结果及模拟 IPC，npm test 还验证导出书签和 Rust。 [2026-12-16 | Codex | GPT-6]
- macOS WKWebView 实测：禁脚本的正文 iframe 内按钮可悬停但点击无效，React Portal 挂入该文档也会复现。保留 iframe 的 sandbox 和 CSP。ui/reader.jsx 在正文中测量插图占位，ui/gallery.jsx 在应用文档渲染控件，ui/app.css 控制组图样式。发布前在打包的 .app 内逐项实测缩略图、预览与放大、首尾禁用、方向键、Esc 和书架翻页。 [2026-12-16 | Codex | GPT-6]
- 文件夹为独立于分类、标签的单选归属，保存在书架根目录的 `folders.json`，由 `src-tauri/src/folders.rs` 加文件锁并原子写入。删除只清理归属，未分配的条目按“未分文件夹”筛选。备份书架时连同该文件一起保留。 [2026-12-17 | Codex | GPT-6]
- 列表缺失提示从现有清单中区分 X 视频封面和回复配图。修复旧快照时先在副本核对图片位置、来源和原文哈希，补齐后同步校验 manifest.json、summary.json 和 index.html。`folio verify` 验证已保存资源，仍需查看书架缺失计数。 [2026-12-17 | Codex | GPT-6]
- 平台图标按 ui/common.js 的 platformOf 和原始 X 类型筛选。桌面目录导入及 folio import-media 共用 src-tauri/src/media.rs，media.json 中的封面必须使用目录内相对路径和 SHA-256，附加字段保存在条目 source_fields。复导按 URL 跳过已有媒体快照，仅为新增项设置文件夹。实测通过独立 HOME 验证目录导入、抖音卡片及文件夹联动。 [2026-12-17 | Codex | GPT-6]
- 桌面版仅在用户主动粘贴入队时调用 enqueue_clipboard，Rust 从分享文案提取单个链接，继续走 queue::enqueue 去重。已填网址走 enqueue_url。独立 HOME 的 macOS 0.6.1 窗口验证过书架按钮直接入队、弹窗重复提交保持单条。 [2026-12-17 | Codex | GPT-6]
- 0.7.0 起剪贴板、手动录入及 CLI 共用 queue.rs 识别 X 主页与 @账号。带 profile 的 profile_queued 任务由桌面版依次执行 run_profile_job，外部 Agent 仍只领取 pending。博主完成后读取 report，无单帖 snapshot_id。隔离 HOME 搭配模拟浏览器结果验证过粘贴主页、账号去重、重启处理待办及失败状态。 [2026-12-18 | Codex | GPT-6]
- 抖音图文（`www.douyin.com/note/<id>` 与 `v.douyin.com/<slug>/` 分享短链）由 `src-tauri/src/douyin.rs` 与 `tools/douyin-note.mjs` 通过 EgoLite 抓取（仅收集 `aweme_images` 作品主图，不抓取 `pcweb_cover` 侧栏推荐缩略图与 `aweme_comment` 评论图；Node.js 侧携带 Referer 下载签名图避免跨域），队列状态为 `douyin_queued`，桌面版调用 `run_douyin_job`，CLI 支持 `folio save` 和 `folio queue-douyin`。通用网页在直连抓取或提取失败且本机存在 EgoLite 时，由 `src-tauri/src/web.rs` 与 `tools/web-article.mjs` 自动回退到浏览器渲染并内嵌正文图片（如 `platform.claude.com/cookbook/*` 等现代文档页）。 [2026-12-25 | Antigravity | Gemini 4 Neon | ca712d83]
- 锁屏密码由 `src-tauri/src/lock.rs`（加盐 12 万次 SHA-256 存入书架根目录 `lock.json`）、`ui/lock.jsx` 与 `ui/settings.jsx` 实现，支持启动即锁定（未解锁前不渲染书架）、侧栏「锁定」按钮、`⌘L` 快捷键以及无操作/切出窗口自动锁屏。阅读页正文 iframe 内的链接（`原文`、`#1`、作者主页与正文外链）在 `ui/reader.jsx` 通过父文档 `.frame-link` 透明覆盖层接管点击，绕过 macOS WKWebView 禁脚本 iframe 内点击失效的限制。 [2026-12-25 | Antigravity | Gemini 4 Neon | ca712d83]
- 从 0.10.0 起，书架视图按普通书架和媒体页分别保存。ui/shelf.jsx 在可视区域附近按需请求预览，最多同时解码两张。src-tauri/src/preview.rs 仅取主帖内的本地插图，经 copy::image_bytes 核验后在内存缩小，忽略回复和行内图标。既有媒体网格沿用原封面。队列搜索匹配任务字段，不能用队列查询词过滤阅读页的上下篇。 [2026-12-27 | Codex | GPT-6]
- 0.10.0 的 macOS 打包应用用独立 HOME 和 CFFIXED_USER_HOME、55 条合成归档实测了三种视图、侧栏、公众号筛选、队列状态、窄窗双语阅读、十图组图与三页翻页。测试包位于构建目录，设置页的 Homebrew 更新入口需在 Cask 正式安装后核对。 [2026-12-27 | Codex | GPT-6]
- 0.10.1 的链接识别在 ui/reader-links.js 处理阅读页 DOM，先按每条 X 帖子的首段文本匹配单独保存的链接，再识别正文和回复中的明文 HTTP(S) 地址。必须先处理链接再调用 layoutArticle，才能逐行测量换行链接。不要据此改写清单、译文或独立 HTML。实测通过隔离书架的 WKWebView 点击层传入受限测试地址，open_link 按原规则拒绝。 [2026-12-30 | Codex | GPT-6]
