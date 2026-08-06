# Annotator

Annotator 是一个本地运行的 Markdown 原文批注工具。它把 `inbox/` 中的 Markdown 文件导入 SQLite，按段落/标题切成 block，在浏览器里提供左侧原文阅读、右侧批注卡片、原文高亮和 SVG 连线，最后导出按原文块聚合的结构化 JSON，方便继续交给 AI 做角色记忆、阅读笔记或认知档案蒸馏。

## 功能

- 从 `inbox/` 导入 `.md` 原文，导入后自动移入 `inbox/imported/`
- 将 Markdown 按标题和空行切成稳定的文本块
- 对选中文本创建批注，保存 quote、起止 offset 和批注内容
- 对任意批注添加无限嵌套回复
- 支持批注编辑、删除，以及删除时级联删除子回复
- 在原文高亮与右侧批注卡片之间绘制连接线
- 导出适合后续 AI 处理的 JSON
- 可用 `launcher.py` / `launch.bat` 以本地 app 窗口方式启动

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

1. 把待批注的 `.md` 文件放进 `inbox/`。
2. 打开应用，点击右上角「文件」。
3. 在文件列表中点击「导入」。
4. 导入完成后点击标题进入批注界面。
5. 在左侧原文中选中文字，输入批注，按 `Ctrl+Enter` 或点击提交。
6. 点击已有批注可添加回复。
7. 点击右上角「导出」下载 JSON。

## 项目结构

```text
annotator/
├── main.py              # FastAPI 入口，挂载 API router 和 static/
├── database.py          # SQLite 路径和表结构初始化
├── launcher.py          # Windows app 模式启动器
├── launch.bat           # 启动 launcher.py
├── requirements.txt     # Python 依赖
├── core/
│   └── md_parser.py     # Markdown 切块解析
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

- `sources`: 导入的原文文件记录
- `blocks`: 原文切块结果
- `annotations`: 顶层批注和嵌套回复，使用 `parent_id` 表示树结构

`data/` 和 `inbox/` 已在 `.gitignore` 中忽略。备份 `data/annotator.db` 即可备份本地所有导入内容和批注。

## API

主要接口：

- `GET /api/inbox`: 列出 `inbox/` 中可导入的 Markdown 文件
- `POST /api/sources/import`: 导入指定 Markdown 文件
- `GET /api/sources`: 列出已导入原文
- `GET /api/sources/{source_id}/blocks`: 获取原文 block 和对应批注树
- `POST /api/annotations`: 创建批注或回复
- `PATCH /api/annotations/{annotation_id}`: 更新批注内容
- `DELETE /api/annotations/{annotation_id}`: 删除批注及其子回复
- `GET /api/sources/{source_id}/export`: 导出结构化 JSON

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

## 验证

```bash
python -m compileall .
python main.py
```

启动后建议手动验证一次：导入 Markdown、创建顶层批注、创建回复、编辑、删除、导出。
