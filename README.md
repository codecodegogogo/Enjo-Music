# Enjo Music

Windows 桌面音乐播放器，使用 Vue 3、Vite、Tauri 2 和 Rust。应用从仓库根目录开发、测试和打包。

## 项目结构

- `src/` 包含主界面、桌面歌词、托盘菜单、播放逻辑和平台适配层。
- `src-tauri/` 包含 Rust 后端、窗口配置、权限声明和应用图标。
- `vendor/musicSdk/` 与 `vendor/common/` 保留在线音源和歌词工具。修改路径时同步检查 Vite 的模块映射。
- `public/` 存放直接发布的静态资源。
- `index.html`、`lyric.html`、`tray-menu.html` 分别是主窗口、桌面歌词和托盘菜单入口。

## 开发和构建

使用已有的 Node.js、Rust、Windows C++ 构建工具及 WebView2。依赖版本由根目录的 package-lock.json 和 src-tauri/Cargo.lock 锁定。

- `npm run dev` 启动前端开发服务，默认使用 1420 端口。npm 是 Node.js 包管理器，run 用来执行项目脚本。
- `npm run tauri -- dev` 启动桌面开发窗口。双横线将后续参数传给 Tauri，启动前请确认端口空闲。
- `npm run build` 依次进行 Vue 类型检查和前端生产构建，默认输出到 dist。
- `npm run tauri -- build --bundles nsis` 构建桌面程序，bundles 选择安装包格式，NSIS 是 Windows 安装程序制作工具。默认输出到 src-tauri/target/release/bundle/nsis。

独立构建使用新的输出目录，保留已有安装包。发版时核对前端包、Tauri 配置、Rust 包和两个锁文件中的应用版本。

原项目许可与第三方许可见 LICENSE 和 licenses 目录。
