# Quick start on Windows

[中文](quickstart.zh-CN.md) · [Home](../README.md) · [Demo guide](demos.md)

## 1. Prepare and start

Extract the whole package to a writable folder. Keep `server.mjs`, `lib/`, `public/`, and the launch scripts together. Windows is the maintained platform; use Node.js **24.5.0 or later**. The minimum includes the `--use-env-proxy` flag used by the launcher.

Double-click **Setup.cmd**, then **Start.cmd**. Setup looks for a compatible runtime, including an installed Node.js or a Codex desktop runtime. If none is available, you can explicitly request the portable runtime download from PowerShell opened in the extracted folder:

```powershell
.\Setup.ps1 -InstallRuntime
```

The optional download uses the official Node.js v24.23.0 archive with a pinned checksum and supports Windows x64/ARM64. After verification, setup extracts only `node.exe` and `LICENSE` for the app. This managed runtime does **not** include npm, npx, or Corepack. It does not need administrator rights or change global PATH. Installing the runtime does not connect a model account. Document parsers are bundled; no `npm install`, Python, Docker, or database setup is required. If PowerShell blocks direct script execution, use `.\Setup.cmd -InstallRuntime` from the same folder.

Start opens [http://127.0.0.1:4317](http://127.0.0.1:4317) by default. To start from PowerShell:

```powershell
.\Start.ps1
```

The app UI is Chinese. Labels below include translations so you can find the corresponding controls. Begin with the [local recorded demo](http://127.0.0.1:4317/demo.html); viewing it needs no provider account and sends no model request.

## 2. Connect a provider

Open **账号连接** (Connections). You need one usable connection for real generation, not every provider.

| Connection | Steps |
| --- | --- |
| Codex | Install and sign in to the official client, then choose **检测本机 Codex**. The app reads the local account and model catalog through the official App Server. |
| Google · Antigravity | Choose **安装并使用 Google 登录** for first setup, or **使用 Google 账号登录**. Complete the official browser authorization, then select **完成登录并检测**. |
| Claude Code | Install the official CLI, sign in using its supported personal-account flow, then detect it in the app. Model aliases are choices to try, not an account-specific entitlement list. |
| Gemini API / DeepSeek API | Create your own API key with the provider, paste it into the local connection card, and choose **保存并连接**. |
| Gemini CLI (legacy) | Kept for compatibility and history. Existing login does not override upstream client restrictions; use Antigravity for new Google account setup. |

For Google, Workbench installs its pinned official Antigravity client separately and verifies the download; this managed installer supports Windows x64. Authentication remains with the official client. Workbench does not ask for your Google password, verification code, browser cookies, or copied tokens. Old Gemini CLI history is preserved; existing project roles must be changed explicitly if you want to use Antigravity.

The catalog shows ordinary Gemini models supported by this integration; Orchestrator and third-party models are excluded. Thinking options are model-specific. Managed organization settings or unsupported restrictions may prevent use. The app does not silently weaken its text-only controls.

A detected catalog does not prove generation access. **测试此模型** (Test this model) sends one real request and uses quota. It is optional and separate from loading the demo. Account eligibility and availability can change; always use the result returned by your own connection.

API keys and API billing are separate from consumer subscriptions. Do not paste keys into issues or chats. On Windows, saved keys use DPAPI for the current user. Removing a saved key does not remove an environment variable supplied before startup.

## 3. Create a first run

The shortest route is **载入采购核算案例** (Load procurement example) on the project page. This fills an editable draft, including synthetic input, tools, and a two-role pipeline; it does not call models. See the [expected calculations](demos.md).

1. Select an available provider and model for **方案提出** (Proposer) and **独立评审** (Reviewer).
2. Check the goal, acceptance criteria, input file, and calculation/JSON checks.
3. Keep the demo's short call/time limits, with planning, discussion, and file writes disabled.
4. Click **开始协作** (Start collaboration) when you want to send the real task.
5. In **运行记录** (Runs), inspect the artifact, individual review criteria, execution evidence, and reported usage.

For your own project, **新建项目** (New project) offers three modes:

| Mode | Required team / behavior |
| --- | --- |
| **评审优化** — Review and revise | One proposer, at least one reviewer, and one reviser; optional verification. Failed reviews can lead to another version within your limits. |
| **方案比较** — Compare proposals | At least two proposers and one reviewer. Proposals are independent and share criteria. No reviser role. |
| **分工流水线** — Sequential pipeline | The first role proposes; later roles receive earlier output in order. No automatic revision loop. |

Put each acceptance criterion on its own line. Choose specific role instructions and conservative budgets. The app supports up to eight agents and one active project run. Optional planning and discussions add requests; one discussion exchange adds two requests per participating failed reviewer.

Reference imports accept DOCX, PDF, PPTX, TXT, Markdown, CSV and JSON, including supported files in a selected folder. Up to 10 attachments, 20 MiB per file and 100,000 characters total across pasted text and formatted references. See the reference-import instructions below.

In **执行证据** (Execution evidence), paste a public HTTPS address and add it, or upload a document. You can also reuse an existing reference attachment. Workbench creates the read step automatically; no JSON editing is needed. Review the source cards, save, then start the collaboration. Fetching websites and reading saved document snapshots happen during the run and produce X records; document extraction during upload is local. Sources can be removed using their cards. Uploaded evidence files share the project's attachment limits. Up to 12 execution steps are allowed.

Expand the optional advanced settings only for calculations, Crossref queries, assertions or existing raw configurations. Legacy execution-tool text uploads remain compatible with their existing five-file, 100 KB per file / 250 KB total limit. Public website fetching supports static text pages; it does not sign in or execute browser scripts. For PDF or Office documents available online, download them and use the file upload.

**E** records are evidence you provide. **X** records come from configured tools or recorded native Codex activity. The limited calculator is not arbitrary JavaScript or shell execution. Crossref lookup retrieves metadata, not article full text. Public-page fetching does not execute browser scripts or sign in to websites.

## 4. Review, stop, and resume

A structured model review must cover each acceptance criterion. A high score does not override missing criteria or a failed configured check. Inspect the evidence yourself before choosing **接受成果** (Accept) or **要求修改** (Request changes). These human decisions do not themselves call models.

**修改并重新评审** explicitly starts a new run from your feedback. **继续未完成步骤** resumes with the original run's saved configuration and skips completed steps; failed steps may make new, billable requests. To change the model or task, create a new run.

**停止运行** stops the current run. **Stop.cmd** stops the whole background service. A provider may already have consumed quota when cancellation occurs. Missing usage is shown as unknown, not zero; reported-token limits are soft and can be exceeded by one request.

## Troubleshooting

Start with **Diagnose.cmd**. Review its runtime, port, and installation messages before changing files.

| Symptom | Action |
| --- | --- |
| No compatible Node.js | Run `Setup.ps1 -InstallRuntime`, or install a compatible official runtime and retry setup. |
| `npm` not found after optional runtime setup | This is expected: the managed runtime is for the app only. Start the app with `Start.cmd`. For development, use a separate full Node.js/npm installation or the direct Node checks in [Contributing](../CONTRIBUTING.md). |
| PowerShell script blocked | Use the packaged CMD entry point. If device policy still blocks it, follow your organization's policy; the app does not need a permanent global execution-policy change. |
| Port occupied / another Workbench copy | Stop the other copy using its own `Stop.cmd`, or choose another port. Do not terminate an unrelated process blindly. |
| Wrong version still visible | Stop the old service, run the new folder's `Start.cmd`, and reload the page. |
| Codex not found or not signed in | Install/update and sign in to Codex, then detect again. An explicit `CODEX_BIN` may point to the actual executable. |
| Google authorization cancelled or expired | Start the official authorization again, complete it, then detect. Unsupported-client errors are not fixed by repeated login. |
| API 401 / 402 / 403 / 429 | Check credentials / billing / permissions / rate or quota limits with the provider. Refreshing the catalog does not fix generation errors. |
| Output is incomplete or review JSON is invalid | Inspect the recorded failure and original output. Simplify the task or choose appropriate output settings/model, then create a new run. |
| Server does not start | Check `.data/server-error.log`. Preserve private data and sanitize any excerpt before reporting it. |

To use another port for this PowerShell session:

```powershell
$env:PORT = '4318'
.\Start.ps1
```

The launcher inherits `HTTPS_PROXY` / `HTTP_PROXY`, or uses a supported enabled Windows fixed proxy when those are absent. It does not change system proxy settings or automatically resolve PAC scripts. Keep loopback traffic local.

## Back up and upgrade

Stop the service, back up the full `.data/` directory, update application files, then restart with `.data/` preserved. That folder includes private project history, workspaces, and account-related files; do not include it in a public source package. DPAPI keys normally remain tied to the original Windows user, so copying the folder to another account is not a credential migration procedure.

See [security guidance](../SECURITY.md) and [third-party notices](../THIRD_PARTY_NOTICES.md).


## Add reference files or a folder

In **添加参考资料** (Reference materials), choose **上传参考文件** or **选择本地文件夹**. DOCX, PDF, PPTX, TXT, MD, CSV and JSON are supported. Folder selection includes supported files in subfolders and preserves their relative paths; hidden folders, node_modules and unsupported types are skipped.

- Up to **10 files**, **20 MiB per file**, **80,000 extracted characters per file**, and **100,000 characters total** across pasted text and formatted file references. Choose a smaller subfolder when it exceeds the file limit. Oversized text is rejected, never silently truncated.
- Preview the extracted text, review warnings, or download the original before running. PDF page numbers and slide numbers/notes are kept; Word keeps text/table content without inventing page numbers.
- Import creates a **local snapshot**. Changes in the source folder require another explicit import. Removing a reference from a draft does not delete original uploads or historical runs.
- Extraction makes no model calls and uses no cloud converter. On a run, the extracted text goes to the chosen models as **R1, R2…** references. Parsing is not fact verification.
- Image-only PDFs need OCR first; mixed PDFs warn about pages without text. Password-protected files must be decrypted, and old DOC/PPT files converted to DOCX/PPTX. Images, charts, formulas and complex layouts may not be fully represented.

Parsers and licenses are included; no Python, Office or npm install is needed. The original two-model demo remains the unchanged recording from v0.6.0-rc.1.
