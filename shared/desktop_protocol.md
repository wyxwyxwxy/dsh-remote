# DSH Remote 桌面远控协议 v2

## 传输

- 控制信令：WebSocket **文本**消息（JSON 信封）
- 屏幕画面：WebSocket **二进制**帧（避免 base64 开销）

## 二进制帧格式（agent → controller → 浏览器 Image）

```
字节偏移  长度   含义
0         1      魔数 0x01（表示视频帧）
1-2       2      画面宽度 uint16（大端）
3-4       2      画面高度 uint16（大端）
5         1      JPEG 质量 uint8（用于统计）
6..N      N-6     JPEG 字节数据
```

浏览器端：`new Blob([frame.subarray(6)], {type:'image/jpeg'})` → `URL.createObjectURL` → `<img>` / canvas。

## 文本消息信封

```jsonc
{
  "v": 2,
  "id": "唯一ID",
  "type": "hello | cmd | result | event | ping | pong | error",
  "role": "agent | controller | server",
  "payload": {},
  "ts": 1710000000000
}
```

## 命令集（controller → agent，type=cmd）

| method | params | 说明 |
| --- | --- | --- |
| `screen.config` | `{quality, fps, scale, mode}` | 设置画质(40-85)/帧率(5-30)/缩放(0.5-1)/模式(adaptive\|quality\|smooth) |
| `screen.screenshot` | `{}` | 请求立即回传一帧 |
| `input.move` | `{x, y}` | 移动鼠标（绝对坐标，基于帧分辨率） |
| `input.click` | `{x, y, button, double}` | 点击（button: left/right/middle） |
| `input.down` | `{x, y, button}` | 按下鼠标 |
| `input.up` | `{x, y, button}` | 抬起鼠标 |
| `input.scroll` | `{x, y, delta}` | 滚轮（delta 为正向下） |
| `input.key` | `{keys, action}` | 组合键（keys 如 "ctrl,shift,a"，action: tap/down/up） |
| `input.type` | `{text}` | 输入文本（剪贴板粘贴方式，支持中文） |
| `clipboard.get` | `{}` | 读取被控端剪贴板 |
| `clipboard.set` | `{text}` | 写入被控端剪贴板 |
| `file.list` | `{path}` | 列出目录 |
| `file.download` | `{path}` | 下载文件（分片 base64） |
| `agent.info` | `{}` | 系统信息、分辨率、Agent 版本 |

## 结果（agent → controller，type=result）

```jsonc
{ "replyTo": "对应cmd的id", "ok": true, "data": {} }
```

## 事件（agent → controller，type=event）

- `{"event":"info","data":{"screen":{"w":1920,"h":1080},"os":"Windows 11","version":"0.1.0"}}`
- `{"event":"perf","data":{"fps":24,"quality":70,"rtt":45,"scale":1.0}}`
- `{"event":"clipboard","data":{"text":"..."}}`
