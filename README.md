# Annotator

Annotator 是一个本地运行的 Markdown / JSONL 原文批注工具。它把 Markdown 文件或 LLM 对话 JSONL 导入 SQLite，按段落或对话轮次切成 block，在浏览器里提供原文阅读、批注卡片、原文高亮和 SVG 连线，最后导出结构化 JSON，或把选中的对话片段、整篇对话归档成 Obsidian-ready Markdown。

## 功能

- 支持导入 `.md` 原文、`.jsonl` 对话导出和 `.json` 对话文件；`inbox/` 可保留给手动管理
- 通过顶部「导入文件」按钮直接选择 `.md`、`.jsonl` 或 `.json` 文件；`inbox/` 不再显示为左侧面板
- 将 Markdown 按标题和空行切成稳定的文本块
- 将 JSONL 按 `conversation_id` 分组成多个对话文档，每轮消息渲染为聊天气泡
- 对选中文本创建批注，支持仅保存 quote 的空批注，并按可见文本定位高亮
- 对任意批注添加无限嵌套回复
- 支持批注编辑、删除，以及删除时级联删除子回复
- 在原文高亮与右侧批注卡片之间绘制连接线
- 自动保存阅读进度，重新打开原文时回到上次位置；支持上一篇/下一篇对话导航
- 对话列表支持分页、滚动加载、删除、未读/已读/有批注状态和完成隐藏
- 导出适合后续 AI 处理的 JSON
- 调用本地 LM Studio 为批注片段或整篇对话生成 topic/tags，并在后台写入 Obsidian Markdown
- 支持全局归档设置、增量归档、重新归档、归档进度提示和失败重试
- 支持直接选择 Claude 原始 `conversations.json` 与 GPT 原始导出目录，后台合并后自动导入全部对话
- 可用 `launcher.py` / `launch.bat` 以本地 app 窗口方式启动

## 今日更新（2026-08-06）

- 修复 LM Studio 请求无上限导致的超时：请求固定 `max_tokens: 512`、超时 60 秒，并通过 `thinking: {"type": "disabled"}` 禁用 Qwen 思考输出。
- 增加强制 JSON system prompt；归档请求成功、失败、耗时、quote 长度和 fallback 状态写入 `logs/archive.log`。JSON 解析失败时同时记录原始响应。
- 归档设置支持 LM Studio、Ollama、OpenAI 和 Custom provider；云端或 Custom provider 可配置 API Key，后端仅在请求内转发，不写日志。
- 归档设置改为全局 `localStorage` 配置：Obsidian 目录、LM Studio URL 和模型名只需设置一次。
- 增加「归档本对话标注」和「归档整篇对话」两个后台归档入口；完成后自动隐藏对话，也可在顶部切换「显示已完成」或手动标记完成。
- 归档 YAML 增加 `note`、`type`、`aliases` 字段；用户批注放入 `note`，正文不再生成空的 callout。
- JSONL 支持 `text`，缺失时兼容 `text_clean`；`role` 优先决定 User/AI，兼容 `assistant`、`user`、`chatgpt`、`claude` 和 `gpt`。
- 修复对话代码块渲染、选区高亮偏移、对话列表滚动和跨消息选取提示。
- 增加 Claude + GPT 原始导出流水线：合并器只保留主对话链和非空 user/assistant 消息，使用 `(source, conversation_id)` 防止跨平台 ID 碰撞。

## 环境要求

- Python 3.12+
- Windows 环境可使用 `launch.bat`
- 依赖见 `requirements.txt`

## 快速开始

```bash
cd G:\jemma-projects\annotator
python -m pip install -r requirements.txt
python main.py
```

启动后打开：

```text
http://localhost:8000
```

也可以在 Windows 上双击 `launch.bat`。该脚本会启动 FastAPI 服务，并用 Microsoft Edge 的 app 模式打开界面；错误日志会写到桌面的 `annotator-error.log`。

## 使用流程

1. 打开应用，点击顶部「导入文件」，选择 `.md`、`.jsonl` 或 `.json`。
2. 导入完成后在列表中点击标题进入批注界面。
3. 在单条消息中选中文字，输入批注（可留空），按 `Ctrl+Enter` 或点击提交。
4. 点击已有批注可添加回复、重新归档或归档到 Obsidian。
5. 在对话工具栏使用上一篇/下一篇、归档本对话标注、归档整篇或删除。
6. 点击「导出」下载 JSON；归档设置在顶部设置按钮中统一维护。

## JSONL 对话导入

每行是一个对话 turn，例如：

```json
{
  "source": "claude",
  "conversation_id": "855df3e5-...",
  "conversation_name": "智谱清言embedding集成配置",
  "message_id": "019f2ac6-...",
  "timestamp": "2026-07-04T01:37:32.127766Z",
  "text_clean": "速度13k每秒，是没走代理吗",
  "tags": {
    "topic_domain": ["ai应用", "系统运维"]
  }
}
```

导入 `.jsonl` 时，同一个 `conversation_id` 会被存成一个 source；每个 turn 会被存成一个 block。字段优先使用 `role`：`assistant` 显示为 `AI`，`user` 显示为 `User`；没有 role 时，`claude`、`gpt`、`chatgpt` 显示为 `AI`，其它来源显示为 `User`。正文优先读取 `text`，并兼容旧格式的 `text_clean`。

## 项目结构

```text
annotator/
├── main.py              # FastAPI 入口，挂载 API router 和 static/
├── database.py          # SQLite 路径和表结构初始化
├── launcher.py          # Windows app 模式启动器
├── launch.bat           # 启动 launcher.py
├── requirements.txt     # Python 依赖
├── core/
│   ├── md_parser.py     # Markdown 切块解析
│   ├── jsonl_parser.py  # JSONL 对话分组和 turn 切块
│   └── raw_export_merger.py # Claude/GPT 原始导出内存合并
├── routers/
│   ├── sources.py       # inbox 列表、原文导入、原文列表
│   ├── annotations.py   # block 查询、批注增删改、JSON 导出
│   └── blocks.py        # 预留模块
├── static/
│   ├── index.html       # 单页应用 HTML
│   ├── style.css        # 页面样式
│   ├── app.js           # 全局状态、工具函数、初始化入口
│   ├── views.js         # 文件管理视图和批注视图
│   ├── renderer.js      # 原文渲染和高亮
│   ├── annotations.js   # 批注卡片渲染和交互
│   ├── positions.js     # 卡片位置计算
│   ├── connectors.js    # SVG 连线绘制
│   ├── scroll.js        # 滚动和自定义滚动条
│   ├── manifest.json    # PWA manifest
│   └── icon.png         # 应用图标
├── inbox/               # 本地待导入 Markdown，默认不入库
└── data/                # 本地 SQLite 数据库，默认不入库
```

## 数据存储

SQLite 数据库默认位于：

```text
data/annotator.db
```

表结构：

- `sources`: 导入的原文/对话记录，包含 `source_type`、阅读进度、查看时间和完成时间
- `blocks`: 原文切块或对话 turn，JSONL block 会额外保存 speaker、message id、timestamp、conversation metadata
- `annotations`: 顶层批注和嵌套回复，使用 `parent_id` 表示树结构，并通过 `archived_at` 标记归档状态

`data/` 和 `inbox/` 已在 `.gitignore` 中忽略。备份 `data/annotator.db` 即可备份本地所有导入内容和批注。

## API

主要接口：

- `POST /api/sources/import`: 直接上传并导入 Markdown / JSONL / JSON 文件
- `POST /api/sources/import/raw`: 上传 Claude JSON 和 GPT 导出目录，创建后台合并导入任务
- `GET /api/import/status/{job_id}`: 查询原始导入阶段、进度和统计信息
- `GET /api/sources?offset=0&limit=50&show_completed=false`: 分页列出已导入原文
- `DELETE /api/sources/{source_id}`: 删除 SQLite 中的对话、block 和批注，不删除原始文件
- `GET /api/sources/{source_id}/blocks`: 获取原文 block 和对应批注树
- `GET /api/sources/{source_id}/progress`: 读取阅读进度
- `POST /api/sources/{source_id}/progress`: 保存阅读进度
- `POST /api/sources/{source_id}/complete`: 标记对话完成
- `POST /api/annotations`: 创建批注或回复
- `PATCH /api/annotations/{annotation_id}`: 更新批注内容
- `DELETE /api/annotations/{annotation_id}`: 删除批注及其子回复
- `POST /api/annotations/{annotation_id}/archive`: 归档选中片段为 Obsidian Markdown
- `POST /api/sources/{source_id}/archive`: 后台归档当前对话中尚未归档的批注
- `POST /api/sources/{source_id}/archive_full`: 后台归档整篇对话为单个 Markdown
- `GET /api/archive/status/{job_id}`: 查询后台归档进度
- `GET /api/sources/{source_id}/export`: 导出结构化 JSON

## Obsidian 归档

在顶部设置中填写一次：

- Obsidian 目录
- LLM provider：LM Studio、Ollama、OpenAI 或 Custom
- LM Studio 默认 endpoint：`http://localhost:1234/v1/chat/completions`
- Ollama 默认 endpoint：`http://localhost:11434/v1/chat/completions`
- OpenAI 默认 endpoint：`https://api.openai.com/v1/chat/completions`
- Custom provider 需要填写完整 endpoint URL
- 模型名；OpenAI 默认 `gpt-4o`，本地 LM Studio 默认 `qwen-7b`
- OpenAI/Custom 可填写 API Key

前端会把这些设置保存到 `localStorage`，应用于所有对话。后端调用 OpenAI-compatible chat completions endpoint，让模型根据 quote 和用户 note 生成 `topic` 和 `tags`，再写入 `{sanitized_topic}.md`。本地 Qwen 请求会禁用 thinking；云端请求不会携带该非标准参数。每个归档任务在后台运行，前端通过状态栏显示进度；如果 LLM 请求失败，仍会写出文件，`topic` 为 `待补充`、`tags` 为空，并在 `logs/archive.log` 中记录错误和原始响应，但不会记录 API Key。

原始 GPT/Claude 导入使用 `python-multipart` 接收 multipart 上传。合并后的 JSONL 只写入系统临时目录，完成入库后自动清理，不会写入项目根目录或覆盖原始导出文件。

归档文件的 YAML frontmatter 包含 `title`、`topic`、`tags`、`note`、`source_conversation`、`respondent`、`date`、`archived_at`、`type` 和 `aliases`。其中 `type` 和 `aliases` 默认为空，留给用户在 Obsidian 中补充；用户批注写入 `note`，正文只保留 quote 或完整对话内容。

## 导出格式

导出的 JSON 按 block 聚合，只包含存在顶层批注的原文块：

```json
{
  "title": "example.md",
  "exported_at": "2026-06-28T23:44:24",
  "annotations": [
    {
      "block_index": 4,
      "block_content": "原文段落完整内容",
      "annotations": [
        {
          "quote": "选中的片段",
          "annotation": "批注内容",
          "created_at": "2026-06-28T22:40:49",
          "replies": [
            {
              "content": "回复内容",
              "created_at": "2026-06-28T22:41:14",
              "replies": []
            }
          ]
        }
      ]
    }
  ]
}
```

## 开发提示

- 后端没有单独的构建步骤，运行 `python main.py` 即可启动。
- 前端是原生 HTML/CSS/JavaScript，没有 bundler。
- 新增 API 时优先放在 `routers/` 下，并在 `main.py` 中注册 router。
- 修改数据库结构时同步更新 `database.py` 和本文档。
- 修改 Markdown 切块规则时注意旧数据不会自动重切块；已经导入的原文内容以数据库为准。
- 修改 JSONL 对话字段时同步更新 `core/jsonl_parser.py`、`routers/sources.py` 和聊天气泡渲染。

## 验证

```bash
python -m compileall .
node --check static/renderer.js
node --check static/views.js
node --check static/scroll.js
node --check static/annotations.js
python main.py
```

启动后建议手动验证一次：导入 Markdown、导入 JSONL、创建顶层批注、创建回复、编辑、删除、滚动进度恢复、导出、归档到 Obsidian。
