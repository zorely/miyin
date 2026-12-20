根目录同时提供无后缀的 `NOTICE`（Apache-2.0 标准文件名）与本文件 `NOTICE.md`，二者内容一致；分发时请保留 `NOTICE`。

本文件列出响投开源构建的应用许可、开源发行说明与第三方组件声明。

响投（XiangTou）Copyright 2026

应用版本：1.9.2（versionCode 192）

# 开源发行说明

本仓库是响投的 Apache-2.0 源代码发行。应用显示名称为「响投」，开源构建使用独立包名 `com.shengqiong.glow.oss`。本仓库提供业务代码、AirPlay 2 协议实现、资源与本地构建脚本，允许在 Apache License 2.0 下使用、修改和再分发。

本开源构建不启用安装包签名、包名或调试状态校验；修改、重新签名或重新打包的版本由分发者自行负责。第三方组件仍按各自许可证授权。

# 应用许可

响投自有代码以 Apache License 2.0 发布，完整文本见根目录 `LICENSE`。你可以在遵守该许可证的前提下使用、复制、修改、合并、发布、分发、再许可和销售本软件，但必须保留版权声明、LICENSE 与 NOTICE 中的第三方声明。

「响投」名称、应用图标和作者身份标识不属于 Apache License 2.0 的商标或品牌授权范围；分发修改版时请使用不同的应用名称和图标。

# 说明

- 除下方列明的第三方组件外，应用业务层、UI、设备发现、音频管线、声音光晕发布器均在本工程内实现。
- AirPlay 2 会话、配对、加密与音频打包代码位于 `app/src/main/java/com/shengqiong/glow/airplay/`，按本应用的会话模型组织，不再以 `third_party` 目录或外部工程形式引用。
- MRP 消息编码与发送编排为本工程独立实现，只保留 HomePod 兼容所需的协议字段、消息类型与字节行为。
- Kotlin 标准库（`tools/lib/kotlin-stdlib.jar`）使用 Apache License 2.0，版权归 JetBrains s.r.o.。
- Shizuku API（`tools/lib/shizuku/`）使用 Apache License 2.0，版权归 RikkaApps。`shizuku-annotation.jar` 中包含的 AndroidX Annotation 同样使用 Apache License 2.0；该注解包仅用于编译，不进入 APK。

- 本工程的应用图标与设备图标为项目自有的图形资源（矢量 XML 与 PNG/WebP），不使用 Apple 官方产品照片、Apple 标志或经 Apple 授权的产品图片；HomePod 名称仅用于说明兼容设备。图标文件的版权随本仓库按 Apache License 2.0 分发，但不授予「响投 / XiangTou」商标或品牌许可；修改版请使用不同的应用名称和图标。
- Apple、HomePod、AirPlay 是 Apple Inc. 的商标。本工程仅在说明兼容性时使用这些名称，不代表 Apple 授权、赞助或认可本项目。
- 界面字体使用 **Noto Sans SC**（`res/font/noto_sans_sc_regular.otf`、`res/font/noto_sans_sc_bold.otf`）。
  - 版权：© 2014-2021 Adobe (http://www.adobe.com/)；Noto 是 Google Inc. 的商标。
  - 许可证：SIL Open Font License 1.1，完整文本见 `licenses/NotoSansSC-OFL.txt`。
  - 来源：https://github.com/notofonts/noto-cjk
  - 本工程仅对字体做子集化，未修改字形设计；子集字体同样按 SIL OFL 1.1 分发。

## 下游修改版署名要求

根据 Apache License 2.0 第 4 条对 `NOTICE` 的保留要求，分发修改版时请保留以下声明，放在 README、关于页面或发行说明中：

> 本项目基于响投（XiangTou）源代码，非响投官方版本，不代表响投作者认可或背书。

修改版请使用不同的应用名称和图标。名称、图标和品牌使用边界见 `TRADEMARK.md`。


## AndroidLiquidGlassView

本应用的液态玻璃渲染核心来自 **QmDeve/AndroidLiquidGlassView**：

- 项目：https://github.com/QmDeve/AndroidLiquidGlassView
- 作者：Donny Yang / QmDeve
- 许可证：MIT License
- 使用范围：`app/src/main/java/com/shengqiong/glow/glass/` 下的 `Config`、`LiquidGlass`、`LiquidGlassImpl`、`Impl`，以及 `app/src/main/res/raw/liquidglass_effect.agsl`。
- 为适配本工程的纯 Java / 无 Gradle 构建，已移除 AndroidX annotation 依赖并调整包名；AGSL 折射与 RenderNode 渲染逻辑保留。

MIT License

Copyright (c) 2025-2026 Donny Yang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## pyatv

本应用的 AirPlay 2 配对、HAP、SRP、加密 RTSP 与 RAOP 会话流程参考 **pyatv** 的公开实现：

- 项目：https://github.com/postlund/pyatv
- 作者：Pierre Ståhl
- 许可证：MIT License
- 使用范围：`HapSession.kt`、`AirPlayPairing.kt`、`RtspChannel.kt`、`SrpClient.kt`，以及 `AirPlaySession.kt`、`AudioRtp.kt` 中的配对、加密与音频会话流程。
- 本工程以 Kotlin 重写并接入自有会话模型，未在 APK 中打包 pyatv 运行时。

MIT License

Copyright (c) 2020 Pierre Ståhl

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.


## Apple ALAC

本应用的 ALAC 压缩编码器来自 **Apple Inc. 开源的 ALAC 参考实现**：

- 项目：https://github.com/macosforge/alac
- 版权：Copyright (c) 2011 Apple Inc.
- 许可证：Apache License 2.0，完整文本见根目录 `LICENSE`；版权归 Apple Inc.， attribution 见本文件。本工程未使用 Apple 旧版许可证许可的文件。
- 使用范围：`app/src/main/cpp/alac/` 与 `app/src/main/cpp/alac_jni.cpp`，编译为 `libalac.so` 后随 APK 分发。
- 本工程仅使用编码器相关文件，未修改算法；JNI 封装用于把 352 帧立体声 PCM 编码为 ALAC 帧。

## LLVM libc++

本应用的 `libalac.so` 使用 NDK 的 `-static-libstdc++` 静态链接了 **LLVM libc++**：

- 组件：LLVM libc++（LLVM Project）
- 版权：Copyright (c) The LLVM Project contributors
- 许可证：Apache License 2.0 WITH LLVM-exception
- 完整文本与 LLVM 例外条款：`licenses/LLVM-libc++-LICENSE.txt`
- 说明：该库仅作为 `libalac.so` 的 C++ 运行时被静态链接，不修改其源代码。
