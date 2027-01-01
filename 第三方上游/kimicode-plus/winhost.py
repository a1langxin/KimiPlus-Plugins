from base64 import b64encode
from dataclasses import dataclass
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import re
import socket
import subprocess

from core import (EXE, LOCK, Client, Failure, U, ValidationError, decode_json, exists, load_lock, read_json,
                  read_runtime, safe_path, verified_exe)


@dataclass(frozen=True)
class Process:
    pid: int
    parent: int
    name: str
    path: str
    session: int
    started: str
    owner: str
    command: str = ''


@dataclass(frozen=True)
class Snapshot:
    owner: str
    session: int
    processes: tuple[Process, ...]
    listeners: dict

    def cores(self):
        return [p for p in self.processes if p.name.casefold().startswith('enhanced-kimi')
                and p.session == self.session]

    def official(self):
        by_pid = {p.pid: p for p in self.processes}
        def rooted(p):
            seen = {p.pid}
            cur = by_pid.get(p.parent)
            while cur is not None and cur.pid not in seen:
                if cur.name.casefold() == 'kimi code.exe':
                    return False
                seen.add(cur.pid)
                cur = by_pid.get(cur.parent)
            return True
        result = [p for p in self.processes if p.name.casefold() == 'kimi code.exe' and p.session == self.session
                  and rooted(p) and not re.search(r'\s--type(?:=|\s)', p.command or '', re.I)]
        if len(result) != 1:
            raise Failure(5, '请完整退出旧客户端，再从官方入口打开一个 Kimi Code 主进程')
        host = result[0]
        if not host.path or not host.started or host.owner != self.owner or not host.command:
            raise Failure(5, '无法核实官方 Kimi Code 主进程的路径、所有者或启动时间')
        try:
            safe_path(Path(host.path), 'file')
        except ValidationError:
            raise Failure(5, '官方 Kimi Code 主进程路径不可信') from None
        return host

    def process(self, pid):
        return next((p for p in self.processes if p.pid == pid), None)


SNAPSHOT_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$self = Get-CimInstance Win32_Process -Filter "ProcessId=$env:KIMIPP_INSPECT_SELF"
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$filter = "Name LIKE 'enhanced-kimi%' OR Name = 'Kimi Code.exe'"
if ($env:KIMIPP_INSPECT_PID) { $filter += " OR ProcessId=$env:KIMIPP_INSPECT_PID" }
$rows = @(Get-CimInstance Win32_Process -Filter $filter | ForEach-Object {
  $p = $_
  $sid = (Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction SilentlyContinue).Sid
  [ordered]@{pid=[int]$p.ProcessId; parent=[int]$p.ParentProcessId; name=$p.Name; path=$p.ExecutablePath;
    session=[int]$p.SessionId; started=$p.CreationDate.ToUniversalTime().Ticks.ToString();
    owner=$sid; command=$p.CommandLine}
})
[ordered]@{owner=$owner; session=[int]$self.SessionId; processes=$rows} | ConvertTo-Json -Compress -Depth 4
'''

ACL_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
$path = $env:KIMIPP_PRIVATE_PATH
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = Get-Acl -LiteralPath $path
if ($env:KIMIPP_PRIVATE_NEW -eq '1') {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($user)
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
  Set-Acl -LiteralPath $path -AclObject $acl
  $acl = Get-Acl -LiteralPath $path
}
$owner = $acl.GetOwner([Security.Principal.SecurityIdentifier])
$rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
if ($owner.Value -ne $user.Value -or !$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or
    $rules[0].IdentityReference.Value -ne $user.Value -or $rules[0].AccessControlType -ne 'Allow' -or
    $rules[0].FileSystemRights -ne 'FullControl' -or $rules[0].InheritanceFlags -ne 'ContainerInherit,ObjectInherit') { exit 2 }
'''


def powershell(script, variables):
    root = os.environ.get('SystemRoot')
    if not root or not Path(root).is_absolute():
        raise ValidationError('缺少 Windows 系统目录')
    exe = safe_path(Path(root) / 'System32/WindowsPowerShell/v1.0/powershell.exe', 'file')
    encoded = b64encode(script.encode('utf-16-le')).decode('ascii')
    return subprocess.run([str(exe), '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
                          env={**os.environ, **variables}, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=12, check=True).stdout


class TcpRow(ctypes.Structure):
    _fields_ = [(field, wintypes.DWORD) for field in ('state', 'addr', 'port', 'remote', 'remote_port', 'pid')]


def listeners():
    table = ctypes.WinDLL('iphlpapi', use_last_error=True).GetExtendedTcpTable
    table.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.ULONG), wintypes.BOOL,
                      wintypes.ULONG, ctypes.c_int, wintypes.ULONG]
    table.restype = wintypes.DWORD
    size = wintypes.ULONG()
    buf = None
    for _ in range(4):
        status = table(buf, ctypes.byref(size), False, socket.AF_INET, 3, 0)
        if status == 0 and buf is not None:
            break
        if status != 122 or size.value > 32 << 20:
            raise Failure(5, '无法核对 Windows 回环监听属主')
        buf = ctypes.create_string_buffer(size.value)
    else:
        raise Failure(5, 'Windows 监听表变化过快，稍后重试')
    count = wintypes.DWORD.from_buffer_copy(buf).value
    offset = ctypes.sizeof(wintypes.DWORD)
    if offset + count * ctypes.sizeof(TcpRow) > len(buf):
        raise Failure(5, 'Windows 监听表结构无效')
    owners = {}
    for row in (TcpRow * count).from_buffer_copy(buf, offset):
        address = socket.inet_ntoa(int(row.addr).to_bytes(4, 'little'))
        if address in ('127.0.0.1', '0.0.0.0'):
            owners.setdefault((address, socket.ntohs(row.port & 65535)), set()).add(row.pid)
    return owners


def snapshot(pid=None):
    if os.name != 'nt' or pid is not None and (type(pid) is not int or not 0 < pid < 2**32):
        raise Failure(5, '无法核实进程身份')
    try:
        data = decode_json(powershell(SNAPSHOT_SCRIPT, {'KIMIPP_INSPECT_SELF': str(os.getpid()),
                                                       'KIMIPP_INSPECT_PID': str(pid or '')}))
        return Snapshot(data['owner'], data['session'], tuple(Process(**row) for row in data['processes']), listeners())
    except (Failure, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        raise Failure(5, '读取当前 Windows 会话进程或监听属主失败') from None


def private_data(data, empty=False):
    safe_path(data)
    new = not exists(data)
    data.mkdir(parents=True, exist_ok=not new)
    safe_path(data, 'dir')
    if empty and any(data.iterdir()):
        raise ValidationError('隔离数据目录必须为空')
    try:
        powershell(ACL_SCRIPT, {'KIMIPP_PRIVATE_PATH': str(data), 'KIMIPP_PRIVATE_NEW': str(int(new))})
    except (OSError, subprocess.SubprocessError):
        if new:
            data.rmdir()
        raise ValidationError('无法确认数据目录仅当前用户可访问') from None


def same_path(left, right):
    return isinstance(left, str) and os.path.normcase(left) == os.path.normcase(str(right))


def data_marker(data):
    safe_path(data)
    if exists(data / 'update-restart.json'):
        raise Failure(5, '数据目录存在上游重启指令，请先由用户检查处理')
    return exists(data / 'runtime.json')


def refuse_switch(delivery, data, inspect=snapshot):
    pid = None
    if data_marker(data):
        try:
            pid = read_json(data / 'runtime.json', 64 << 10).get('pid')
        except ValidationError:
            raise Failure(5, '无法读取数据目录运行记录以核对 PID') from None
        if type(pid) is not int or not 0 < pid < 2**32:
            raise Failure(5, '数据目录运行记录的 PID 无效')
    view = inspect(pid)
    exe = delivery / 'runtime' / EXE
    for process in view.processes:
        path = process.path
        if path and Path(path).is_absolute():
            occupies = same_path(os.path.normpath(path), exe)
        else:
            occupies = process.pid == pid or process.name.casefold() == EXE
        if occupies:
            raise Failure(5, '本发行目录的核心正在运行或无法排除占用，请检查相应控制台后重试')
    return any(process.name.casefold().startswith('enhanced-kimi') for process in view.processes)


def runtime_anchor(data, lock, assertion=None):
    if exists(data / 'update-restart.json'):
        raise Failure(6, '数据目录出现上游重启指令，停止当前批次')
    return read_runtime(data, lock, assertion)[:3]


def managed_client(data, lock, assertion=None, delivery=U, inspect=snapshot, *, write=False):
    return Client(lambda: identity(data, lock, assertion, delivery, inspect),
                  lambda: runtime_anchor(data, lock, assertion), write)


def identity(data, lock, assertion=None, delivery=U, inspect=snapshot):
    try:
        if not data_marker(data):
            raise Failure(6, '未找到运行记录；请先启动上游')
        if load_lock(delivery / LOCK) != lock:
            raise Failure(6, '发行锁在批次期间改变')
        url, token, pid, port = read_runtime(data, lock, assertion)
        view = inspect(pid)
        exe = verified_exe(delivery, lock)
        process = view.process(pid)
        if (not process or process.owner != view.owner or process.session != view.session or not process.started
                or not same_path(process.path, exe)
                or view.listeners.get(('127.0.0.1', port)) != {pid}
                or view.listeners.get(('0.0.0.0', port))):
            raise Failure(6, '运行记录、进程身份或监听属主不匹配')
        if read_runtime(data, lock, assertion) != (url, token, pid, port):
            raise Failure(6, '运行记录在检查期间变化')
        return url, token, pid, process.started
    except (Failure, OSError) as exc:
        if isinstance(exc, Failure) and exc.code == 6:
            raise
        raise Failure(6, '无法核实受管上游实例；请检查上游控制台') from None
