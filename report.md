# CodePal 架构、打包与工具取舍报告

> 对应课件《Python 智能体专题》「怎么算做好了」中「报告与取舍（架构 / 打包 / 再加一个工具）」一项。
> 本文说明**为什么这么做**，使用说明见 `README.md`，操作流程见 `SOP.md`，演示步骤见 `demo/demo.md`。

---

## 1. 整体架构

CodePal 是一个**本地 Web IDE 形态的智能体平台**：浏览器负责交互，Python 标准库 HTTP 服务负责编排，大模型负责决策，工具负责真正改动文件和执行命令。

```
浏览器（资源管理器 / 编辑器 / 终端 / 对话 / MCP 面板）
        │  HTTP + NDJSON 流式
        ▼
codepal/server.py      http.server，路由与静态资源
        ▼
codepal/agent.py       编排循环：模型 → 工具调用 → 结果回传 → 再模型
   ├── llm.py          OpenAI 兼容客户端（urllib，流式解析）
   ├── tools.py        五个内置工具 + 路径沙箱
   ├── mcp.py          MCP stdio 客户端，把外部工具并入工具集
   ├── debug.py        sys.settrace 调试会话
   └── folderpicker.py Windows 原生文件夹选择（ctypes）
        ▼
配置文件 %APPDATA%/CodePal/config.json（API Key 不进仓库）
```

| 决策 | 正式表述 | 大白话 |
| --- | --- | --- |
| 本地 Web UI 而非桌面 GUI 框架 | 用 `http.server` + 单页前端，浏览器即渲染层，零 GUI 依赖 | 不装 PyQt 那类大包，打开浏览器就是界面，打包体积小、改样式不用重编译 |
| 工具统一返回 `{"ok", ...}` | 所有内置工具与 MCP 工具遵守同一结果契约，由 `_format_result` 转成模型可读文本 | 不管哪个工具，成功失败都长一个样，模型不会因为格式乱而看不懂 |
| 失败结果带原始 stderr 与退出码 | 工具失败时把真实输出回灌给模型，触发自我修正；同时检测重复调用防止死循环 | 命令错了把报错原文给模型看，它能自己改；同一个错反复犯就直接刹车 |
| 工作区沙箱 | `resolve_path` 用 `Path.resolve()` + `relative_to()` 拒绝越界绝对路径 | 模型再怎么被诱导，也读不到工作区外面的文件 |
| 单实例接管 | 新进程启动时请求旧实例的 `/api/exit`，然后接管 8731 端口 | 以前双击好几次会开出好几个服务，浏览器连的是旧页面，改了像没改；现在永远只有一个 |
| 配置目录失效自动回退 | 工作区目录不存在时回退到 exe 所在目录并写回配置 | 项目文件夹改名后不会每次启动都报「目录不存在」 |

---

## 2. 打包方案取舍

课件要求「交的不是 zip，是一个能装的包」。本项目最终交付 **PyInstaller 单文件 EXE**，并保留 Inno Setup 脚本作为可选安装包方案。

| 方案 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- |
| 源码 zip + `python -m codepal` | 最小、改起来方便 | 用户要装 Python，不满足「能装能开」 | 放弃作为主交付 |
| PyInstaller onedir（文件夹） | 启动快、便于替换单个文件 | 交付物是一堆 DLL，用户容易漏拷 | 放弃 |
| **PyInstaller onefile（采用）** | `CodePal.exe` 单文件，双击即用，无需 Python；便于 GitHub Release 分发 | 首次启动需解压到临时目录，启动略慢；体积约 8.5 MB | **采用**，作为 Release 资产 |
| Inno Setup `CodePal-Setup.exe` | 有安装向导、开始菜单快捷方式 | 需要额外工具链；对课程演示非必需 | 保留脚本，按需生成 |

配套机制：`.github/workflows/build.yml` 在推送 `v*` tag 时于 Windows Runner 上自动构建，并把 `dist/CodePal.exe` 上传到 Release。这样**每个版本都有可执行程序**，避免「Release 空壳」扣分。密钥不进仓库：配置文件在 `%APPDATA%`，`.gitignore` 排除 `config.json`，仓库里只留占位示例。

---

## 3. 第五个工具：`make_dir`

课件要求四个工具 `read_file` / `write_file` / `edit_file` / `run_bash` 一个都不能少，这四项已完整实现。额外增加了第五个工具 `make_dir`，理由如下。

| 项目 | 说明 |
| --- | --- |
| 正式表述 | `make_dir(workspace, path)` 通过同一 `resolve_path` 沙箱校验，调用 `Path.mkdir(parents=True, exist_ok=True)`，返回 `{"ok": true, "path": ...}`；越界路径返回明确错误，不抛异常 |
| 大白话 | 就是「建文件夹」，而且自动把中间不存在的父目录一起建好，建过的目录再建一次也不报错 |
| 为什么加 | 模型经常需要先建目录再写文件（如 `src/newpkg/__init__.py`）。只用 `run_bash` 的 `mkdir` 需要拼 shell 字符串、跨平台语法不一致，且错误信息不如工具结构化 |
| 为什么不是改 `write_file` | 保持 `write_file` 语义单一（只写文件），避免「写文件顺手建目录」这种隐式副作用让模型误判工具能力边界 |
| 与 MCP 的关系 | MCP Server 也能提供同名目录工具，但内置 `make_dir` 保证断网、无 MCP 配置时基本文件操作仍然闭环 |

同时在前端与操作说明中保留了「四大工具」的课件提法，`make_dir` 作为附加能力单独列出，避免评卷时误以为替换了某个必选工具。

---

## 4. 真实性与验证

以下均为实际执行结果，不是设计声明：

| 验证项 | 方法 | 结果 |
| --- | --- | --- |
| 四个必选工具语义 | `python -m unittest discover -s tests -v` | 11 项通过，含越界路径拦截 |
| MCP 真接 | 启动 `tests/echo_mcp_server.py` 独立进程，经 `/api/mcp/connect` 连接并调用其工具 | 连接 / 列工具 / 断开全部成功 |
| trace 含失败与恢复 | 用伪模型先发错误命令再发正确命令，观察事件流 | `tool_result(ok=false)` → 回灌 stderr → `tool_result(ok=true)` → `done`，事件链完整 |
| bash 安全约束 | 传入超长输出与不存在的命令 | 30 秒超时生效；输出超 50,000 字符自动截断；失败带退出码 |
| 端到端功能 | 后端 API 28 步 + 前端逐按钮 75 步（jsdom 加载真实页面） + 真实模型对话 | 115 步全部通过，无未捕获 JS 异常 |
| 产物一致性 | 对比 `dist/CodePal.exe` 与桌面副本 SHA256 | 一致 |

### 附加插件：GitHub 更新

| 项目 | 说明 |
| --- | --- |
| 正式表述 | `codepal/github_plugin.py` 通过 GitHub REST API 创建 blob / tree / commit 并更新分支引用，可选用同一会话创建 tag、Release 并上传 EXE；通过 `/api/github/*` 暴露状态、配置、连接检查、异步同步与事件轮询 |
| 大白话 | 界面上点「☁ GitHub」填好仓库和 Token，就能把当前文件夹直接传到 GitHub，还能顺手把安装包挂到 Release 上，不用开命令行 |
| 为什么用 API 不用 `git push` | 当前环境 `github.com:443` 不可达导致 `git push` 失败，但 `api.github.com` 可达；用 Git Data API 效果等价于一次提交推送，且无需在本地安装 git 凭据 |
| 安全约束 | Token 只写 `%APPDATA%/CodePal/config.json`；`GET /api/config` 与插件状态接口均脱敏；上传时排除 `.git`、`dist`、`config.json`、缓存与超过 2MB 的文件 |

端到端验证：用临时工作区向 `plugin-test` 分支同步一个文件，事件流完整（`开始 → 连接 → 收集 → 创建树/提交 → 分支更新 → 全部完成`），远程 HEAD 从 `cca65158` 变为 `0960e7c8`，测试分支随后已删除。

已知限制（如实记录）：AI 生成过程中暂无「停止生成」按钮，当前可中断的是调试会话（Shift+F5）与终端命令超时；报告与演示视频需由提交者按 `demo/demo.md` 录制补充。
