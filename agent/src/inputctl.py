"""系统级键鼠注入与剪贴板。Windows 用 pyautogui + pyperclip。"""
import time
import threading

import pyautogui

pyautogui.FAILSAFE = False  # 允许鼠标移动到屏幕角落（远控需要）
pyautogui.PAUSE = 0.0

try:
    import pyperclip
    _HAS_CLIPBOARD = True
except Exception:
    _HAS_CLIPBOARD = False


class InputController:
    def __init__(self, screen_w: int, screen_h: int):
        self.screen_w = screen_w
        self.screen_h = screen_h
        self._lock = threading.Lock()

    def _clamp(self, x, y):
        return (
            max(0, min(self.screen_w - 1, int(x))),
            max(0, min(self.screen_h - 1, int(y))),
        )

    def move(self, x, y):
        x, y = self._clamp(x, y)
        with self._lock:
            pyautogui.moveTo(x, y, duration=0)

    def click(self, x, y, button="left", double=False):
        x, y = self._clamp(x, y)
        with self._lock:
            pyautogui.moveTo(x, y, duration=0)
            if double:
                pyautogui.doubleClick(x, y, button=button, interval=0.08)
            else:
                pyautogui.click(x, y, button=button)

    def down(self, x, y, button="left"):
        x, y = self._clamp(x, y)
        with self._lock:
            pyautogui.moveTo(x, y, duration=0)
            pyautogui.mouseDown(button=button)

    def up(self, x, y, button="left"):
        x, y = self._clamp(x, y)
        with self._lock:
            pyautogui.moveTo(x, y, duration=0)
            pyautogui.mouseUp(button=button)

    def scroll(self, x, y, delta):
        x, y = self._clamp(x, y)
        with self._lock:
            pyautogui.moveTo(x, y, duration=0)
            # delta>0 向下滚动
            amount = int(delta) // 100
            if amount == 0:
                amount = 1 if delta > 0 else -1
            pyautogui.scroll(-amount)  # pyautogui: 正值向上

    def key(self, keys: str, action: str = "tap"):
        """keys 逗号分隔，如 'ctrl,shift,a' 或 'enter'。"""
        parts = [k.strip() for k in keys.split(",") if k.strip()]
        if not parts:
            return
        with self._lock:
            if action == "down":
                for k in parts:
                    pyautogui.keyDown(k)
            elif action == "up":
                for k in reversed(parts):
                    pyautogui.keyUp(k)
            else:
                if len(parts) == 1:
                    pyautogui.press(parts[0])
                else:
                    pyautogui.hotkey(*parts)

    def type_text(self, text: str):
        """用剪贴板粘贴方式输入，支持中文与特殊字符。"""
        with self._lock:
            if _HAS_CLIPBOARD:
                old = None
                try:
                    old = pyperclip.paste()
                except Exception:
                    pass
                try:
                    pyperclip.copy(text)
                    pyautogui.hotkey("ctrl", "v")
                    time.sleep(0.12)
                finally:
                    if old is not None:
                        try:
                            pyperclip.copy(old)
                        except Exception:
                            pass
            else:
                pyautogui.write(text, interval=0.01)

    def clipboard_get(self) -> str:
        if not _HAS_CLIPBOARD:
            return ""
        try:
            return pyperclip.paste()
        except Exception:
            return ""

    def clipboard_set(self, text: str):
        if _HAS_CLIPBOARD:
            try:
                pyperclip.copy(text)
            except Exception:
                pass
