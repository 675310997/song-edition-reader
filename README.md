# 宋刻新印（Lumina Folio）

当前版本：**v1.0.0** · Windows 桌面端（Electron）与 Android（Capacitor 9）

**A minimal, open-source, local-first ebook reading framework for Windows and Android.**

Android 安装包可从 [GitHub Releases（v1.0.0）](https://github.com/675310997/song-edition-reader/releases/tag/v1.0.0) 下载。

## 项目定位与作用

宋刻新印（Lumina Folio）是一款基于 **Electron + React/Vite + Capacitor 9** 的极简跨平台开源电子书阅读框架。Windows 桌面端和 Android 端共用一套 React + TypeScript 界面，帮助用户在自己的设备上导入、整理和阅读电子书，并记录阅读进度、书签与笔记。

本项目是纯粹的开源阅读框架，**不内置任何在线书源**。用户可以导入本地 EPUB、TXT、PDF、Markdown 文件，或自行导入 OPDS 目录和 JSON 书源，并对自己导入的文件与书源负责。应用默认离线可用，书架数据和阅读记录保存在本地设备中。开发者也可以在此框架上继续扩展阅读、排版或书源解析功能。

## 核心特性

### 笔记式多章上下连续滚动

- 默认采用连续上下滚动模式，将多个章节铺成连贯的长文，支持触控滑动与原生惯性滚动。
- 接近章节边界时自动加载前后章节，实现跨章无缝衔接；滚动到新章节时自动更新当前章节和进度，并保存阅读位置，下次打开可继续阅读。
- 偏好分页阅读的用户，可以点击屏幕中间打开阅读面板，切换到仿真、覆盖、平移或无动画等其他翻页模式。

### 极简沉浸排版与移动端适配

- 简洁的首页和阅读页，减少阅读时的干扰；Android 端通过 `WindowInsetsCompat` 适配状态栏、刘海和底部手势区域。
- 提供护眼模式、夜间模式和多种阅读主题，可调整字号、字体、行距、段距和页边距，并可在纯白、宣纸、豆沙绿、纯黑等多种阅读背景中自由切换。
- 悬浮「听」按钮，支持 TTS 语音朗读。
- 三栏书内抽屉集中展示书籍详情、目录和笔记，支持书内全文检索、书签、划线高亮与批注，笔记可导出为 Markdown。
- 支持中文竖排阅读和中英双语界面，PDF 使用独立画布阅读。

### 完整目录、长篇阅读与离线缓存

- **完整目录**：保留用户导入书源提供的完整章节目录，不限制为最初的若干章节，适合上千章的长篇作品。
- **按需加载与预取**：打开在线书籍时先加载少量初始章节；滚动到后续章节或从目录跳转时按需加载，并预取后面的章节。加载失败的章节可点击重试。
- **「全本缓存」**：在阅读页的目录中可下载全部章节以供离线阅读，实时显示进度，支持暂停和继续缓存。遇到 HTTP 429 限流、服务端错误或网络波动时会自动退避重试，仍未成功的章节会明确提示。
- **多页章节续读**：同一章节分成多个网页时，会按照书源的下一页规则或同源「下一页」链接继续抓取，并合并为完整章节。
- 旧版已截断或不兼容的在线书源缓存，会在重新打开书籍时自动刷新。

### 纯本地导书

- 支持导入 **EPUB、TXT、PDF、Markdown** 文件，导入后在双列书架中统一管理。
- 自动识别章节、提取 EPUB 元数据，并对渲染的正文进行 XSS 消毒。
- 内置少量经典公版示例书（含节选），安装后无需联网即可体验阅读。

### 兼容「阅读」（Legado）的声明式书源规则引擎

支持兼容「阅读」（Legado）的声明式书源规则，涵盖搜索、书籍详情、目录和正文提取。引擎**不执行书源中的 JavaScript**，不使用 `eval`、`new Function` 或其他脚本执行方式。

- **HTML 选择器**：支持 `@` 链式选择、`class.` / `id.` / `tag.` 选择器、索引与排除索引，以及 `@css:` 选择器。
- **组合规则**：支持 `||`（回退）、`&&`（合并）和 `%%`（交替合并）。
- **XPath 与 JSON**：支持 XPath、JSONPath，以及 JSONPath 模板插值。
- **文本替换**：支持 `##` 正则替换与内容清理。
- **网络请求与编码**：支持 GET 和 POST 请求，POST 会设置合适的 `Content-Type`，并在 301/302 重定向时保留 POST 方法和请求体；除 UTF-8 外，还能解码 GBK、GB18030、Big5 等编码的网页。

### 中立的自定义书源导入器

- **默认空列表，零内置第三方在线书源。** 只有用户主动导入并启用书源后，才能使用对应的在线搜索。
- 入口位于 **设置 → 自定义书源**，提供三种导入方式：**网络导入**（输入 URL）、**本地文件**（选择 `.json` 文件）、**粘贴 JSON**。
- 兼容标准 **OPDS 1.2 / 2.0** 目录和**声明式 JSON 规则**。声明式规则只支持纯声明式选择器，不执行书源中的脚本；规则字段可参考 [`src/shared/types.ts`](src/shared/types.ts) 和 [`tests/customSources.test.ts`](tests/customSources.test.ts)。
- 导入前可预览并勾选要添加的书源；导入后可按分组启用或停用，并进行单个校验或针对当前页（最多 50 条，并发 4）的批量测速校验（可随时停止）。
- **大容量与非阻塞解析**：单次导入上限 **256 MB**、最多 **100,000 条书源**。本地文件与粘贴内容在 Web Worker 中分批解析（环境不支持 Worker 时自动回退为让出主线程的异步分批解析），带统一进度条与「取消」按钮，不会因大文件或超大粘贴卡死输入框。粘贴内容达到 20 万字符时自动转入轻量暂存摘要卡片，解析时才读取全文。
- **分页预览与分页管理**：导入预览和已导入书源均按 **每页 50 条** 分页渲染，支持按名称 / 主机 / 分组搜索筛选；「全选」作用于整批解析结果，筛选时还可单独「选择 / 取消当前筛选结果」。单条勾选使用记忆化行组件，不会因勾选一行而重绘整页。解析错误按每页 20 条限量展示，分组超过 12 个时自动切换为下拉选择器。若保存失败，设置状态自动回滚，预览与勾选保持不变以便重试。
- **独立存储与精简检索**：自定义书源独立持久化，不写入常规设置的 `folio-state.json`（桌面端）或 Capacitor `Preferences`（安卓端）——桌面端保存在 `userData` 目录的 `custom-sources.json`（带 `.bak` 备份）；**Android** 保存在应用私有 `Directory.Data` 目录的 `folio-sources/` 专用文件中（分块写入、原子替换并维护 `.bak` 备份）；**浏览器预览**保存在 **IndexedDB** 中（绝不写入 `Preferences` 或 `localStorage`）。搜索时后端直接读取本地保存的书源，前端不再通过 IPC 传输完整书源数组。
- OPDS 搜索在缺少搜索链接、OpenSearch 描述文件不可用或根目录仅包含分类导航时，会尝试回退检索。
- 在线阅读内容使用自动过期的临时缓存（默认 7 天、300 MB LRU），也可选择仅内存阅读或手动清空缓存。

## 快速开始

1. 打开应用，在书架上点击内置示例书，或导入自己的 EPUB、TXT、PDF、Markdown 文件。
2. 在阅读页上下滑动即可连续阅读；点击屏幕中间可调整排版、切换阅读模式或打开目录。
3. （可选）进入 **设置 → 自定义书源**，导入 OPDS 地址或 JSON 规则，勾选确认后启用。

## 键盘快捷键

| 按键 | 作用 |
| --- | --- |
| `Ctrl+K` | 聚焦书架搜索框 |
| `Ctrl+B` | 打开或关闭阅读器目录抽屉 |
| `Ctrl+F` | 书内全文搜索 |
| `F11` | 切换禅模式 |
| `Esc` | 关闭弹层或抽屉，退出禅模式 |
| `←` / `→` | 分页模式翻页；PDF 上一页 / 下一页 |

## 本地开发与打包

### 桌面端

安装 Node.js 和 npm，然后在项目根目录执行：

```powershell
npm install            # 安装依赖
npm run typecheck      # TypeScript 类型检查
npm test               # 运行单元与集成测试
npm run build          # 构建 Electron 主进程和前端
npm start              # 构建并启动桌面端
```

只调试前端界面时，运行 `npm run dev:renderer`。已有构建产物时，可运行 `./scripts/launch.ps1` 启动；脚本会在产物缺失时自动构建。真实 Electron 冒烟测试可运行 `node tests/electron-smoke.mjs`，截图输出到 `test-artifacts/`。

> 如果 Windows PowerShell 的执行策略阻止运行 `npm` 或 `npx`，请改用 `npm.cmd` 和 `npx.cmd`。

### 安卓端

需要 Node.js、**JDK 21**，以及 Android Studio（安装 **Android SDK Platform 37** 和对应的 Build-Tools）。配置 `JAVA_HOME` 和 `ANDROID_HOME`（Windows 默认 SDK 路径为 `%LOCALAPPDATA%\Android\Sdk`）。应用最低支持 Android 8.0（API 26）。

在项目根目录执行：

```powershell
npm install
npm run build
npx cap sync android
Push-Location android
.\gradlew.bat assembleDebug
Pop-Location

# 也可以从项目根目录运行：
# .\android\gradlew.bat -p android assembleDebug
```

也可以用 `npm run cap:sync` 一步完成前端构建与同步。生成的调试安装包位于 `android/app/build/outputs/apk/debug/app-debug.apk`。在 macOS 或 Linux 上，将最后一步替换为 `cd android && ./gradlew assembleDebug`。

## 项目结构

```text
src/
  main/            Electron 主进程：本地导书、格式解析、书源解析与本地存储
  mobile/          Capacitor 适配层：Android 网络、存储与生命周期
  renderer/        React 界面：书架、阅读器、笔记与设置
  shared/          共享类型、常量、示例书与自定义书源解析
android/           Capacitor Android 工程
scripts/           启动脚本
tests/             自动化测试
```

桌面端的书架、进度、笔记和常规阅读设置保存在 Electron `userData` 目录的 `folio-state.json` 中，自定义书源单独保存在同级的 `custom-sources.json`（避免大书源列表拖慢常规设置读写），书籍数据保存在同级的 `books/` 目录。Android 端自定义书源独立存放在应用私有 `Directory.Data` 下的 `folio-sources/` 专用文件（分块写入并维护 `.bak` 备份），不写入 `Preferences`；浏览器预览（`npm run dev:renderer`）则将自定义书源持久化在 IndexedDB（`lumina-folio-custom-sources`）中，绝不使用 `Preferences` 或 `localStorage`（无 `indexedDB` 的测试环境下回退为内存存储）。

## 合规与免责声明

- 本软件仅为通用的电子书阅读与协议解析框架，不预装、不提供、不托管任何第三方在线书源，也不提供任何版权受限的书籍内容。
- 软件内置的示例书仅为公版作品或其节选。仓库中保留的部分历史书源适配代码默认处于停用状态，不会作为预装书源提供给用户。
- 用户自行导入的外部书源及文件，其内容、可用性、安全性和合法性由导入者自行判断。**用户须自行承担导入和使用外部书源的合规责任**，仅可访问公版内容、获得授权的内容或依法允许使用的内容，并遵守适用法律法规及相关服务条款。
- 本项目与用户自行导入的任何第三方书源均无隶属或合作关系。在线阅读缓存由用户设备按需生成，本项目不运营在线内容服务器。

## 开源协议

本项目代码基于 **MIT License** 开源，详见 [LICENSE](LICENSE)。第三方依赖和公版示例作品分别遵循其各自的许可或版权状态。
