# Enjo Music

Enjo Music 是一款面向桌面使用的音乐播放器，提供在线曲库检索、本地音乐管理、歌词显示和播放列表等功能。当前桌面端使用 Vue 3、TypeScript、Vite、Tauri 2 与 Rust 构建，开发和验证以 Windows 为主。

在线音乐搜索和播放需要在设置中导入可用的音源脚本。新建配置默认没有启用音源。你也可以扫描自己的本地音乐目录，管理和播放本地文件。

## 项目缘起

本项目由 [LX Music Desktop](https://github.com/lyswhut/lx-music-desktop) 开源项目衍生。早期工程采用 Electron 桌面容器，Enjo Music 在保留部分曲库适配代码、歌词工具和数据兼容能力的基础上，逐步将桌面运行时迁移到 Tauri 2，并以 Rust 承担数据库、文件、下载和系统窗口等桌面功能。

Enjo Music 是社区衍生项目，与 LX Music Desktop 上游发行版相互独立。项目不附带音乐文件或平台账号。曲库接口可能发生变化，在线功能取决于当前可用的音源脚本和网络环境。

## 功能概览

- 搜索歌曲、歌手和专辑，并管理播放队列、试听列表、收藏和自建歌单。
- 浏览发现歌单和排行榜。歌单页面包含酷我、酷狗、QQ 音乐、网易云音乐和咪咕音乐等入口。
- 扫描本地音乐目录，查看最近收听记录和听歌统计。
- 显示桌面歌词，支持歌词、律动和列表等视图，以及歌词翻译、罗马音和样式设置。
- 下载歌曲并管理下载任务。实际可下载内容由已配置的音源决定。
- 通过托盘菜单和快捷键控制播放，设置自动备份，并可启用 OpenAPI（开放应用程序编程接口）供本机工具连接。
- 在经典界面和液态玻璃界面之间切换，并配置明暗主题与外观。

仓库保留酷我、酷狗、QQ 音乐、网易云音乐、咪咕音乐和百度音乐等曲库适配模块。它们不代表这些平台官方授权，也不保证接口持续可用。添加音源脚本前，请确认来源可信并遵守所在地法律和平台规则。

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/readme/recommend-dark.png" alt="深色主题的猜你喜欢与播放列表" width="100%">
      <br><sub>猜你喜欢与播放列表</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/readme/discover-playlists.png" alt="发现歌单页面" width="100%">
      <br><sub>发现歌单</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/readme/source-settings.png" alt="音源设置页面" width="100%">
      <br><sub>音源设置</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/readme/my-collection.png" alt="我的收藏页面" width="100%">
      <br><sub>我的收藏</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/readme/desktop-lyric-info.png" alt="桌面歌词的歌曲信息和歌词视图" width="100%">
      <br><sub>桌面歌词与歌曲信息</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/readme/desktop-lyric-rhythm.png" alt="桌面歌词律动视图" width="100%">
      <br><sub>桌面歌词律动视图</sub>
    </td>
  </tr>
</table>

图片按每行两张展示。点击图片可以查看原尺寸。截图来自不同页面和外观状态，实际歌单内容与在线曲库可用性会随本地数据和音源配置变化。

## 技术与目录

- `src/` 存放 Vue 界面、播放逻辑、歌词、状态管理和 Tauri 调用封装。
- `src-tauri/` 存放 Rust 后端、数据库、下载器、系统窗口和 Tauri 权限配置。
- `vendor/musicSdk/` 与 `vendor/common/` 存放保留的曲库适配和歌词工具代码。
- `public/` 存放随前端直接发布的静态资源。
- `docs/images/readme/` 存放本 README 使用的界面截图。
- `index.html`、`lyric.html` 和 `tray-menu.html` 分别是主窗口、桌面歌词和托盘菜单入口。

## 开发与构建

需要 Node.js、Rust、Windows C++ 构建工具和 WebView2 运行时。Node.js 依赖与 Rust 依赖分别由根目录的 `package-lock.json` 和 `src-tauri/Cargo.lock` 锁定。

```powershell
# 安装 package-lock.json 中锁定的前端依赖
npm ci

# 只启动 Vite 前端开发服务，默认端口为 1420
npm run dev

# 启动 Tauri 桌面开发程序，并自动运行前端服务
npm run tauri -- dev

# 执行 Vue 与 TypeScript 类型检查并构建前端生产文件到 dist/
npm run build

# 构建 Windows NSIS 安装包
npm run tauri -- build --bundles nsis
```

`npm` 是 Node.js 包管理器，`ci` 根据锁文件安装依赖。命令中的 `--` 把后续参数传给 Tauri 命令。NSIS 是 Nullsoft Scriptable Install System，用于制作 Windows 安装程序。Tauri 打包结果默认位于 `src-tauri/target/release/bundle/nsis/`。

独立构建请使用新的输出目录并保留已有安装包。发布前应核对前端包、Tauri 配置、Rust 包和锁文件中的版本号。

## 许可

本仓库主许可见 [LICENSE](LICENSE)。第三方依赖和保留的上游代码许可见 [`licenses/`](licenses/) 目录。使用、修改或再发布时，请一并遵守对应的上游许可与署名要求。
