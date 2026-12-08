# Contributing

Agent Workbench is a dependency-free Node.js application with a maintained Windows workflow. The current app UI is Chinese; public documentation is available in English and Chinese.

## Local work

Use Node.js 24.5.0+. No `npm install` is required. The optional app-managed runtime contains only `node.exe` and `LICENSE`, without npm, npx, or Corepack. The following npm shortcuts require a separate full Node.js/npm installation:

```powershell
npm test
npm run check:release
```

The equivalent direct Node checks need no npm:

```powershell
node --test tests/*.test.mjs
node scripts/check-release.mjs
```

Use a compatible `node` on PATH or invoke the runtime by its full path. For example, with the managed Windows x64 runtime, run from the source root:

```powershell
& '.\.data\tools\node\node-v24.23.0-win-x64\node.exe' --test tests/*.test.mjs
& '.\.data\tools\node\node-v24.23.0-win-x64\node.exe' scripts/check-release.mjs
```

For a managed ARM64 runtime, replace `win-x64` with `win-arm64` in that path.

Tests use local fixtures. They must not require credentials, call real model services, install provider clients, or spend account quota. If you perform a separate live check, obtain permission for the account being used and state the provider, scope, and limitations without publishing private records.

Launch the app with `Start.cmd`, or run `node --use-env-proxy server.mjs` in the foreground. Stop it before replacing files or changing data. Use an isolated checkout and data directory for development; never treat a user's `.data/` as test fixtures.

## Changes and pull requests

- Describe the problem, resulting behavior, and relevant checks. Keep fixes focused.
- Add meaningful regression coverage for changed behavior, especially budgets, resumption, provider permissions, credentials, and release packaging.
- Preserve the difference between selected and reported models, missing and zero usage, model review and human acceptance, and pasted evidence and executed results.
- Preserve default-deny provider restrictions. Do not add bypass flags or silently weaken permissions when a provider changes.
- Update both language versions when changing setup or demo instructions. Do not describe the UI as English until it is translated.
- Keep `.data/`, real prompts, session IDs, machine paths, credentials, logs, and downloaded executables out of commits and screenshots.

Use synthetic inputs when reporting bugs. Include the application/runtime version, steps, expected result, actual result, and a sanitized diagnostic excerpt. For suspected vulnerabilities, follow [SECURITY.md](SECURITY.md) rather than opening a public report with sensitive details.

## Preparing a source package

Follow [docs/releasing.md](docs/releasing.md). Contributions to project source are made under the repository's [MIT license](LICENSE). External code or assets require their own provenance and license review; do not assume the project license covers them.

## 中文简要说明

使用 Node.js 24.5.0+，无需 `npm install`。可选应用运行时只有 `node.exe` 和 `LICENSE`，不含 npm、npx 或 Corepack；使用 npm 命令需另装完整 Node.js/npm，也可直接执行上述 Node 检查。专用运行时不加入 PATH，可按示例通过完整路径调用；ARM64 将路径中的 `win-x64` 换成 `win-arm64`。提交前运行离线测试与发布检查。行为修改应附适当回归测试，安装和演示说明同步更新中英文。测试不能依赖真实账号或自动消耗额度。不得提交 `.data/`、真实任务、会话编号、机器路径、密钥、日志或官方客户端二进制。安全问题按 [SECURITY.md](SECURITY.md) 私下报告。
