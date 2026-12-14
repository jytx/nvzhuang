# 本地照片形象动画使用与验收指南

换装结果现在可以在 Android App 和 H5 中以本地 2.5D 方式呈现待机、眨眼、状态动作和真实嘴部区域口型，不新增付费数字人服务，也不会为动画功能把照片上传到新的第三方。

> **能力边界**：这是单张照片的局部网格动画，不是 Live2D、VRM 或真人视频。自动化门禁已经通过；5 张授权图片、15 分钟持续运行和听感同步仍必须在目标 Android 真机上完成发布前验收。

## 使用照片形象动画

1. 在换装流程中生成写真，并进入 AI 陪伴页面。
2. 页面加载照片后会在设备上运行一次人脸关键点检测。
3. 检测成功时，人物使用原照片的眼睛和嘴唇像素执行眨眼与口型；检测失败时只保留整体呼吸和摆动。
4. 开始语音后，`idle`、`listening`、`thinking`、`speaking` 状态会驱动不同动作。
5. Android 播放 AI 音频时，口型由 `AudioTrack` 的实际播放头位置驱动；结束、打断、错误或离页时立即归零。

开发构建会显示动作测试面板。无需连接后端或授权麦克风，即可使用“眨眼一次”“测试口型”“待机动作”和强度滑块检查渲染效果。生产构建不显示该面板。

## 了解运行模式

| 运行模式 | 触发条件 | 用户可见效果 |
| --- | --- | --- |
| 照片动作 · 本地关键点 | 照片加载、人脸检测和 Canvas 2D 均成功 | 真实嘴唇网格、局部眨眼、身体动作 |
| 照片动作 · 整体模式 | 未找到可信人脸、脸过小或关键点无效 | 原图保持完整，仅呼吸、摆动和头部动作 |
| 减少动态模式 | 系统启用 `prefers-reduced-motion` | 关闭非必要身体动作，保留口型 |
| 静态降级 | Canvas 2D 不可用或渲染器初始化失败 | 显示原始照片，不叠加固定坐标假嘴 |

页面诊断信息只包含运行模式、检测状态、画布尺寸和归一化框坐标，不包含照片 Data URL、PCM、模型密钥或对话正文。

## 数据如何流动

```mermaid
flowchart LR
  photo[换装结果照片] --> source[来源与大小校验]
  source --> detector[本地 MediaPipe 人脸检测]
  detector -->|成功| mesh[Canvas 眼睛/嘴部局部网格]
  detector -->|失败| motion[整体动作降级]
  state[通话状态] --> controller[单一动画帧控制器]
  preview[开发口型预览] --> controller
  audio[Android AudioTrack 播放头] --> level[25 ms 音量包络]
  level --> controller
  controller --> mesh
  controller --> motion
```

模型、WASM 和加载器固定打包在 `app/src/static/models/mediapipe/`。运行时不从 CDN 下载。照片来源只接受受控 Data URL、同源 HTTPS 或本机回环地址；非本机明文 HTTP、带用户名/密码的 URL 和第三方跨源 URL 会被拒绝。

## 处理播放口型

Android 原生层把 PCM 划分为约 25 ms 的窗口，记录每个窗口的 RMS、peak 和累计帧位置。独立监视线程读取 `AudioTrack.getPlaybackHeadPosition()`，最多每 40 ms 发送一次当前包络：

```json
{
  "type": "playback.level",
  "playbackId": "当前播放代次",
  "rms": 0.12,
  "peak": 0.46,
  "framePosition": 24000
}
```

前端只接受当前 `playbackId` 且字段完整、范围合法的事件。音量使用快速 attack 和较慢 release；120 ms 没有新事件时逐步闭嘴。H5 继续使用 Web Audio 实际调度的本地音量回调，并复用同一动作控制器。

## 诊断降级问题

| 状态或错误码 | 含义 | 建议操作 |
| --- | --- | --- |
| `avatar_detector_unavailable` | 本地模型、WASM 或检测器不可用 | 确认 H5 产物和 APK 中包含本地模型资源；整体动作仍可使用 |
| `avatar_face_not_found` | 未找到可信人脸 | 换用正脸更清晰、遮挡更少的照片 |
| `avatar_face_too_small` | 脸部有效像素不足 | 使用脸部占比更大的图片 |
| `avatar_landmarks_invalid` | 点数、坐标或嘴部结构不合法 | 丢弃该结果，不使用固定坐标嘴型 |
| `avatar_renderer_unavailable` | Canvas 2D 不可用 | 保留静态原图，检查 WebView 图形能力 |
| 口型在打断后短暂恢复 | 收到旧播放代次事件 | 当前实现会忽略旧 `playbackId`；检查原生和 H5 是否来自同一构建产物 |

## 验证修改

在仓库根目录使用项目锁定的 pnpm 主版本执行：

```powershell
Set-Location app
corepack pnpm@10.10.0 type-check
corepack pnpm@10.10.0 lint
corepack pnpm@10.10.0 test:run
corepack pnpm@10.10.0 build:h5

Set-Location ..\backend
go test ./...
go vet ./...

Set-Location ..\android
.\gradlew.bat --no-daemon testDebugUnitTest lintDebug assembleDebug
```

如果本机 `backend/manifest/config/config.yaml` 含真实配置，不要把它复制、打印或提交。测试应使用从 `config.example.yaml` 创建的隔离运行配置。

2026-12-01 的实现门禁结果：受版本控制的前端测试、类型检查、lint 和 H5 构建通过；后端测试和 vet 通过；Android 单测、lint 与 debug APK 组装通过。测试覆盖五种代表性构图的坐标回归、快速切图、后台恢复不重复动画循环、旧播放代次隔离和中断后音量归零。

## 执行真机发布验收

自动化测试不能替代照片观感、音画同步和持续运行检查。发布前在目标 Android WebView 设备上使用 5 张已获授权的测试图：正面半身、正面全身、脸偏左、脸偏右和脸部较小。

- [ ] 每张图加载后 5 秒内至少自然眨眼一次。
- [ ] 呼吸、摆动可见且没有逐帧抖动。
- [ ] 诊断眼睛框和嘴框落在真实位置。
- [ ] 测试口型连续运行 30 秒，无错位累积和彩色假嘴。
- [ ] 快速切图后不残留旧人物关键点。
- [ ] 检测失败只进入整体动作模式，并显示友好提示。
- [ ] 连续三次切后台再返回，没有双重动画循环。
- [ ] 连续运行 15 分钟，无明显内存持续增长、卡顿或崩溃。
- [ ] AI 播放时口型与听到的声音基本同步，快速打断后立即闭嘴且不恢复旧口型。

验收录屏或截图可能包含用户照片，不得提交到 Git；应存放在受控的测试记录位置。

## 实现证据与维护路径

| Evidence | Finding | Path |
| --- | --- | --- |
| `photoAvatarLandmarks.ts` 校验来源、代次、点数和坐标 | 检测在设备端完成，旧图片结果不能覆盖新图片 | 照片 → 来源校验 → 本地检测 → 归一化关键点 |
| `PhotoAvatarCanvas.vue` 使用原图局部三角网格 | 用户看到的是原嘴唇/眼睛像素变化，而不是固定 CSS 假嘴 | 关键点 → 网格 → Canvas 仿射绘制 → 静态降级 |
| `useAvatarMotionController.ts` 只有一个动画帧循环 | 后台、离页和销毁时可以统一取消资源 | 状态/预览/音量 → 插值动作 → `requestAnimationFrame` → `dispose()` |
| `NativeDuplexAudioBridge.java` 按播放头选择包络 | Android 口型跟随实际扬声器进度，而不是网络入队速度 | PCM → 25 ms 包络 → 播放头 → `playback.level` → 当前代次 |
| 相邻 Vitest 与 Android JUnit 测试 | 坐标、降级、资源释放和代次守卫可重复验证 | 修改 → 三端门禁 → debug APK → 真机验收 |

维护时优先保持检测、网格、动作控制器和语音播放相互独立。不要把图片分析或永久计时器重新堆入页面组件，也不要为检测失败增加固定百分比嘴型或自动切换到收费云服务。
