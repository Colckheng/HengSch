# Android APK 构建记录

日期：2026-12-21

## 构建结果

- 工程：`v1.1.0-an`
- 命令：`npm run sync-shared`，`android/gradlew.bat app:assembleRelease --no-daemon`
- Gradle：`BUILD SUCCESSFUL`，424 个任务中 88 个执行，336 个复用缓存。
- APK：`v1.1.0-an/android/app/build/outputs/apk/release/app-release.apk`
- 大小：60,336,956 bytes（57.54 MiB）
- SHA-256：`36A1DBFB660C7108E13B452939A0D4E403082F24DE2830CF89E9A7BAB7A78721`
- 包名：`com.hengsch.todo`
- 版本：`1.1.0`，versionCode `1`
- `apksigner verify` 通过 v1、v2 签名校验。

本包使用项目内置 debug keystore，适合本地安装和真机验收。它不是用于应用商店发布的正式签名包。真实 Android 设备安装与交互验收仍待执行。
