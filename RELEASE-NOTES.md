# 0.6.0-rc.2 — Documents, folders and simpler evidence / 文档、文件夹与简化证据操作

## English

- Add execution evidence through a URL field or document upload. Source cards replace raw configuration in the ordinary workflow; advanced settings and technical record details are optional. Existing tool configurations remain compatible.
- Import DOCX, PDF, PPTX, TXT, Markdown, CSV and JSON, or select a local folder including supported files in subfolders. Relative source paths are preserved.
- Preview extracted text, download original files and cite R1, R2… sources. PDF pages and slide numbers/notes remain identifiable; saved runs retain their reference snapshots.
- Extraction runs locally without a model request or cloud converter. Bundled PDF.js and xmldom keep installation independent of npm, Python and Office.
- Limit each project to 10 attachments, each file to 20 MiB and extracted text to 80,000 characters per file. Pasted text plus formatted references must fit 100,000 characters; oversized content is rejected rather than truncated.
- Bound ZIP expansion, XML parsing and isolated parser execution. On Windows, an operating-system job caps parser memory at 384 MiB, including native buffers; parsing has a 30-second deadline.

Folder imports are snapshots, not automatic synchronization. Image-only PDFs need OCR, protected documents need decryption and old DOC/PPT files need conversion. Complex layouts, charts and formulas may not be fully represented. The existing two-model demo retains its original rc.1 provenance.

## 简体中文

- 执行证据改为填写网址或上传文档即可添加，普通操作显示资料卡片，高级配置和技术记录详情按需展开。已有工具配置保持兼容。
- 支持 Word（DOCX）、PDF、PPTX、TXT、Markdown、CSV、JSON 上传，也可选择本地文件夹，递归导入支持的文件并保留相对路径。
- 提供正文预览、原件下载和 R1、R2… 来源编号。PDF 页码、幻灯片编号与备注可追溯，历史任务保留当时的参考快照。
- 文字提取在本机完成，不调用模型或云端转换服务；解析组件随包提供，无需另装 Python、Office 或 npm 依赖。
- 每个项目最多 10 个附件、每个文件 20 MiB、每个文件提取正文 80,000 字符。粘贴文字、附件正文与来源标注合计最多 100,000 字符，超限会明确提示。
- 增加压缩包展开、XML 与独立解析进程的限制。Windows 使用系统级 384 MiB 解析内存上限，单次解析最长 30 秒。

文件夹保存导入时的快照，原文件修改后需重新导入。扫描件需先 OCR，加密文件需先解密，旧版 DOC/PPT 需先转换。复杂排版、图表及公式可能无法完整保留。原双模型演示保留 rc.1 的真实录制来源。

**Upgrade / 升级：** Stop the service, back up and preserve the full private `.data/` folder, replace application files, then restart and refresh the browser. 停止旧版，备份并保留完整 `.data/`，替换程序文件后重新启动并刷新页面。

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
