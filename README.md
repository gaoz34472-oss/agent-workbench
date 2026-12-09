# Agent Workbench

### Give each model a role. Keep the evidence.

[简体中文](README.zh-CN.md) · [Download v0.6.0-rc.2](https://github.com/gaoz34472-oss/agent-workbench/releases/tag/v0.6.0-rc.2) · [Quick start](docs/quickstart.md) · [Real demo](docs/demos.md) · [MIT](LICENSE)

Bring **Codex, Gemini, Claude Code and DeepSeek** into one local workspace. Assign a proposer, an independent reviewer and a reviser. Define what counts as done, run checks, compare versions, and make the final acceptance decision yourself.

![Workflow overview: propose, review with evidence, revise, and make a human acceptance decision.](docs/assets/workflow.svg)

**Windows · Your provider accounts · No npm install · English & Chinese docs**

> **Release candidate: v0.6.0-rc.2.** Bring documents and local folders into your team’s shared reference materials. The app UI is currently in Chinese. Windows is the maintained platform. Model availability and generation access depend on your own accounts. This is an independent project, not an official client of any provider.

## Why use it?

Moving answers between chat windows makes it easy to lose the brief, the review criteria, or the reason a draft changed. Workbench keeps those pieces together.

| You want to… | Workbench gives you… |
| --- | --- |
| Work from your own materials | DOCX, PDF, PPTX and text uploads; folder imports, source labels and extracted-text previews |
| Add execution evidence without editing code | Paste a public HTTPS URL or upload a document; Workbench adds the corresponding read step |
| Give different models different jobs | Per-role provider, model, instructions and supported reasoning settings |
| Define what counts as done | Criterion-by-criterion reviews with evidence and unresolved issues |
| Check more than a model's opinion | File snapshots, arithmetic, JSON assertions, public text retrieval and supported native tool logs |
| Understand what changed | Saved artifacts, text comparisons and Markdown/JSON exports |
| Keep collaboration bounded | Call/time/reported-token limits, cancellation, resumable steps and limited concurrency |
| Decide whether collaboration is worth it | Fixed-task comparisons; human acceptance recorded separately from model scores |

Try it for a research brief with sources, a proposal checked against requirements, a calculation with explicit assertions, or a coding task reviewed through Codex. Choose the tools and permissions that fit the task.

## Add reference files or a folder

In **添加参考资料** (Reference materials), choose **上传参考文件** or **选择本地文件夹**. DOCX, PDF, PPTX, TXT, MD, CSV and JSON are supported. Folder selection includes supported files in subfolders and preserves their relative paths; hidden folders, node_modules and unsupported types are skipped.

- Up to **10 files**, **20 MiB per file**, **80,000 extracted characters per file**, and **100,000 characters total** across pasted text and formatted file references. Choose a smaller subfolder when it exceeds the file limit. Oversized text is rejected, never silently truncated.
- Preview the extracted text, review warnings, or download the original before running. PDF page numbers and slide numbers/notes are kept; Word keeps text/table content without inventing page numbers.
- Import creates a **local snapshot**. Changes in the source folder require another explicit import. Removing a reference from a draft does not delete original uploads or historical runs.
- Extraction makes no model calls and uses no cloud converter. On a run, the extracted text goes to the chosen models as **R1, R2…** references. Parsing is not fact verification.
- Image-only PDFs need OCR first; mixed PDFs warn about pages without text. Password-protected files must be decrypted, and old DOC/PPT files converted to DOCX/PPTX. Images, charts, formulas and complex layouts may not be fully represented.

Parsers and licenses are included; no Python, Office or npm install is needed. The original two-model demo remains the unchanged recording from v0.6.0-rc.1.

To record a source read as execution evidence, use **执行证据**: enter a public HTTPS address, upload a file, or choose a reference already attached to the project. The app creates the read step automatically and displays a source card. Save the project and start a run to read the sources; inspect the resulting X records in run history. Calculations, assertions and raw configuration remain optional advanced controls. A successful read establishes what was retrieved, not whether its claims are true.

## See a real two-model run

The procurement example uses **fictional prices** and real model calls:

| Step | What was recorded |
| --- | --- |
| Propose | Google via Antigravity, `gemini-4-hydrogen`, returned six-field JSON |
| Execute checks | Input read, two calculations and a JSON assertion operation |
| Review | Codex, `gpt-6.2-sol`, independently checked the result and ran a native arithmetic command |
| Inspect | Total **4,854**, remaining budget **146**; five execution records passed; native exit code **0** |
| Decide | All four model-review criteria passed; human acceptance is **not recorded** |

**Viewing the recording or loading its editable template makes no model calls.** A fresh run begins only when you explicitly click **开始协作** (Start collaboration).

[Inputs and reproduction steps](docs/demos.md) · [Sanitized JSON record](public/demo-result.json)

This is a reproducible workflow example, not a claim that multiple agents always produce better work. Model agreement, executed checks and human acceptance remain distinct.

## Start on Windows

1. Download **AgentWorkbench-v0.6.0-rc.2-source.zip** from [Releases](https://github.com/gaoz34472-oss/agent-workbench/releases/tag/v0.6.0-rc.2), then extract the whole package to a writable folder.
2. Double-click **Setup.cmd** to check the runtime and installation. If Node.js is missing, follow its instructions for the optional portable runtime download.
3. Double-click **Start.cmd**. The default address is [http://127.0.0.1:4317](http://127.0.0.1:4317).
4. Open the [recorded demo](http://127.0.0.1:4317/demo.html), or connect your own account in **账号连接** (Connections).

Requires Node.js **24.5.0 or later**. A compatible installed Node.js or Codex desktop runtime can be reused. The optional setup downloads a pinned official Node.js archive, verifies its checksum, and extracts only `node.exe` and `LICENSE` for this app. This managed runtime does **not** include npm, npx, or Corepack; it needs no administrator rights and does not change the global PATH. Document parsers are bundled; the app needs no `npm install` step.

Use **Diagnose.cmd** if setup or startup fails. Use **Stop.cmd** to stop the background service; closing the browser does not stop it. See the [full setup and troubleshooting guide](docs/quickstart.md).

## What it does

- **Review and revise:** define acceptance criteria, assign a proposer, reviewers, and a reviser, then inspect each version and review.
- **Compare or hand off:** compare independent proposals using shared criteria, or execute a sequence of roles.
- **Record actual evidence:** read uploaded text snapshots, calculate expressions, check JSON output, fetch public HTTPS text, or query Crossref metadata. Executed records are distinct from evidence you paste in.
- **Plan bounded work:** optionally generate subtasks with dependencies and limited concurrency. Authorized file writes run exclusively in the project workspace.
- **Keep decisions inspectable:** stop or resume unfinished steps, compare text versions, export Markdown/JSON, and record human acceptance separately from model scores.

Model agreement is not proof of correctness. A successful source fetch is not a fact check, and an automated assertion is not human acceptance.

## Connections and permissions

| Connection | Authentication and model selection | Capabilities in this app |
| --- | --- | --- |
| Codex | Official local App Server; models and reasoning options returned for the signed-in account | Read-only by default. Explicit project permission enables writes for proposing/revising in its dedicated workspace. Reviews and discussions stay read-only. |
| Google · Antigravity | Official managed CLI and Google authorization; filtered ordinary Gemini models and their returned thinking options | Text collaboration. Tool approval requests are denied; an observed tool call stops the turn. |
| Claude Code | Existing supported personal login; aliases or a supplied model ID | Text collaboration with tools disabled; availability is confirmed by an actual request. |
| Gemini CLI (legacy) | Retained compatibility connection and existing history | Text-only compatibility; upstream service restrictions may prevent generation. Use the Antigravity connection for new Google account setup. |
| Gemini API / DeepSeek API | Your API key; returned text-model catalog | Text generation, review, and revision; no provider-native file or shell access. |

Provider capabilities differ. A model appearing in a catalog does not guarantee generation access. The Gemini API catalog filters unsupported and specialized model types; the Antigravity connection does not expose Orchestrator or third-party models.

**Real runs and “测试此模型” (Test this model) use your account quota and may incur charges.** Account eligibility, model access, limits, and pricing belong to the provider. API billing is separate from consumer chat subscriptions and Google account login. The app does not supply an allowance or promise free calls. Call, time, and reported-token budgets are controls, not a guaranteed monetary cap.

## Data and upgrades

The service listens on `127.0.0.1`. Projects, run history, workspaces, account-related files, and downloaded tools live under **`.data/`**. Treat the entire folder as private. Windows API keys are protected with DPAPI for the current Windows user; this does not isolate them from other programs running as that user.

Tasks and relevant materials are sent to the providers you select. “Local workspace” describes storage and orchestration, not offline model inference. Review exports before sharing: they can contain prompts, source text, responses, and session metadata.

To upgrade, stop the old copy, back up its complete `.data/` folder, replace the application files, preserve `.data/`, and start again. Do not run two copies against the same data directory. See [security guidance](SECURITY.md).

## Development

With a separate full Node.js 24.5.0+ installation that includes npm, run from the repository root:

```powershell
npm test
npm run check:release
```

Equivalent checks without npm:

```powershell
node --test tests/*.test.mjs
node scripts/check-release.mjs
```

These commands assume a compatible `node` is on PATH; otherwise invoke `node.exe` by its full path. The app-managed runtime does not add itself to PATH.

The test suite uses local fixtures; it does not require provider credentials or intentionally call paid model services. See [contributing](CONTRIBUTING.md) and [release preparation](docs/releasing.md). macOS and Linux are not maintained release targets for this candidate.

## Help shape the next version

Useful contributions include reproducible benchmark cases, installation reports, provider compatibility fixes and interface translations. If Workbench helps you, a star helps others discover it; a carefully described issue helps improve it.

[Report an issue](https://github.com/gaoz34472-oss/agent-workbench/issues) · [CI runs](https://github.com/gaoz34472-oss/agent-workbench/actions/workflows/test.yml) · [Contribute](CONTRIBUTING.md)

Licensed under [MIT](LICENSE). Separately installed runtimes, provider clients, and services retain their own [licenses and terms](THIRD_PARTY_NOTICES.md).
