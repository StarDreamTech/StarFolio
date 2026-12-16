---
name: starfolio
description: 维护星藏 StarFolio 的本地书架、X 归档迁移、桌面版更新和发布。
---

# 星藏开发与验证

- 阅读 README.md 和 docs/updates.md。前端入口为 ui/index.html、app.js、workspace.js 和 updates.js。真实数据、测试导出的文件、应用私有目录都不进版本库。CLI 用 STARFOLIO_LIBRARY 指定隔离书架，桌面应用使用固定的本机数据目录。 [2026-12-15 | Codex | GPT-6]
- X 单帖与博主时间线共用 tools/x-export.js。修改后同步 tools/x-bookmark.html 的编码内容，运行 npm test 检查逐字节一致。tools/x-profile.mjs 由 src-tauri/src/profile.rs 注入校验过的账号、数量和书签读取函数。旧博客目录走 x_backup.rs，已打包的资料集走 collection.rs。离线阅读页需要通过逐字节校验，应用内显示增强限定在 app_times 分支。 [2026-12-15 | Codex | GPT-6]
- 版本联动 package.json、package-lock.json、src-tauri/Cargo.toml、Cargo.lock 和 tauri.conf.json。tools/package-macos.sh 在 macOS Apple Silicon 打包，产物在 target/。Cask 更新由 brew.rs 实现，升级后校验应用标识、版本和签名完整性再重启。 [2026-12-15 | Codex | GPT-6]
- 阅读器在 ui/gallery.js 中把连续的本地正文插图组成预览，ui/reader.css 控制预览高度。书签按媒体路径合并多次渲染的图片并按原帖 photo 序号排序。验证归档哈希仅覆盖已记录的资源，检查漏图时应对照原页媒体序号和本地清单。 [2026-12-16 | Codex | GPT-6]
