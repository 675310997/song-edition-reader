# Lumina Folio · 寰宇书阁（宋刻新印 Song Edition）

全球免费、版权合规的电子书阅读器（桌面端 + Android 移动端）。基于 Electron + Capacitor + React + TypeScript，聚合 **15 个经实测验证的合法开放书源 + 自定义 OPDS 1.2/2.0**，支持自动过期临时缓存（7天 TTL / 300 MB LRU / 仅内存阅读）、应用内全文阅读、本地导入、摘录笔记与沉浸式排版。当前界面为**方案 3 ·「宋刻新印 Song Edition」**：宣纸底色、朱砂印章、乌丝栏界行，离线内置 Cormorant Garamond 与 Source Serif 4 字体。

A free, copyright-compliant desktop book reader aggregating five legal open sources, with in-app full-text reading, local import, annotations and an immersive reader. The current UI is **Scheme 3 · "Song Edition"**: xuan-paper tones, vermilion seals and wusilan rules, with offline-bundled Cormorant Garamond & Source Serif 4 fonts.

## 功能特性 / Features

- **宋刻新印视觉**：宣纸 × 朱砂印章美学，乌丝栏界行；Cormorant Garamond 与 Source Serif 4 字体离线内置，无网络亦可排版。
- **书脊墙（Book-Spine Wall）**：东方经典以布面书脊陈列，悬停/聚焦切换函套书志，点击书脊开卷阅读。
- **竖排古籍（Vertical-RTL）**：中文典籍自右向左竖排阅读，滚动 / 分页 / 竖排三种排版一键切换。
- **开放书源 + 自定义 OPDS**：内置 15 个合法开放书源（分「经典公版」「中文古籍」「开放教材与学术」三类）并支持添加/测试自定义 OPDS 1.2 / 2.0 书源，按快/慢源分档超时并行流式返回。
- **自动过期临时缓存**：在线书籍默认 7 天 TTL + 300 MB LRU 自动清理，永不误删本地导入原件；可选「仅内存阅读（不落盘）」与一键清空临时缓存。
- **章节智能切分**：支持多文件 Gutenberg EPUB 拼接与散文标题/纯罗马数字/剧本幕场切分，自动定位 Chapter I / 第一回 / ACT I 正文起读点。
- **应用内阅读**：EPUB / HTML / TXT / Markdown 章节化渲染，PDF 画布阅读；正文经 XSS 消毒。
- **本地导入**：拖拽或选择 `.epub` / `.pdf` / `.txt` / `.md`，自动提取 EPUB 元数据并入库。
- **摘录与笔记**：高亮选段、批注，一键导出 Markdown。
- **阅读统计**：进度记忆、读完标记、阅读时长与连续天数。
- **沉浸体验**：4 主题 × 4 字体、字号/行距/版心可调、禅模式、TTS 朗读、中英双语界面。

## 免费合规书源 / Free & Compliant Sources

| 分类 Category | 书源 Source | 说明 Content |
| --- | --- | --- |
| 经典公版小说 | Project Gutenberg、Internet Archive、Open Library、Standard Ebooks、Library of Congress | 公版全文直读或官方书目入口 |
| 中文古籍与典籍 | 维基文库 Wikisource、书格 Shuge (`/portfolio`)、中国哲学书电子化计划 CText（简繁检索） | 中文古籍竖排直读、高清善本与官网入口 |
| 开放教材与学术 | arXiv、OpenStax、Open Textbook Library (`?q=`)、Pressbooks Directory (OPDS 2.0)、DOAB、OAPEN、Google Books (free-ebooks) | 开放获取论文与 CC 许可大学教材（受限源默认关闭） |
| 自定义书源 | OPDS 1.2 (Atom/XML) & OPDS 2.0 (JSON) | 设置内一键测速、添加与启停 |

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

冒烟测试驱动真实 Electron + CDP，输出 5 张截图到 `test-artifacts/`：`song-discover`（发现页 + 书脊墙）、`song-search`（联邦搜索）、`song-reader-en`（英文正文自动定位 Chapter 1）、`song-reader-zh-vertical`（道德經竖排古籍）、`song-bookshelf`（书阁）。全部步骤通过且 0 未捕获 JS 异常时退出码为 0。

## 一键启动 / One-click Launch

```powershell
npm.cmd start              # 构建并启动桌面端 build + launch desktop
.\scripts\launch.ps1       # 缺失产物时自动构建，然后启动 auto-build if needed, then launch
```

## 安卓端构建 / Android (Capacitor)

项目已通过 Capacitor 封装为完整可同步的 Android 工程（`android/`），通过 `PlatformAdapter` 自动切换 Electron IPC 与 Capacitor 原生能力（`CapacitorHttp` 免 CORS 直连全部 17 个书源与 OPDS、`Filesystem` 7 天 TTL / 300 MB LRU 临时缓存、`Preferences` 持久化、`Browser` 官方外链，以及竖屏单手底栏与触摸翻页交互）。

```powershell
npm.cmd run cap:sync       # 构建前端并同步到 android/
```

**生成 APK 所需环境（本地机器需安装）**：
1. 安装 **JDK 17+**（如 Eclipse Temurin 17）并配置 `JAVA_HOME`。
2. 安装 **Android Studio**（含 Android SDK Platform 35 与 Build-Tools），配置 `ANDROID_HOME`（默认 `%LOCALAPPDATA%\Android\Sdk`）。
3. 在项目目录执行：
   ```powershell
   cd android
   .\gradlew.bat assembleDebug
   ```
   生成的安装包位于 `android\app\build\outputs\apk\debug\app-debug.apk`（亦可直接用 Android Studio 打开 `android/` 目录一键真机运行或打包 Release APK）。

---

## English Summary

**Lumina Folio (寰宇书阁)** is an Electron + React + TypeScript desktop reader for free, copyright-compliant books, now wearing the **Song Edition (宋刻新印)** skin: xuan-paper & vermilion-seal aesthetic with offline-bundled Cormorant Garamond and Source Serif 4 fonts, an interactive **Book-Spine Wall (书脊墙)** for the Chinese classics, and an authentic **Vertical-RTL (竖排古籍)** reading mode. It federates search across Project Gutenberg, Wikisource, Internet Archive (unrestricted texts only), Open Library and arXiv, deduplicates and ranks results with readable public-domain/open-access entries first, and renders EPUB/HTML/TXT/Markdown as sanitized chapters plus PDF via canvas. The parser auto-detects the Chapter 1 / 第一回 body start (skipping prefaces, contents and illustration walls) and splits oversized EPUB chapters. Copyrighted titles without confirmed open access are catalog-only with legal external links. Features: local import (`.epub/.pdf/.txt/.md`), highlights & notes with Markdown export, reading progress/stats/streaks, 4 themes × 4 fonts, zen mode, TTS, bilingual zh/en UI. State persists atomically in the Electron `userData` dir. Run `npm.cmd test`, `npm.cmd run typecheck`, and `node tests/electron-smoke.mjs` (CDP-driven live smoke capturing 5 screenshots — song-discover / song-search / song-reader-en / song-reader-zh-vertical / song-bookshelf — in `test-artifacts/`); launch via `npm.cmd start` or `.\scripts\launch.ps1`.