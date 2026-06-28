# Annotator

一个本地运行的原文批注工具。输入 Markdown 文件，在左侧阅读原文、右侧留下批注，批注与原文高亮连线对齐，导出结构化 JSON 供后续 AI 处理。

## 用途

- Revenant 项目的角色记忆标注
- 个人阅读批注与认知档案积累
- 任意原文的人工标注，下游由高智商模型蒸馏

## 环境要求

- Python 3.12+
- 依赖见 `requirements.txt`

## 安装

```bash
cd G:\jemma-projects\annotator
pip install -r requirements.txt
```

## 启动

```bash
python main.py
```

浏览器打开 `http://localhost:8000`

## 使用流程

1. 把待批注的 `.md` 文件放入 `inbox/` 文件夹
2. 点击右上角「文件」，在左侧列表点击「导入」
3. 原文导入后点击标题进入批注界面
4. 左侧选中文字，输入批注，`Ctrl+Enter` 提交
5. 点击已有批注可添加回复，支持无限嵌套
6. 点击右上角「导出」下载 JSON

## 项目结构

```
annotator/
├── main.py              # FastAPI 入口
├── database.py          # SQLite 初始化
├── models.py            # 数据模型
├── routers/
│   ├── sources.py       # 原文导入 API
│   └── annotations.py  # 批注增删改查 API
├── core/
│   └── md_parser.py     # Markdown 切块解析
├── static/
│   ├── index.html
│   ├── style.css
│   ├── app.js           # 初始化入口
│   ├── renderer.js      # 原文渲染和高亮
│   ├── annotations.js   # 批注卡片渲染和操作
│   ├── positions.js     # 卡片位置计算
│   ├── connectors.js    # SVG 连线绘制
│   ├── scroll.js        # 滚动事件处理
│   └── views.js         # 视图切换
├── inbox/               # 放待导入的 md 文件
│   └── imported/        # 导入后自动移入
└── data/
    └── annotator.db     # SQLite 数据库
```

## 数据结构

导出 JSON 按 block 聚合：

```json
{
  "title": "文件名.md",
  "exported_at": "2026-06-28T23:44:24",
  "annotations": [
    {
      "block_index": 4,
      "block_content": "原文段落完整内容",
      "annotations": [
        {
          "quote": "选中的片段",
          "annotation": "你的批注",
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

## 注意

- 原文进库即定稿，导入后修改源文件不影响工具内的内容
- `inbox/` 里的文件导入后自动移至 `inbox/imported/`
- 数据库文件在 `data/annotator.db`，备份这个文件即备份所有批注
```

