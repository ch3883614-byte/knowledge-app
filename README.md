# 个人知识系统 · 应用骨架（阶段 0）

以议题为中心、本地优先的 AI 阅读与知识扩展工具。产品与技术方案见 `../产品与技术方案-v0.5/`，概念图谱交互原型见 `../prototype/index.html`。

## 目录结构

```
app/
├─ src/                  前端（React + TypeScript + Vite）
│  ├─ reader/            EPUB（foliate-js）与 PDF（pdf.js）阅读器，负责渲染与选中文字
│  ├─ ai/                DeepSeek 流式调用（Tauri 代理 / 浏览器直连 / 本地模拟三种方式）、提示词、结构化校验
│  ├─ store/             SQLite（sql.js）表结构与读写
│  ├─ ui/                选中菜单、AI 面板、书架
│  └─ App.tsx            三栏布局与状态
├─ src-tauri/            Tauri 2 原生壳（Rust）：DeepSeek 流式代理、读取文件、数据目录
├─ public/samples/       测试样本：示例 EPUB、中文横排 PDF、日文竖排 PDF、英文 PDF
├─ tools/                样本生成脚本、pdf.js 资源复制脚本
└─ tests/e2e.py          端到端验证（无头 Chromium）
```

## 在浏览器中运行（无需 Rust，AI 为本地模拟）

```bash
npm install
npm run dev          # 打开 http://localhost:5173
```

左侧点击示例文件 → 在正文中选中一段文字 → 弹出菜单选择 提问 / 摘要 / 翻译 / 概念抽取 → 右侧面板流式显示，结果写入 SQLite（页头显示计数）。
在右侧面板可以把 AI 模式切换为「真实调用」并填入 DeepSeek 密钥；浏览器直连能否成功取决于 DeepSeek 接口的跨域策略，正式使用请走 Tauri。

## 作为桌面应用运行（Tauri 2）

需要：Node 18+、Rust 工具链（rustup）、Windows 上需 WebView2（Win10/11 一般已内置）。

```bash
npm install
npm run tauri dev      # 开发模式，首次会编译 Rust（几分钟）
npm run tauri build    # 打包安装包（Windows 为 MSI/NSIS）
```

在 Tauri 中，AI 请求自动改走 Rust 侧代理（`src-tauri/src/lib.rs` 的 `ask_deepseek`），密钥不离开本机，也不受浏览器跨域限制。

## 运行端到端验证

```bash
npm run build
python3 tests/e2e.py
```

验证内容：EPUB 选中 → 提问 / 摘要 / 概念抽取 → 入库；中文 PDF 文本层选中 → 提问；日文竖排 PDF 文本抽取与按列重组。

## 阶段 0 已知限制

- Rust 侧代码在无 Rust 工具链的沙箱中编写，尚未编译；首次在用户机器上 `npm run tauri dev` 时需根据编译器提示微调。
- 数据库目前只在内存中（sql.js）；写入数据文件夹将在接入 Tauri 文件系统后完成。
- 概念抽取结果目前以列表显示；定稿的概念图谱（原型 V6）将在阶段 2 接入。
- 竖排 PDF 的选中文字会带空格（每个字符一个文本节点），发送给 AI 前需做 CJK 去空格处理。
