# Procurement demo

[中文](demos.zh-CN.md) · [Home](../README.md) · [Quick start](quickstart.md)

This small synthetic task shows the difference between a model answer, an executed check, and a review. The prices are fictional input values, not supplier quotations or purchasing advice.

## View without model calls

Start Workbench, then open [the local demo page](http://127.0.0.1:4317/demo.html). If you changed the port, use that port with `/demo.html`. The page reads the bundled [demo record](../public/demo-result.json); it does not contact a model provider. It can be viewed without connecting an account.

A recorded result is a past run, not a new run on your machine. Its provider/model names, calls, elapsed time, and reported usage belong to that run only. No human acceptance is inferred from the model's review or passing assertions.

## Included real recording

The bundled record was captured on **2026-12-08** with version **0.6.0-rc.1**:

| Item | Recorded result |
| --- | --- |
| Proposer | Google · Antigravity, `gemini-4-hydrogen` |
| Independent reviewer | Codex, `gpt-6.2-sol` |
| Reasoning/thinking setting | `low` for both roles |
| Model requests | 2 |
| Execution records | 5 passed: input read, two calculations, JSON assertions, and a Codex native arithmetic command |
| Native command exit code | 0 |
| Model review | C1–C4 marked satisfied |
| Human acceptance | Not recorded |

Both reported model identities matched the requested models. The saved output is:

```json
{
  "goodsSubtotal": 4920,
  "discount": 246,
  "delivery": 180,
  "total": 4854,
  "remaining": 146,
  "withinBudget": true
}
```

The public JSON is a selected summary, not the complete private run export. Its timing and usage describe this one run and do not establish a performance or cost guarantee.

## Task and expected values

Buy 12 desks at 245 each and 12 chairs at 165 each. Apply a 5% discount to merchandise only, add delivery of 180, and check against a budget of 5,000. All values use the same illustrative currency unit.

| Quantity | Calculation | Expected value |
| --- | --- | --- |
| Desk cost | `12 × 245` | 2,940 |
| Chair cost | `12 × 165` | 1,980 |
| Merchandise subtotal | `2,940 + 1,980` | 4,920 |
| Discount | `4,920 × 0.05` | 246 |
| Total including delivery | `4,920 − 246 + 180` | **4,854** |
| Budget remaining | `5,000 − 4,854` | **146** |
| Within budget | `4,854 ≤ 5,000` | true |

These are expected values derived from the input. Actual recorded checks and model review are shown separately in the demo.

## Run it with your accounts

1. On the project page, click **载入采购核算案例** (Load procurement example). This loads an editable draft; it does not call models.
2. Connect a provider if needed. Choose your own available models for **方案提出** (Proposer) and **独立评审** (Reviewer). To match the recording more closely, apply the optional settings below before starting.
3. Inspect the input snapshot, calculation tools, JSON assertions, and acceptance criteria.
4. Keep **分工流水线** (Sequential pipeline), with a proposer followed by a reviewer. Planning, discussion, and workspace writes are unnecessary for this example.
5. Check the limits and click **开始协作** (Start collaboration). This sends real requests and uses your account's quota.
6. Inspect the resulting JSON, X evidence records, and each review criterion. Record human acceptance only after your own inspection.

The template configures four Workbench operations: one input-file read, two calculations, and one JSON assertion operation covering six fields. The proposer returns the required JSON; the reviewer checks the output and available evidence. Each operation's outcome is recorded when it runs; loading the template does not guarantee that those checks will pass.

### Optional settings used in the recording

The recorded run set both roles to `low` reasoning/thinking effort and added a separate instruction for the Codex reviewer. The loaded template leaves role-specific instructions blank and uses the model-default effort setting. To reproduce these settings, expand **单独分配任务与推理强度**, select `low` where your selected model supports it, and paste the following original instruction into the **Codex reviewer's** task instructions before starting:

```text
请实际执行一次只读 PowerShell 算术命令，独立核算商品小计、折扣、运费、总价、预算剩余。打印 total=4854;remaining=146 形式的真实结果，并使用原生工具执行记录作为证据。不要访问文件或联网，不要启动其他代理。
```

English translation: “Actually execute one read-only PowerShell arithmetic command to independently calculate the merchandise subtotal, discount, delivery, total, and remaining budget. Print the actual results in the form total=4854;remaining=146 and use the native tool execution record as evidence. Do not access files or the network, and do not start other agents.”

This extra instruction produced the fifth, native execution record in the included run. Native activity is not guaranteed on a fresh run, even with the same instruction. Text-only provider connections cannot execute this command. The four configured Workbench operations are separate from provider-native tools; an X record alone does not mean a model executed a shell command. Keep workspace writes and web search disabled for this example.

If a fresh run fails, keep its failed output and error details. A different model, unavailable account, timeout, or malformed response can produce a different outcome. Do not replace a failed result with the expected numbers and label it as a successful real run.

## Other built-in examples

**从基准任务创建项目** (Create project from benchmark) offers fixed small tasks and strategy choices. Loading creates a project without starting generation. **固定任务对比实验** (Fixed-task comparison experiment) first creates a draft; starting it explicitly can run many calls.

These examples help exercise workflows. They do not establish general model rankings or show that adding more agents improves quality. Model review, fixed-rule checks, and human acceptance remain separate.
