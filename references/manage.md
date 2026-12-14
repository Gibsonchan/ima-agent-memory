# 维护机操作

在技能目录运行以下命令。需要 Node.js 22 或更高版本。使用已有的记忆目录，首次安装先运行 `node scripts/memory.cjs init`。

## 编辑与恢复

运行 `node scripts/memory.cjs manage`，用浏览器打开终端显示的本机地址。选择正式文档，编辑并确认保存。每次改动前的正文保存在记忆目录的 state/history 下。选择历史记录并载入预览，核对后再保存，可再次撤回。只包含通过本编辑器保存的单篇历史。不要同时用其他程序写同一文件。关闭时在终端按 Ctrl+C。仅在可信的个人电脑上运行，本机其他进程也可访问。

编辑只改维护机本地文件。使用 ima 时，先运行 `node scripts/memory.cjs sync` 预览，得到明确授权后才执行 `node scripts/memory.cjs sync --apply`。旧文档不能代替当前授权。请勿共享 state、配置或私钥。

## 可选的本地混合检索

1. 在独立 Python 3.11 虚拟环境运行 `python -m pip install numpy onnxruntime tokenizers sqlite-vec`，将 AGENT_MEMORY_PYTHON 指向该环境的 Python 可执行文件。SQLite 需支持 FTS5 和加载扩展。
2. 将 AGENT_MEMORY_MODEL 指向可信的 BGE-M3 量化 ONNX 目录，包含 model_quantized.onnx、tokenizer.json 和记录模型修订号的 revision.txt。模型需输出 1024 维 CLS 向量。更换模型时更新修订号。CLI 和 MCP 都需要这些环境变量。
3. 运行 `node scripts/memory.cjs index`，然后运行 `node scripts/memory.cjs search "项目交接" --project demo`，请换成实际项目。编辑或恢复后再次运行 index。索引在 state/semantic，含明文片段，应按正文保护。
4. 本地搜索按当前有效文档的内容哈希过滤结果，结合关键词、FTS5 和向量排序。未建索引或推理失败时保留关键词匹配。ima 远程搜索仍使用云端候选和签名校验。正式文档首行可加 `<!-- memory:{"expires_at":"2027-01-01T00:00:00Z"} -->` 或 `<!-- memory:{"superseded_by":"new.md"} -->` 标记失效。失效只影响搜索，原文仍可直接读取。
