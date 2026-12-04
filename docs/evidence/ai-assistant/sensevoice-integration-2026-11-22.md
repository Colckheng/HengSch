# 第七阶段 SenseVoiceSmall 集成

## 设置与许可

- AI 设置新增识别引擎选项。旧配置及新安装默认 Whisper，SenseVoice 快速模式由用户显式切换，选择存本机。桌面构建已通过。
- 已取得并校验尖峰测试所用的 Windows x64 sherpa-onnx v2.0.1、SenseVoiceSmall INT8 权重与词表。Whisper 模型仍沿用安装后按需下载策略。
- 设置页「关于语音模型与致谢」与安装包第三方声明已补上 SenseVoiceSmall、Alibaba Group / FunAudioLLM、转换者及来源，依据 [FunASR 模型许可 v1.1 §2.2](https://github.com/modelscope/FunASR/blob/58830eca4012644aac0c3218c3ccc7d98f003fda/MODEL_LICENSE)。
- 固定的 [ONNX 权重与词表](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07) 的打包再分发范围仍待确认。相同版本与哈希的[上游问题 #3715](https://github.com/modelscope/FunASR/issues/3715)尚未关闭。带权重包用于本地验收，常规发行包维持 Whisper 安装策略。
- 隔离 Electron 设置测试已验证默认 Whisper、切到就绪的 SenseVoice 并落盘、切回 Whisper、拒绝无效引擎，以及显示致谢。桌面单测 87/87，原有 `ai:smoke` 通过。

## 真人中文待办 A/B

使用 [MagicHub 真人朗读提醒样本](https://magichub.com/datasets/mandarin-chinese-scripted-speech-corpus-daily-use-sentence-command-and-query-sms/)，6.059 秒，16 kHz 单声道 PCM16。原始录音只用于本地评估。两引擎走当前桌面应用 IPC，各热身 1 次、正式 5 次，顺序交替，每次启动新的识别进程。墙钟包含 IPC、模型加载及识别退出，不包含引擎选择与资产校验。

参考文本为「提醒他明天早上差五分九点聚会」。

| 引擎 | 中位数（最小–最大） | 五轮一致转写 | 字符差异 |
|---|---|---|---|
| Whisper | 6.164 秒（5.990–6.769 秒） | 提醒他明天早上差5分9點聚會 | 4/14，数字写法两处，简繁两处 |
| SenseVoice | 1.995 秒（1.905–2.083 秒） | 提醒他，明天早上差5分9点聚会。 | 2/14，均为数字写法 |

字符差异已去标点与空白。按数字写法及简繁等价处理，本句的人物指代、时间和动作均未发现识别错误，SenseVoice 墙钟提速 3.09 倍。此前尖峰的「开放／开饭」分歧和英文「gold／code」误词仍保留在[尖峰记录](b3-sensevoice-spike-2026-10-30.md)。本轮只有一条真人待办录音，多说话人、口音、噪声和专名的准确率验收跳过，待取得更多录音。Whisper 继续作为默认引擎。

详细数据见[逐轮结果](sensevoice-real-audio-2026-11-22.json)和[样本清单](sensevoice-real-audio-manifest.json)。首次运行发现 SenseVoice 的进程超时参数要求整数，修正后该录音两套引擎均跑完 6 轮。

## 本地打包体积

用同一桌面构建与 Electron 30.5.1 生成两份 Windows x64 未签名目录包。只在本地验收包加入 SenseVoice 权重、词表、运行时和许可。

| 项目 | 字节 | MiB |
|---|---:|---:|
| 常规目录包 | 293,217,266 | 279.63 |
| SenseVoice 本地目录包 | 553,783,838 | 528.13 |
| 目录包净增 | 260,566,572 | 248.50 |
| 其中 INT8 模型和词表 | 239,549,735 | 228.45 |
| 其中离线 CLI 和 ONNX Runtime DLL | 20,667,904 | 19.71 |
| 其中上游许可和声明 | 348,933 | 0.33 |

已在产物内核对固定权重与词表的 SHA-256，并检查 FunASR v1.1、sherpa-onnx Apache-2.0 文本及该版 ONNX Runtime 的 MIT 文本和第三方声明。常规包无 SenseVoice 资产，Whisper 模型维持按需下载。

两份未签名 NSIS 安装包也均成功生成。常规包为 86,262,321 B（82.27 MiB），本地 SenseVoice 包为 245,292,766 B（233.93 MiB），净增 159,030,445 B（151.66 MiB）。从目录包直接运行随包的 sherpa-onnx CLI，再次正确转写本轮真人录音。未执行安装向导或发布带模型的安装包。

从桌面 workspace 运行 `npm run electron:build:sensevoice-local` 可生成本地验收包。普通发行走 `npm run electron:build`。构建、lint、87 项桌面单测、AI smoke、隔离设置切换与双引擎识别均通过。发布型再分发核对仍为待上游澄清。
