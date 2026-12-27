"""Project-local Windows DPAPI credentials. The URL is authenticated as additional entropy."""
import ctypes
import hashlib
import os
from pathlib import Path
import tempfile

from .notelens import RUNTIME
from .vision import endpoint, VisionError


class Blob(ctypes.Structure):
    _fields_ = [('size',ctypes.c_uint32),('data',ctypes.c_void_p)]


def protect(data,url,decrypt=False):
    if os.name!='nt':
        raise VisionError('只有 Windows 支持本机加密保存，请使用本次临时密钥')
    raw = ctypes.create_string_buffer(data)
    binding = ('RhinE/score/vision/'+endpoint(url)).encode()
    context = ctypes.create_string_buffer(binding)
    src = Blob(len(data),ctypes.addressof(raw))
    entropy = Blob(len(binding),ctypes.addressof(context))
    dst = Blob()
    dll = ctypes.WinDLL('crypt32',use_last_error=True)
    call = dll.CryptUnprotectData if decrypt else dll.CryptProtectData
    call.argtypes = [ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.POINTER(Blob),ctypes.c_void_p,
                     ctypes.c_void_p,ctypes.c_uint32,ctypes.POINTER(Blob)]
    call.restype = ctypes.c_int
    try:
        # CRYPTPROTECT_UI_FORBIDDEN. Deliberately omit CRYPTPROTECT_LOCAL_MACHINE.
        if not call(ctypes.byref(src),None,ctypes.byref(entropy),None,None,1,ctypes.byref(dst)):
            raise VisionError('Windows 无法解密或保存密钥，请在当前账户下重新配置')
        return ctypes.string_at(dst.data,dst.size)
    finally:
        ctypes.memset(raw,0,len(data))
        if dst.data:
            ctypes.memset(dst.data,0,dst.size)
            ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dst.data))


def credential_path(url):
    name = hashlib.sha256(endpoint(url).encode()).hexdigest()
    return RUNTIME/'vision'/(name+'.dpapi')


def save(url,secret):
    if not secret or len(secret)>2048 or not secret.isascii() or not all(33<=ord(c)<=126 for c in secret):
        raise VisionError('密钥为空或含不支持的字符')
    dest = credential_path(url)
    dest.parent.mkdir(parents=True,exist_ok=True)
    encrypted = protect(secret.encode(),url)
    if protect(encrypted,url,True)!=secret.encode():
        raise VisionError('密钥加密校验失败')
    with tempfile.NamedTemporaryFile(dir=dest.parent,delete=False) as tmp:
        tmp.write(encrypted)
    os.replace(tmp.name,dest)


def load(url):
    path = credential_path(url)
    if not path.exists():
        raise VisionError('请先在本机为该端点设置密钥')
    return protect(path.read_bytes(),url,True).decode('ascii')
