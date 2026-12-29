# 任意计划

一个仿 iOS 风格的每日计划与时间轴应用，单文件 HTML + PWA 离线缓存，打开即用。

![预览](preview.png)

## 功能

- 任意日期计划：打开默认停今天，按左右箭头或点日期打开日历切到任意一天。
- 时间轴排程：按住拖动改时间，拖底边改结束，时间范围为 00:00–24:00（结束选 00:00 自动识别为 24:00）。
- 磁性吸附：拖动或拉伸靠近相邻安排的起止、固定时段边界（约 3 分钟以内）时自动吸住，并给高亮和轻震动；首尾相接的两块会贴合无缝、连成一条。
- 半宽并排：一件事可缩成半宽，右侧再并排一件。
- 智能顺延：未完成日程一键「顺延30分」，自动避开固定时段与已有日程（含已完成块），避免重叠。
- 固定时段：默认 00:00–08:00 睡眠（淡紫）与 12:00–14:00 午休（淡橙），与时间刻度严格对齐；点时间轴上的名称即可改名称、起止时间、颜色；也能新增或删除任意固定时段。
- 常用时长：编辑安排时的常用时长按钮可自己增删改，改完立即生效并保存。
- 原生日历：全屏月视图、今天实心圆、月份切换。
- 节点标记：红点 / 白点 / 蓝点，可命名；顶部显示完整日期和下一个节点倒计时；清空标记通过 `marksAt` 时间戳多端同步。
- 云端同步：通过 Supabase `plan_docs` 表（复合主键 `(space, id)` 与数值 `updated_at`）配合自定义请求头 `x-space-code` 进行安全隔离与多端同步（不硬编码真实空间码）。支持删除墓碑（tombstone，自动保留 90 天）、跨列表移动防重复、增量拉取（`?updated_at=gt.<lastPullAt>`，手动拉取支持全量刷新）、广播防丢 `pendingPull` 以及页面隐藏/退出前 `keepalive` 补传。
- PWA 与离线缓存：提供 `manifest.webmanifest` 与 Service Worker（`sw.js`，`plan-v1`），导航请求采用网络优先并仅缓存 `2xx` 响应，图标与 manifest 采用缓存优先并后台更新，离线时回退到缓存的 `./index.html`；发现新版本时安全提示刷新，不会在编辑弹层打开时强制重载。
- 本地优先：数据保存在浏览器 localStorage，刷新不丢，支持手动链接与 JSON 备份导入导出。

## 使用

直接用浏览器打开 `index.html`，或访问在线版：<https://boyboyboyv.github.io/arbitrary-plan/>。

手机（Safari 可「添加到主屏幕」，支持 PWA 离线打开）和电脑分别打开页面后，点「同步与备份」填入同一个专属空间码并点击「保存并连接」，即可自动拉取和同步云端计划。

## 开发与检查

需要 Node.js 20+：

```sh
node --check sw.js
node tests/test_plan.mjs
```

## 文件

- `index.html`：应用本体，原生 HTML/CSS/JS，无构建步骤。
- `manifest.webmanifest`：PWA Web App Manifest 配置。
- `sw.js`：Service Worker 离线缓存与更新策略（`plan-v1`）。
- `tests/test_plan.mjs`：核心逻辑单元测试与内联脚本语法检查。
- `.github/workflows/ci.yml`：GitHub Actions CI 工作流。
- `preview.png`：界面预览图。
- `app-icon.png` / `app-icon.ico`：应用图标。
- `LICENSE`：MIT 开源协议。

## 说明

- 打开落在今天；页面一直开着跨过零点会自动跟到新的一天，自己翻到别的日期则保持不动。
- 仓库不包含任何个人空间码或计划数据；所有云端读写均受 Supabase RLS 与 `x-space-code` 请求头保护。
