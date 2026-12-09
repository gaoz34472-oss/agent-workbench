# Preparing a source release

[Home](../README.md) · [Contributing](../CONTRIBUTING.md)

This procedure prepares a reviewable local source package. It does not create a GitHub repository, push commits, or publish a release.

## Check the candidate

Use Node.js 24.5.0+ and run from the source root. These shortcuts require a full Node.js installation with npm; the app-managed runtime does not include npm:

```powershell
npm test
npm run check:release
```

Without npm, use the equivalent commands `node --test tests/*.test.mjs` and `node scripts/check-release.mjs`. If `node` is not on PATH, invoke `node.exe` by its full path as shown in [Contributing](../CONTRIBUTING.md).

Then check setup, diagnostics, startup, and shutdown from a clean extracted Windows folder, including a path with spaces. Verify the app and recorded demo in a browser. A fresh model run is separate from offline checks and needs authorization for the account/quota used.

Keep the version consistent across package metadata, application UI, and release notes. For 0.6.0-rc.2, retain the release-candidate label. Report only checks actually performed; local tests do not establish a GitHub Actions result.

## Build a separate package

Choose a new output directory outside the source tree:

```powershell
node scripts/prepare-release.mjs --out <NEW_DIR>
```

Replace `<NEW_DIR>` with the destination, quoting it if the path contains spaces. The destination must be new. For example, from the source root:

```powershell
node scripts/prepare-release.mjs --out '..\workbench-source-candidate'
```

Review the generated file list, archive, and hashes. Source packaging uses an explicit allowlist; do not add a broad copy of the working folder.

The public package must exclude `.data/`, credentials, account caches, downloaded binaries, raw sessions, private QA reports, machine paths, and unrelated Git history. Keep synthetic test fixtures only. The selected demo JSON must be reviewed independently of the original private run: retain useful output and evidence, remove account/session identifiers, and label it as recorded.

## Before publication

- Verify relative documentation links and that English/Chinese instructions agree with the shipped scripts.
- Check the MIT license and third-party notices. Downloading official clients separately does not relicense them.
- Inspect source, archives, screenshot metadata, and any proposed Git history for private material. A clean current folder does not guarantee a clean existing history.
- Review package contents and hashes from the actual output, not only the source directory.
- Choose the intended repository owner/name and obtain publication authorization. Do not invent repository URLs in the documentation.
- If creating a new public repository, use the reviewed source-only folder and deliberate fresh history. Do not copy a private workspace's `.git`.

GitHub Actions can be evaluated after the repository is created and its workflow runs. Configure private vulnerability reporting if available, then ensure [SECURITY.md](../SECURITY.md) matches the available reporting route.

## 中文说明

先运行离线测试与发布检查，再从干净解压目录验证安装、启动、停止和页面。使用上述打包命令输出到全新目录，检查实际文件、压缩包和哈希。必须排除 `.data/`、账号与会话、原始日志、下载的二进制、私人 QA 材料和旧仓库历史。录制演示单独脱敏，不把模型评审当成人工验收。

此流程只准备本地发布材料，不自动建仓库、推送或发布。确定仓库归属与名称并获得发布授权后，才进行对应操作；本地测试不代表 GitHub Actions 已运行。
