# Lumina Folio · 寰宇书阁

全球免费、版权合规的桌面电子书阅读器。基于 Electron + React + TypeScript，聚合五大合法免费书源，支持应用内全文 READ、本地导入、摘录笔记与沉浸式阅读。

A free, copyright-compliant desktop book reader aggregating five legal open sources, with in-app full-text reading, local import, annotations and an immersive reader.

## 功能特性 / Features

- **联邦搜索**：一次查询并行搜索 5 个书源，流式返回、按书名去重排序，可读公版优先。
- **应用内阅读**：EPUB / HTML / TXT / Markdown 章节化渲染，PDF 画布阅读；正文经 XSS 消毒。
- **本地导入**：拖拽或选择 `.epub` / `.pdf` / `.txt` / `.md`，自动提取 EPUB 元数据并入库。
- **摘录与笔记**：高亮选段、批注，一键导出 Markdown。
- **阅读统计**：进度记忆、读完标记、阅读时长与连续天数。
- **沉浸体验**：4 主题 × 4 字体、字号/行距/版心可调、禅模式、TTS 朗读、中英双语界面。

## 免费合规书源 / Free & Compliant Sources

| 书源 Source | 内容 Content | 许可层级 License tier |
| --- | --- | --- |
| Project Gutenberg 古腾堡计划 | 70,000+ 公版经典（EPUB/HTML/TXT） | `public_domain` 公版全文 |
| Wikisource 维基文库 | 多语种公版文献（含中文典籍） | `public_domain` 公版全文 |
| Internet Archive 互联网档案馆 | 仅非受限开放文本（自动排除 restricted） | `open_access` 开放阅读 |
| Open Library 开放图书馆 | 3000 万+ 书目；公版可直读，版权书仅官方书目/合法借阅入口 | `public_domain` / `catalog_external` |
| arXiv | 开放获取学术论文 PDF | `open_access` 开放获取 |

受版权保护且未确认公开授权的书籍**不会**提供全文，仅展示正版书目与合法外部入口。

## 快捷键 / Keyboard Shortcuts

| 按键 Key | 作用 Action |
| --- | --- |
| `Ctrl+K` | 聚焦全局搜索框 Focus global search |
| `Ctrl+B` | 阅读器目录抽屉 Reader TOC drawer |
| `Ctrl+F` | 书内全文搜索 In-book search |
| `F11` | 禅模式开关 Toggle zen mode |
| `Esc` | 关闭弹层/抽屉、退出禅模式 Close overlays / exit zen |
| `←` / `→` | 分页模式翻页；PDF 上/下一页 Page turn (paginated) / PDF pages |

## 架构 / Architecture

```
src/
  main/            Electron 主进程 (esbuild → dist-electron/*.cjs)
    providers/     5 个书源适配器 + 联邦搜索去重排序 (registry)
    content/       EPUB/HTML/TXT/Markdown 解析、XSS 消毒、本地导入、缓存加载
    store/         folio-state.json 原子持久化（书架/进度/摘录/设置/统计）
    net/           fetch 封装：超时、缓存、URL 白名单
    ipcHandlers.ts IPC 契约实现（参数校验 + 路径越界防护）
  renderer/        React 19 + Tailwind 4 UI (vite → dist/)
  shared/          类型、常量、IPC 通道契约
```

用户数据存于 Electron `userData` 目录：`folio-state.json`（状态）与 `books/`（书籍缓存）。

## 开发与测试 / Dev, Test & Build

Windows PowerShell 5.1 请使用 `npm.cmd` / `npx.cmd`（ExecutionPolicy 会拦截 `.ps1` 版 npm）。

```powershell
npm.cmd install            # 安装依赖 install deps
npm.cmd run dev:renderer   # 仅渲染层热更新 renderer-only dev (vite)
npm.cmd run build          # 构建主进程 + 渲染层 build main + renderer
npm.cmd test               # Vitest 单元/集成测试 unit/integration tests
npm.cmd run typecheck      # tsc --noEmit
node tests/electron-smoke.mjs   # 真实 Electron 冒烟测试 + CDP 截图 live smoke + screenshots
```

冒烟测试截图输出到 `test-artifacts/`（discover / search / reader）。

## 一键启动 / One-click Launch

```powershell
npm.cmd start              # 构建并启动 build + launch
.\scripts\launch.ps1       # 缺失产物时自动构建，然后启动 auto-build if needed, then launch
```

---

## English Summary

**Lumina Folio (寰宇书阁)** is an Electron + React + TypeScript desktop reader for free, copyright-compliant books. It federates search across Project Gutenberg, Wikisource, Internet Archive (unrestricted texts only), Open Library and arXiv, deduplicates and ranks results with readable public-domain/open-access entries first, and renders EPUB/HTML/TXT/Markdown as sanitized chapters plus PDF via canvas. Copyrighted titles without confirmed open access are catalog-only with legal external links. Features: local import (`.epub/.pdf/.txt/.md`), highlights & notes with Markdown export, reading progress/stats/streaks, 4 themes × 4 fonts, zen mode, TTS, bilingual zh/en UI. State persists atomically in the Electron `userData` dir. Run `npm.cmd test`, `npm.cmd run typecheck`, and `node tests/electron-smoke.mjs` (CDP-driven live smoke with screenshots in `test-artifacts/`); launch via `npm.cmd start` or `.\scripts\launch.ps1`.