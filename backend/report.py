"""
Отчёт для автора: три оформления HUD и данные одного опроса в ZIP на рабочем столе.

Нужен тестерам, у которых нет консоли (в .exe нет окна для вывода --list):
нажал кнопку «Отчёт» внизу HUD — отправил получившийся архив.
"""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import platform
import struct
import subprocess
import sys
import threading
import time
import zipfile
import zlib
from ctypes import wintypes
from datetime import datetime
from functools import lru_cache
from pathlib import Path

from . import __version__
from .normalize import DEFAULT_RULES

WINDOW_TITLE = "PC HUD"
REPORT_THEMES = {"matrix": "matrix.png", "windows": "windows.png", "soviet": "soviet-light.png"}


# ── текст ──────────────────────────────────────────────────────────────

@lru_cache(maxsize=1)
def build_id() -> str:
    digest = hashlib.sha256()
    if getattr(sys, "frozen", False):
        with open(sys.executable, "rb") as exe:
            for block in iter(lambda: exe.read(1024 * 1024), b""):
                digest.update(block)
        return "exe-" + digest.hexdigest()[:16]
    root = Path(__file__).resolve().parents[1]
    files = [root / "run_hud.py", root / "config.example.json", *(root / "backend").rglob("*.py"),
             *(p for p in (root / "web").rglob("*") if p.is_file())]
    for path in sorted(files):
        digest.update(path.relative_to(root).as_posix().encode() + b"\0")
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return "src-" + digest.hexdigest()[:16]


def report_lines(snap, raw, theme, case) -> list[str]:
    lines = [
        f"PC HUD {__version__}",
        f"Сборка: {build_id()}",
        f"Активная тема: {theme}" + (f", корпус: {case}" if theme == "soviet" else ""),
        f"Windows: {platform.platform()}",
        f"Время: {time.strftime('%Y-%m-%d %H:%M:%S')}",
        f"Источник: {snap['source_display']} ({snap['source']}), RTSS: "
        f"{'запущен' if snap.get('rtss_running') else 'не запущен'}",
    ]
    if snap["warning"]:
        lines.append(f"Предупреждение: {snap['warning']}")

    found = snap["metrics"]
    expected = sorted({r.key for r in DEFAULT_RULES})
    # fps бывает только во время игры — его состояние уже видно по строке RTSS
    missing = [k for k in expected if k not in found and k != "fps"]
    lines += ["", "Не определились: " + (", ".join(missing) if missing else "всё найдено")]

    lines += ["", "Распознанные метрики:"]
    for key, m in found.items():
        lines.append(f"  {key:18} = {m['value']} {m['unit']:4}  <- [{m['sensor']}] {m['label']}")

    lines += ["", "Группы ядер:"]
    for g in snap.get("core_groups") or []:
        lines.append(f"  {g.get('name')} [{g.get('tag') or '-'}]: ядра {g.get('cores')}")
    sleeping = [c.get("id") for c in snap.get("cores", []) if c.get("sleep")]
    lines.append(f"  спят: {sleeping or 'нет'}")

    lines += ["", "Температуры планок ОЗУ (DIMM):"]
    for dimm in snap.get("dimms") or []:
        lines.append(f"  DIMM{dimm['slot']}: {dimm['temp']:g} °C")
    if not snap.get("dimms"):
        lines.append("  HUD не распознал ни одной температуры планки в этом опросе.")

    lines += ["", "Диски:"]
    for d in snap.get("drives") or []:
        lines.append(f"  {d.get('letter')} {d.get('kind')} {d.get('name')}")

    lines += ["", f"Все датчики ({len(raw)}):"]
    for r in raw:
        key = getattr(r, "key", "") or ""
        lines.append(f"  {key:>14} [{(r.kind or ''):6}] {r.value:>10} {r.unit:4} | {r.sensor} :: {r.label}")
    return lines


# ── скриншот своего окна (Win32, без сторонних библиотек) ───────────────

class _BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD), ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD),
    ]


def _find_own_window() -> int:
    user32 = ctypes.windll.user32
    pid = os.getpid()
    found = []
    proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def check(hwnd, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            buf = ctypes.create_unicode_buffer(64)
            user32.GetWindowTextW(hwnd, buf, 64)
            if buf.value == WINDOW_TITLE:
                found.append(hwnd)
                return False
        return True

    user32.EnumWindows(proc(check), 0)
    return found[0] if found else 0


def _gdi():
    """user32/gdi32 с явными типами: дескрипторы на x64 не влезают в int по умолчанию."""
    user32, gdi32 = ctypes.WinDLL("user32"), ctypes.WinDLL("gdi32")
    H = ctypes.c_void_p
    user32.GetDC.restype = H; user32.GetDC.argtypes = [H]
    user32.ReleaseDC.argtypes = [H, H]
    user32.GetClientRect.argtypes = [H, ctypes.POINTER(wintypes.RECT)]
    user32.PrintWindow.argtypes = [H, H, wintypes.UINT]
    gdi32.CreateCompatibleDC.restype = H; gdi32.CreateCompatibleDC.argtypes = [H]
    gdi32.CreateCompatibleBitmap.restype = H; gdi32.CreateCompatibleBitmap.argtypes = [H, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.restype = H; gdi32.SelectObject.argtypes = [H, H]
    gdi32.DeleteObject.argtypes = [H]
    gdi32.DeleteDC.argtypes = [H]
    gdi32.GetDIBits.argtypes = [H, H, wintypes.UINT, wintypes.UINT, ctypes.c_void_p,
                                ctypes.c_void_p, wintypes.UINT]
    return user32, gdi32


def capture_window_png() -> bytes | None:
    """PNG клиентской области окна HUD; None, если окно не нашлось."""
    user32, gdi32 = _gdi()
    hwnd = _find_own_window()
    if not hwnd:
        return None
    rect = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(rect))
    w, h = rect.right - rect.left, rect.bottom - rect.top
    if w <= 0 or h <= 0:
        return None

    hdc = user32.GetDC(hwnd)
    mem = gdi32.CreateCompatibleDC(hdc)
    bmp = gdi32.CreateCompatibleBitmap(hdc, w, h)
    old = gdi32.SelectObject(mem, bmp)
    try:
        # 1 = только клиентская часть, 2 = PW_RENDERFULLCONTENT (нужно для WebView2)
        if not user32.PrintWindow(hwnd, mem, 3):
            return None
        gdi32.SelectObject(mem, old)
        info = _BITMAPINFOHEADER()
        info.biSize = ctypes.sizeof(info)
        info.biWidth, info.biHeight = w, -h      # отрицательная высота: строки сверху вниз
        info.biPlanes, info.biBitCount = 1, 32
        pixels = ctypes.create_string_buffer(w * h * 4)
        if gdi32.GetDIBits(mem, bmp, 0, h, pixels, ctypes.byref(info), 0) != h:
            return None
    finally:
        gdi32.SelectObject(mem, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mem)
        user32.ReleaseDC(hwnd, hdc)
    return _png_from_bgra(pixels.raw, w, h)


def _png_from_bgra(data: bytes, w: int, h: int) -> bytes:
    # BGRA → RGB, к каждой строке байт фильтра 0
    rows = bytearray()
    stride = w * 4
    for y in range(h):
        row = data[y * stride:(y + 1) * stride]
        rgb = bytearray(w * 3)
        rgb[0::3], rgb[1::3], rgb[2::3] = row[2::4], row[1::4], row[0::4]
        rows += b"\x00" + rgb

    def chunk(tag: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body))

    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(bytes(rows), 6))
            + chunk(b"IEND", b""))


# ── куда сохранить ──────────────────────────────────────────────────────

def _desktop() -> Path:
    """Рабочий стол с учётом переноса в OneDrive; если не вышло — домашняя папка."""
    try:
        guid = (ctypes.c_ubyte * 16).from_buffer_copy(
            bytes.fromhex("3ACCBFB42CDB4C42B0297FE99A87C641"))  # FOLDERID_Desktop
        path = ctypes.c_wchar_p()
        if ctypes.windll.shell32.SHGetKnownFolderPath(guid, 0, None, ctypes.byref(path)) == 0:
            result = Path(path.value)
            ctypes.windll.ole32.CoTaskMemFree(path)
            if result.is_dir():
                return result
    except (OSError, AttributeError, ValueError):
        pass
    return Path.home()


def _theme_png(window, theme, snap, settings, fullscreen) -> bytes | None:
    ready = threading.Event()
    result = []

    def finished(value):
        result.append(value)
        ready.set()

    args = json.dumps([theme, snap, settings, fullscreen], allow_nan=False)
    window.evaluate_js(f"showReportTheme(...{args}).catch(() => false)", callback=finished)
    if ready.wait(10) and result[0] is True:
        return capture_window_png()
    return None


def save_report(window, snap, raw, config, fullscreen) -> dict:
    """Сохраняет диагностику и доступные снимки даже при сбое съёмки отдельной темы."""
    try:
        themes = config.get("themes", {})
        lines = report_lines(snap, raw, config.get("theme"), themes.get("soviet", {}).get("case", "modules"))
        pictures = {}
        lines += ["", "Снимки оформления:"]
        try:
            for theme, filename in REPORT_THEMES.items():
                try:
                    png = _theme_png(window, theme, snap, themes.get(theme, {}), fullscreen)
                    if not png:
                        raise RuntimeError("окно или изображение недоступно")
                    pictures[filename] = png
                    lines.append(f"  {filename}: сохранён")
                except Exception as e:
                    lines.append(f"  {filename}: ошибка — {e}")
        finally:
            if window:
                try:
                    window.evaluate_js("document.getElementById('report-preview')?.remove(); true")
                except Exception:
                    lines.append("  Окно закрылось или перестало отвечать во время съёмки.")
        name = f"PC-HUD-report-{datetime.now():%Y%m%d-%H%M%S-%f}.zip"
        target = _desktop() / name
        with zipfile.ZipFile(target, "x", zipfile.ZIP_DEFLATED) as z:
            z.writestr("report.txt", ("\n".join(lines) + "\n").encode("utf-8-sig"))
            for filename, png in pictures.items():
                z.writestr(filename, png, compress_type=zipfile.ZIP_STORED)
        try:
            subprocess.Popen(f'explorer /select,"{target}"')
        except OSError:
            pass
        return {"ok": True, "path": str(target), "screenshot": bool(pictures), "screenshots": len(pictures)}
    except Exception as e:  # отчёт не должен ронять HUD
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
