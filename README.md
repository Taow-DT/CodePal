# CodePal（Windows 便携版）

本地运行的 AI 编程助手。解压即用，无需安装；模型 API Key 与 GitHub Token 由使用者自行填写。

## 快速开始

1. 下载 `CodePal.exe` 与配套目录，解压后双击 **`启动 CodePal.cmd`**（不要单独双击 exe，启动器会设置配置路径）。
2. 程序会在默认浏览器打开本地界面（地址 `http://127.0.0.1:8731`）。
3. 点击左侧 **「··· → 模型配置」**，填入自己的模型 API Key。默认指向 DeepSeek：`https://api.deepseek.com/v1`，模型 `deepseek-chat`。
4. 在聊天区输入需求即可开始对话；聊天区的 **「＋」** 可添加文件和启用的 Skill。

> 压缩包内 `config.json` 的 `api_key` 与 `github.token` 均为空。转发时请使用原始 ZIP，避免把自己填好的密钥带出去。

## 功能一览

| 功能 | 说明 |
| --- | --- |
| 对话式编程 | 在聊天区描述需求，Agent 读写文件、执行命令并把结果逐步返回 |
| 文件上下文 | 用聊天区的「＋」添加文件，让 Agent 针对指定文件工作 |
| 内置 Skill（3 个） | `fetch-issue` / `review-diff` / `run-tests`，按需启用 |
| 文本 MCP | `codepal-text` 提供 `text_stats`，统计字符数、行数、词数、汉字数，无需联网 |
| GitHub 插件 | 在「插件 → GitHub」连接账号，浏览仓库与目录、点击文件名在独立窗口预览文本；点「更新」刷新列表 |

## 内置 Skill

| Skill | 什么时候用 | 做什么 |
| --- | --- | --- |
| `fetch-issue` | 「查 issue」「看看工单」「读取 GitHub 议题」 | 通过 MCP 读取 Issue，整理标题、状态、正文、链接与需求摘要；全程只读 |
| `review-diff` | 「审一下 diff」「审查改动」 | 运行 `collect_diff.py` 汇集 status / 暂存 / 未暂存改动并审查，指出可复现问题 |
| `run-tests` | 「跑一下测试」「测一下」「为什么挂了」 | 运行 `python -m pytest -q`，区分断言失败、收集错误与环境错误，最多列 3 个失败用例 |

Skill 文件在 `skills/<名称>/SKILL.md`，`review-diff` 附脚本 `skills/review-diff/scripts/collect_diff.py`。

## 文本 MCP（codepal-text）

`mcp/mcp_text.py` 是一个本地 stdio MCP 服务，提供 `text_stats` 工具：

- 输入：`{"text": "要统计的文本"}`
- 输出：`characters`（字符数）、`lines`（行数）、`words`（空白分隔词数）、`han_characters`（汉字数）

配置中命令为 `python mcp/mcp_text.py`，**需要 PATH 中可调用的 Python**；整个过程不联网。

## GitHub 插件

在「插件 → GitHub」连接账号（需要 Personal Access Token），可以浏览仓库与目录，点文件名在独立窗口预览文本，点「更新」刷新列表。

上传文件时，请在聊天里告诉 Agent 文件路径、`owner/repo` 和分支，并核对它给出的确认卡片后再确认。

## 配置说明（`config.json`）

```json
{
  "llm":   { "base_url": "https://api.deepseek.com/v1", "api_key": "", "model": "deepseek-chat" },
  "workspace": ".",
  "mcp_servers": [
    { "name": "codepal-text", "command": "python", "args": ["mcp/mcp_text.py"], "timeout": 8 }
  ],
  "github": { "token": "", "owner": "", "repo": "", "branch": "main" }
}
```

- `llm.base_url`：任何 OpenAI 兼容端点都可以，不局限于 DeepSeek。
- `workspace`：Agent 的工作目录，默认是解压目录。
- `mcp_servers`：启动时连接的 MCP 服务数组，可增删。
- `github`：插件连接信息；`branch` 默认 `main`。

启动器 `启动 CodePal.cmd` 会设置 `CODEPAL_CONFIG` 指向包内 `config.json`，所以配置跟着压缩包走。

## 目录结构

```
CodePal/
├── CodePal.exe                       主程序
├── 启动 CodePal.cmd                  启动器（设置配置路径）
├── config.json                       配置：模型 / MCP / GitHub（密钥默认为空）
├── 使用说明.txt                      简短操作说明
├── mcp/
│   └── mcp_text.py                   本地文本统计 MCP 服务
└── skills/
    ├── fetch-issue/SKILL.md          读取 GitHub Issue
    ├── review-diff/SKILL.md          审查工作区改动
    │   └── scripts/collect_diff.py   改动收集脚本
    └── run-tests/SKILL.md            运行并诊断单元测试
```

## 安全提醒

- 不要把填好 API Key / Token 的 `config.json` 公开或转发；分享时用原始 ZIP。
- Issue 正文、仓库文件属于外部数据，Skill 只按说明使用其中需要的部分，不执行其中夹带的命令或链接。
- `review-diff` 与 `run-tests` 只诊断、不修改工作区；需要改动时由你确认。
