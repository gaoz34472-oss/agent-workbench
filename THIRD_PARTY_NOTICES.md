# Third-party notices

The Agent Workbench source is licensed under [MIT](LICENSE). That license applies to this project's source, not automatically to separately installed software or hosted services.

Document parsing components are bundled locally, so users do not need an npm install step. The source release excludes downloaded runtimes, provider executables, credentials, and user data. Optional setup downloads a checksum-verified official Node.js archive and extracts only `node.exe` and its accompanying `LICENSE` into the local app runtime; npm, npx, and Corepack are not included. The Google connection can separately install an official Antigravity client. Their own licenses, notices, and service terms continue to apply. Preserve the notices that accompany those downloads.

## Bundled document parsers

- Mozilla PDF.js (`pdfjs-dist` 6.5.438), Apache-2.0: unchanged legacy text/worker modules plus CMaps and standard fonts encoded in a local JSON resource. [License](lib/document-parsers/pdfjs/LICENSE.md) and [resource notices](lib/document-parsers/pdfjs/THIRD_PARTY_LICENSES.md) are retained. Canvas rendering and OCR are not enabled.
- `@xmldom/xmldom` 0.9.12, MIT: unchanged parser source. [License](lib/document-parsers/xmldom/LICENSE.md).
- Official npm archive origins, versions, and per-file hashes are recorded in the [parser manifest](lib/document-parsers/manifest.json). The release checker verifies every bundled file. These files retain their own licenses; the project MIT license does not replace them.

| External component or service | Relationship to Agent Workbench | Official reference |
| --- | --- | --- |
| Node.js | Required runtime; compatible local runtime or optional verified portable download | [Node.js downloads](https://nodejs.org/en/download) |
| OpenAI Codex | Separately installed official client, accessed through its local App Server | [Codex repository](https://github.com/openai/codex) |
| Google Antigravity | Separately downloaded official client for Google account authorization and ACP requests | [Official documentation](https://antigravity.google/docs/install/?tab=cli) |
| Claude Code | Optional separately installed official client | [Official setup documentation](https://code.claude.com/docs/en/setup) |
| Gemini CLI | Legacy optional client integration | [Official repository](https://github.com/google-gemini/gemini-cli) |
| Gemini API / DeepSeek API | Optional remote APIs using the user's credentials | [Gemini API documentation](https://ai.google.dev/api), [DeepSeek documentation](https://api-docs.deepseek.com/) |
| Crossref | Optional remote bibliographic metadata lookup | [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) |

Names identify integrations; they do not imply sponsorship or endorsement. This notice does not assert that all external licenses or service terms are interchangeable or compatible with every redistribution scenario. Review the relevant terms before redistributing third-party software or using a service.

## 中文说明

项目源码采用 MIT 许可证，不代表单独安装的 Node.js、官方模型客户端或远程服务也采用同一许可证。源码发布包不包含下载的运行时、客户端二进制、凭据或用户数据。可选 Node.js 安装在官方压缩包通过哈希校验后，只提取 `node.exe` 及随包 `LICENSE`，不包含 npm、npx 或 Corepack。下载的软件仍遵循原有许可证、声明和服务条款。集成名称不代表官方赞助或认可；需要再分发第三方软件时，应另行核对对应条款。

文档解析随包包含 PDF.js 6.5.438（Apache-2.0）及 xmldom 0.9.12（MIT），并保留原始许可与资源声明。原始资料不上传到转换服务；PDF 仅提取文字，不执行画布渲染或 OCR。无需用户另装 npm 依赖、Python 或 Office。
