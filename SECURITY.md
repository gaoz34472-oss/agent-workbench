# Security

## Reporting a vulnerability

If this repository has GitHub private vulnerability reporting enabled, use **Security → Report a vulnerability**. Otherwise, ask the maintainer for a private reporting channel before sending details. No dedicated security email or response-time guarantee is published here.

Do not post credentials, tokens, raw `.data/` files, personal prompts, or exploit details containing private data in a public issue. A useful private report includes the affected version, a minimal synthetic reproduction, expected and observed behavior, and the scope of exposure. Ordinary bugs can be reported publicly after removing sensitive content.

## Security boundaries

- The service binds to `127.0.0.1` and validates local Host, origin, and mutation tokens. It is designed for one local user, not public hosting or a shared multi-user server. Do not expose it with a public tunnel or reverse proxy.
- `.data/` can contain project inputs, model responses, logs, workspaces, CLI settings/sessions, and downloaded clients. Treat the whole directory as private. Exported runs also require review before sharing.
- Saved Windows API keys use current-user DPAPI and are not returned to the browser. DPAPI does not protect against other software running as the same Windows user. Provider clients manage their own authentication; their storage may include operating-system credential facilities.
- Relevant task data is sent to the chosen providers. Local storage does not make a provider request offline.
- Reference uploads are parsed locally in an isolated process with a 30-second deadline. On Windows, an operating-system job limits parser memory to 384 MiB, including native buffers, and terminates the child when its helper exits. File size, ZIP expansion, XML entities and source paths are checked. Originals and extracted snapshots remain private under `.data/references`; removing a draft attachment does not erase historical copies. Folder import uses files explicitly selected in the browser, not a server-side arbitrary-path reader or continuous folder watcher. Text sent to models remains untrusted source content.
- Codex is read-only by default. Explicit project permission permits proposing/revising steps to write in the configured dedicated workspace; review/discussion remains read-only. Workspace files do not get automatic Git snapshots.
- Google text collaboration denies tool approval requests and stops on tool calls. Claude Code and legacy Gemini CLI use text-only restrictions. These client controls are not an independent operating-system sandbox, and the app stops when it cannot establish supported restrictions.
- Workbench execution tools have their own limited scope. Reading a source or passing an assertion establishes that specific operation, not the truth of every claim in the result.

Only run releases and scripts you trust. Review the [third-party notices](THIRD_PARTY_NOTICES.md) for separately downloaded software. Back up `.data/` while the service is stopped. If credentials may have been exposed, revoke or rotate them with the provider; deleting a local copy does not revoke remote access.

## 中文说明

仓库启用 GitHub 私密漏洞报告时，请使用 **Security → Report a vulnerability**；否则先向维护者询问私密报告渠道。这里没有公布专用安全邮箱或承诺响应时限。

不要在公开 Issue 上传密钥、令牌、原始 `.data/`、私人任务或包含私人数据的复现材料。工作台面向本机单用户，不应通过隧道或反向代理公开。整个 `.data/` 和运行导出都可能包含敏感内容。DPAPI 不隔离同一 Windows 用户下的其他程序；任务资料仍会发送给所选模型服务。Codex 写入需要明确授权，其他文字连接的权限限制不等于独立操作系统沙箱。怀疑凭据泄露时，应到服务商处撤销或轮换凭据。
