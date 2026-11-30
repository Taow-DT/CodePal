"""Native folder picker via Windows shell API (standard library only).

Uses SHBrowseForFolderW — reliable across Windows versions, no tkinter or
third-party dependency needed.
"""
from __future__ import annotations

import sys
from typing import Optional


def pick_folder(title: str = "选择文件夹", initial: str = "") -> Optional[str]:
    """Open a native folder-selection dialog; return chosen path or None.

    Runs synchronously and blocks until the user picks a folder or cancels.
    Returns None on non-Windows or on error.
    """
    if not sys.platform.startswith("win"):
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class BROWSEINFO(ctypes.Structure):
            _fields_ = [
                ("hwndOwner", wintypes.HWND),
                ("pidlRoot", ctypes.c_void_p),
                ("pszDisplayName", ctypes.c_wchar_p),
                ("lpszTitle", ctypes.c_wchar_p),
                ("ulFlags", wintypes.UINT),
                ("lpfn", ctypes.c_void_p),
                ("lParam", wintypes.LPARAM),
                ("iImage", ctypes.c_int),
            ]

        BIF_RETURNONLYFSDIRS = 0x00000001
        BIF_NEWDIALOGSTYLE = 0x00000040
        BIF_EDITBOX = 0x00000010

        shell32 = ctypes.windll.shell32
        ole32 = ctypes.windll.ole32
        ole32.CoInitialize(None)
        try:
            display = ctypes.create_unicode_buffer(260)
            display_ptr = ctypes.cast(display, ctypes.c_wchar_p)
            bi = BROWSEINFO(
                None, None, display_ptr, title,
                BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_EDITBOX,
                None, 0, 0,
            )
            pidl = shell32.SHBrowseForFolderW(ctypes.byref(bi))
            if not pidl:
                return None
            try:
                buf = ctypes.create_unicode_buffer(1024)
                if shell32.SHGetPathFromIDListW(pidl, buf):
                    return buf.value
                return None
            finally:
                ole32.CoTaskMemFree(pidl)
        finally:
            ole32.CoUninitialize()
    except Exception:
        return None
