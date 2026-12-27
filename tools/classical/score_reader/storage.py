"""Verified, atomic sidecar storage; refuse corrupt or stale prior revisions."""
import hashlib
import json
import os
from pathlib import Path


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read(path):
    path = Path(path)
    if path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('数据文件过大')
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write(path, value, expected=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = path.with_name(path.name + '.lock')
    # An OS-owned lock is released even if the supervisor kills this worker.
    # Keep the inode: unlinking lock files allows racing writers to lock different files.
    with lock.open('a+b') as stream:
        stream.seek(0, 2)
        if stream.tell() == 0:
            stream.write(b'0')
            stream.flush()
        stream.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError('文件正在写入，请稍后重试') from None
        try:
            return _write(path, value, expected)
        finally:
            stream.seek(0)
            if os.name == 'nt':
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _write(path, value, expected):
    previous = None
    if path.exists():
        read(path)  # Never overwrite a corrupt document, including when no expected hash was supplied.
        previous = path.read_bytes()
    if expected is not None and (hashlib.sha256(previous).hexdigest() if previous is not None else '') != expected:
        raise ValueError('文件已被其他操作修改，请重新载入')
    raw = json.dumps(value, ensure_ascii=False, allow_nan=False, indent=1).encode('utf-8')
    temp = path.with_name(path.name + '.tmp')
    with temp.open('wb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    if read(temp) != value:
        raise IOError('写入校验失败')
    if previous is not None:
        backup = path.with_name(path.name + '.bak')
        backup.write_bytes(previous)
        if backup.read_bytes() != previous:
            raise IOError('备份校验失败')
    os.replace(temp, path)
    if path.read_bytes() != raw:
        raise IOError('文件校验失败')
    return hashlib.sha256(raw).hexdigest()


def within(root, relative):
    base = Path(root).resolve()
    dest = (base / relative).resolve()
    if not dest.is_relative_to(base) or dest == base:
        raise ValueError('数据路径超出工作目录')
    return dest
