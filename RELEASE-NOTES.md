# 0.6.0-rc.2 (local candidate / 本地候选版)

- Import DOCX, PDF, PPTX and text references; select folders and subfolders as local snapshots.
- Preview extracted text with page/slide labels and notes; preserve original files and immutable run references.
- Bound file sizes, text budgets, ZIP expansion, XML parsing and worker execution; no model request during extraction.
- Bundled PDF.js / xmldom keep ZIP installation independent of npm, Python and Office.

新增 Word/PDF/PPTX 与文本资料上传、本地文件夹批量导入、正文预览、原件下载和来源引用。文件夹内容变更后需手动重新导入。本次只更新本机版本，GitHub rc.1 及其历史演示保持不变。

---

# 0.6.0-rc.1

First public release candidate. Start with the recorded demo, then connect your own accounts to run a bounded collaboration.

## English

- Added Windows setup, diagnostics, and visible `Start.cmd` / `Stop.cmd` entry points. Setup can reuse a compatible runtime or optionally download official portable Node.js v24.23.0 with pinned checksum verification, without administrator rights or global PATH changes.
- Added a local recorded procurement demo and an editable template. Viewing or loading them does not generate model requests. Fresh generation requires an explicit start action and uses the selected account's quota.
- Added English and Chinese READMEs, quick starts, and demo instructions. The application UI remains Chinese.
- Added source-release preparation, contribution and security guidance, and third-party notices. The project uses the MIT license; external runtimes and clients keep their own terms.

Existing workflows remain available: review/revise, proposal comparison, sequential handoffs, execution evidence, bounded planning, fixed-task experiments, and human feedback. Google account access uses the managed official Antigravity client with ordinary Gemini models and text-only restrictions. Codex remains read-only unless project workspace writes are explicitly enabled.

The public demo is a selected record of a synthetic task. Its calculation/assertion results, model review, and human acceptance are separate concepts; it is not a speed or quality comparison. Current recorded values and provenance are in the [demo data](public/demo-result.json). Reproduce local checks with `npm test` and `npm run check:release`; a workflow file alone does not establish that GitHub Actions has run.

**Upgrade:** stop the old service, back up and preserve its entire `.data/` directory, replace application files, then restart. Do not publish that directory or raw run exports. Windows with Node.js 24.5.0+ is the maintained configuration.

## 简体中文

- 新增 Windows 安装检查、诊断及 `Start.cmd` / `Stop.cmd` 入口。可复用兼容运行时，或选择下载官方便携 Node.js v24.23.0 并校验固定哈希；不需要管理员权限，不修改全局 PATH。
- 新增本地采购预算录制演示与可编辑模板。查看、载入不调用模型；明确启动新运行后才使用所选账号额度。
- 新增中英文首页、快速开始与演示说明。应用界面仍为中文。
- 新增源码发布准备、贡献指南、安全说明和第三方说明。项目采用 MIT 许可证，外部运行时和客户端保留各自条款。

保留评审优化、方案比较、流水线、执行证据、有限规划、固定任务实验和人工反馈。Google 账号通过官方 Antigravity 客户端使用普通 Gemini 模型，并限制为文字协作；Codex 默认只读，写入专属工作区需要明确授权。

公开演示来自虚构任务的选定记录。计算/断言、模型评审和人工验收分别呈现，不作为速度或质量比较。具体记录与来源见[演示数据](public/demo-result.json)。可运行 `npm test` 和 `npm run check:release` 复核本地检查；存在工作流文件不代表 GitHub Actions 已经运行。

**升级：** 停止旧版，备份并保留完整 `.data/`，替换程序文件后重新启动。不要发布该目录或原始运行导出。本版维护 Windows、Node.js 24.5.0+ 配置。
