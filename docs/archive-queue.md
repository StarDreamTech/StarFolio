# 归档队列 / Archive queue

书架「粘贴入队」、新建归档中的「粘贴链接并加入归档队列」和 `folio enqueue` 共用本机队列。桌面版主动粘贴时读取一次剪贴板，从分享文字提取单条链接，也支持单独复制 X 的 @账号。

队列可按链接、标题和博主搜索。待处理包括等待 Agent、等待桌面版备份和正在备份的任务。待确认对应 `blocked`，已归档对应 `done`。侧栏数字合计所有未归档任务。搜索和切换标签不会重排或重新执行任务。

- 博主主页或 @账号按不区分大小写的账号去重。任务带有 `profile.handle` 和 `profile.limit`，待运行状态为 `profile_queued`。由星藏桌面版使用 EgoLite 逐个处理，运行期间持有文件锁，退出后可恢复。成功时 `done` 携带 `report`，没有单篇快照编号。未完成时 `blocked` 记录原因。手动「备份新帖」或「重新排队」后只补新帖。
- 微信公众号文章识别 `mp.weixin.qq.com/s/` 链接，去除分享追踪参数后按单篇去重，由桌面版使用 EgoLite 提取可见正文、署名、日期和静态图片，下载图片时不发送浏览器凭据。可重试的 `wechat_queued` 状态与博主备份共用单任务锁。验证、付费预览、删除、无法加载或缺少图片时标记为 `blocked`；确认正常后可「重新排队」。不会备份视频文件。
- 单帖和普通链接以 `pending` 等待外部 Agent。X 单帖按帖子编号去重，其他链接按去掉锚点后的完整地址去重，保留查询参数。旧任务保留原有类型及状态。桌面版会顺序运行公众号和 X 博主任务，更新会等当前浏览器任务结束。

## 本机 Agent 接口

队列位于与书架相同的数据目录：`tech.stardream.starfolio/library/archive-queue/`。桌面 CLI 可用 `STARFOLIO_LIBRARY` 指向隔离测试目录。不要把实际链接、浏览器导出、账号信息或归档提交到源码仓库；队列也不跨设备同步。单个 Agent 按添加顺序处理，不并发领取。

1. `folio queue` 读取本机 JSON 列表。只处理 `state == "pending"`，没任务时不要开浏览器；未配置调度时，队列不会自己运行。
2. 用正常浏览器在原页核对链接、正文、时间与配图，排除广告和推荐。核对是否已有同一来源，X 比对帖子 ID；同一条只补缺项。用原始浏览器导出与本地素材导入，**不要用 `folio save` 作为队列的降级方案**。英文主帖按[双语阅读规则](reading-language.md)补译并保留原文。
3. `folio verify <snapshot-id>` 并打开本地阅读页核对正文与图片。`folio queue-done <job-id> <snapshot-id>` 再核对来源身份、完整性后，原子写入完成状态。同来源 X 别名可匹配；其他域名或路径重定向不能自动视为同一篇，需核对再用原链接归档。
4. 需要登录、安全验证或暂时不能确认原文时，用 `folio queue-block <job-id> <简短原因>` 保留待办，不绕过。条件满足后，用户可点击「重新排队」或用 `folio queue-retry <job-id>` 重试。

**English:** Configure a separate Agent on the same machine. Read `folio queue`, process only `pending` jobs with evidence from a normal browser, and verify the offline copy. `folio queue-done <job-id> <snapshot-id>` requires a verified snapshot of the same source. Use `folio queue-block <job-id> <reason>` for blocked requests; retry by UI or `folio queue-retry <job-id>`. The desktop app handles profile_queued jobs locally. External Agents only consume pending links.
