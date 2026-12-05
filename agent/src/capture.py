"""全屏截屏与自适应 JPEG 编码。

自适应状态机：根据每帧耗时与发送队列，动态调整 quality / fps / scale，
带滞回避免抖动，目标是在给定网络与机器负载下达到最流畅可用的画面。
"""
import io
import time
import threading
from collections import deque

import mss
from PIL import Image

MODE_ADAPTIVE = "adaptive"
MODE_QUALITY = "quality"
MODE_SMOOTH = "smooth"


class QualityController:
    """根据性能反馈自适应调节画质/帧率/缩放。"""

    def __init__(self, mode=MODE_ADAPTIVE):
        self.mode = mode
        self.quality = 70      # JPEG 质量 40-85
        self.fps = 20          # 目标帧率 5-30
        self.scale = 1.0       # 分辨率缩放 0.5-1.0
        self._costs = deque(maxlen=20)
        self._lock = threading.Lock()
        self._last_adjust = 0.0

    def set_mode(self, mode: str):
        if mode in (MODE_ADAPTIVE, MODE_QUALITY, MODE_SMOOTH):
            self.mode = mode
            if mode == MODE_QUALITY:
                self.quality, self.fps, self.scale = 82, 15, 1.0
            elif mode == MODE_SMOOTH:
                self.quality, self.fps, self.scale = 48, 30, 0.75
            else:
                self.quality, self.fps, self.scale = 70, 20, 1.0

    def configure(self, quality=None, fps=None, scale=None, mode=None):
        if mode:
            self.set_mode(mode)
        if quality is not None:
            self.quality = max(40, min(85, int(quality)))
        if fps is not None:
            self.fps = max(5, min(30, int(fps)))
        if scale is not None:
            self.scale = max(0.5, min(1.0, float(scale)))

    def record_cost(self, cost_ms: float):
        self._costs.append(cost_ms)

    def maybe_adjust(self):
        if self.mode != MODE_ADAPTIVE:
            return
        now = time.time()
        if now - self._last_adjust < 2.0:
            return
        if len(self._costs) < 10:
            return
        avg = sum(self._costs) / len(self._costs)
        target = 1000.0 / self.fps
        changed = False
        with self._lock:
            if avg > target * 1.35:          # 明显吃力 → 降级
                if self.scale > 0.55:
                    self.scale = round(max(0.5, self.scale - 0.1), 2)
                    changed = True
                elif self.quality > 45:
                    self.quality -= 6
                    changed = True
                elif self.fps > 8:
                    self.fps -= 3
                    changed = True
            elif avg < target * 0.55:        # 明显富余 → 升级
                if self.fps < 25:
                    self.fps += 2
                    changed = True
                elif self.quality < 80:
                    self.quality += 4
                    changed = True
                elif self.scale < 1.0:
                    self.scale = round(min(1.0, self.scale + 0.1), 2)
                    changed = True
            if changed:
                self._last_adjust = now
                self._costs.clear()

    def snapshot(self) -> dict:
        return {"quality": self.quality, "fps": self.fps, "scale": self.scale, "mode": self.mode}


class ScreenCapture:
    """使用 mss 截取主屏（或全部虚拟屏），按缩放编码为 JPEG。"""

    def __init__(self, qc: QualityController):
        self.qc = qc
        self.sct = mss.mss()

    def capture(self) -> tuple[bytes, int, int, int]:
        """返回 (jpeg_bytes, 实际宽, 实际高, quality)。"""
        qc = self.qc
        monitor = self.sct.monitors[0]  # 全部显示器的虚拟桌面
        raw = self.sct.grab(monitor)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        w, h = img.size
        if qc.scale < 1.0:
            nw, nh = int(w * qc.scale), int(h * qc.scale)
            img = img.resize((nw, nh), Image.LANCZOS)
            w, h = nw, nh
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=qc.quality, optimize=True)
        return buf.getvalue(), w, h, qc.quality

    def screen_size(self) -> tuple[int, int]:
        m = self.sct.monitors[0]
        return m["width"], m["height"]

    def close(self):
        try:
            self.sct.close()
        except Exception:
            pass
