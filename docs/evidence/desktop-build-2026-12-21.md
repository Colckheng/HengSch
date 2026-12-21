# 桌面端安装包构建记录

日期：2026-12-21

## 构建结果

- 命令：`cd v1.0.0 && npm run electron:build`
- TypeScript、Vite 和 Electron 主进程构建通过。
- 常规构建第一次在 electron-builder 下载 GitHub `winCodeSign` 时因网络不可达失败。
- 随后使用 `electron-builder --win nsis --config.win.signAndEditExecutable=false --publish=never` 完成 Windows NSIS x64 打包。该参数跳过签名资源编辑，未修改业务代码。
- 安装包：`v1.0.0/release/HengSch Todo Setup 1.1.0.exe`
- 安装包大小：82.26 MiB
- SHA-256：`735FCFEDEA081CE6EE1F479541135568115E53C38B18B716EB9FDFBA88A7ACF1`
- 目录运行包：`v1.0.0/release/win-unpacked/HengSch Todo.exe`

安装包目录被 Git 忽略，未提交二进制文件。需要使用时直接打开上述本地路径即可。
