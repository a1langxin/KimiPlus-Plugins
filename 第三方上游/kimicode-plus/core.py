import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
from http.client import HTTPConnection, HTTPException
import json
import logging
from logging.handlers import RotatingFileHandler
import ntpath
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import sys
import tempfile
from urllib.request import HTTPRedirectHandler

UPSTREAM = Path('第三方上游/kimicode-plus')
U = Path(__file__).absolute().parent
SUITE = U.parent.parent
PACKAGES = 'kimi++增强插件'
REPOSITORY = 'wssz527/kimicode-plus'
TARGET = 'windows-amd64'
EXE = f'enhanced-kimi-{TARGET}.exe'
FILES = (EXE, 'LICENSE', 'THIRD_PARTY_NOTICES.txt', 'RUN.txt')
LOCK = 'release.lock.json'
SEALED = {'技能', 'mcp', '模型管理', '动态工具兼容'}
REQUIRED = (LOCK, 'plugins.json', 'AGENTS.md', 'README.md', '同步上游.cmd', '启动上游.cmd',
            '管理增强插件.cmd', 'core.py', 'sync.py', 'start.py', 'plugins.py',
            'winhost.py', 'release_io.py', 'transaction.py', 'tests/http_fixture.py',
            'tests/test_delivery.py', 'tests/test_sync.py', 'tests/accept_http.py')
VERSION = re.compile(r'[0-9]+\.[0-9]+\.[0-9]+')
HASH = re.compile(r'[a-f0-9]{64}')
TOKEN = re.compile(r'[a-fA-F0-9]{64}')
PLUGIN_ID = re.compile(r'kimipp\.[a-z0-9-]+')
LOOPBACK = re.compile(r'http://127\.0\.0\.1:([1-9][0-9]{0,4})')
PUBLIC_PORT = 48177
API = '/enhance/v1'
LOG = logging.getLogger('kimipp.delivery')


class Failure(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class ValidationError(Failure):
    def __init__(self, message):
        super().__init__(2, message)


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def version_key(value):
    if not matches(VERSION, value):
        raise ValidationError('版本须为稳定三段数字')
    try:
        return tuple(map(int, value.split('.')))
    except ValueError:
        raise ValidationError('版本数字过长') from None


def exists(path):
    return os.path.lexists(path)


def safe_path(path, kind=None):
    path = Path(path)
    if not path.is_absolute() or '..' in path.parts or (os.name == 'nt' and not re.fullmatch(r'[A-Za-z]:', path.drive)):
        raise ValidationError(f'需要本地盘符下的绝对路径：{path}')
    if os.name == 'nt' and any(':' in part for part in path.parts[1:]):
        raise ValidationError(f'拒绝附加数据流：{path}')
    try:
        for part in (*reversed(path.parents), path):
            try:
                info = part.lstat()
            except FileNotFoundError:
                continue
            if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
                raise ValidationError(f'拒绝链接或重解析点：{part}')
        if kind == 'file' and not path.is_file() or kind == 'dir' and not path.is_dir():
            raise ValidationError(f'缺少{ "文件" if kind == "file" else "目录" }：{path}')
    except OSError as exc:
        raise ValidationError(f'无法检查路径 {path}（{exc.__class__.__name__}）') from None
    return path


def _unique_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError('JSON 键重复')
        obj[key] = value
    return obj


def _invalid_constant(value):
    raise ValueError('非法 JSON 常量')


def decode_json(data):
    return json.loads(data.decode('utf-8'), object_pairs_hook=_unique_keys, parse_constant=_invalid_constant)


def read_json(path, limit=2 << 20):
    safe_path(path, 'file')
    try:
        with path.open('rb') as stream:
            data = stream.read(limit + 1)
        if len(data) > limit:
            raise ValueError('JSON 文件过大')
        obj = decode_json(data)
        if not isinstance(obj, dict):
            raise ValueError('需要 JSON 对象')
        return obj
    except (OSError, ValueError, RecursionError) as exc:
        raise ValidationError(f'无法读取 JSON：{path}（{exc.__class__.__name__}）') from None


def validate_lock(lock):
    if not isinstance(lock, dict) or type(lock.get('schema')) is not int or lock['schema'] != 1:
        raise ValidationError('发行锁 schema 须为 1')
    fields = {'repository': REPOSITORY, 'target': TARGET}
    for key, value in fields.items():
        if lock.get(key) != value:
            raise ValidationError(f'发行锁 {key} 应为 {value}')
    version_key(lock.get('version'))
    if lock.get('source') not in ('github', 'cnb'):
        raise ValidationError('发行锁 source 无效')
    if lock.get('verification') not in ('SHA256SUMS', 'manifest', 'recorded'):
        raise ValidationError('发行锁 verification 无效')
    if type(lock.get('archiveBytes')) is not int or lock['archiveBytes'] <= 0:
        raise ValidationError('发行锁 archiveBytes 须为正整数')
    for key in ('archiveSha256', 'exeSha256'):
        if not matches(HASH, lock.get(key)):
            raise ValidationError(f'发行锁 {key} 须为 64 位小写十六进制')
    if set(lock) != {'schema', 'repository', 'target', 'version', 'source', 'verification',
                     'archiveBytes', 'archiveSha256', 'exeSha256'}:
        raise ValidationError('发行锁存在未知字段')
    return lock


def load_lock(path):
    return validate_lock(read_json(path))


def safe_component(value):
    reserved = getattr(ntpath, 'isreserved', lambda name: PureWindowsPath(name).is_reserved())
    return (isinstance(value, str) and bool(value) and value.strip(' .') == value
            and not re.search(r'[\\/:<>"|?*\x00-\x1f]', value) and not reserved(value))


def load_items(root):
    config = read_json(root / UPSTREAM / 'plugins.json')
    items = config.get('items')
    if type(config.get('schema')) is not int or config['schema'] != 1 or not isinstance(items, list) or len(items) != 7:
        raise ValidationError('plugins.json 必须是 schema 1 的七项清单')
    seen = set()
    for item in items:
        if not isinstance(item, dict) or set(item) != {'dir', 'id', 'alias'}:
            raise ValidationError('白名单项目须含 dir/id/alias')
        name, plugin_id, alias = (item[key] for key in ('dir', 'id', 'alias'))
        if (not safe_component(name) or name.casefold() in SEALED or not matches(PLUGIN_ID, plugin_id)
                or not safe_component(alias) or ',' in alias or ',' in name):
            raise ValidationError('白名单含非法目录、ID、别名或封存项')
        keys = {value.casefold() for value in (name, plugin_id, alias)}
        if keys & seen:
            raise ValidationError(f'白名单选择项重复：{name}')
        seen.update(keys)
    return items


def plugin_manifest(root, item):
    package = safe_path(root / PACKAGES / item['dir'], 'dir')
    manifest = read_json(package / 'plugin.json')
    if manifest.get('id') != item['id'] or type(manifest.get('apiVersion')) is not int or manifest['apiVersion'] != 2:
        raise ValidationError(f'{item["dir"]} 的 ID 或 API 版本不匹配')
    version_key(manifest.get('version'))
    entry = manifest.get('entry')
    entries = list(entry.values()) if isinstance(entry, dict) else [entry]
    if not entries:
        raise ValidationError(f'{item["dir"]} 缺少入口声明')
    for relative in entries:
        parts = re.split(r'[/\\]', relative) if isinstance(relative, str) else []
        if not parts or not all(safe_component(part) for part in parts):
            raise ValidationError(f'{item["dir"]} 含越界或无效入口')
        try:
            safe_path(package.joinpath(*parts), 'file')
        except ValidationError as exc:
            raise ValidationError(f'{exc}；若缺生成物，请查插件 AGENTS.md 的生成入口') from None
    return manifest


def local_check(suite_root: Path) -> dict:
    root = Path(suite_root).absolute()
    errors, manifests = [], {}
    lock, items = None, []
    for relative in REQUIRED:
        try:
            safe_path(root / UPSTREAM / relative, 'file')
        except ValidationError as exc:
            errors.append(str(exc))
    try:
        lock = load_lock(root / UPSTREAM / LOCK)
    except ValidationError as exc:
        errors.append(str(exc))
    try:
        items = load_items(root)
    except ValidationError as exc:
        errors.append(str(exc))
    for item in items:
        try:
            manifests[item['dir']] = plugin_manifest(root, item)
        except ValidationError as exc:
            errors.append(f'{item["dir"]}：{exc}')
    if errors:
        return {'schema': 1, 'ok': False, 'errors': list(dict.fromkeys(errors))}
    return {'schema': 1, 'ok': True, 'lock': lock, 'items': items, 'plugins': manifests}


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


def verified_exe(delivery, lock):
    try:
        exe = safe_path(delivery / 'runtime' / EXE, 'file')
        if sha256(exe) == lock['exeSha256']:
            return exe
    except (ValidationError, OSError):
        pass
    raise Failure(4, '运行程序缺失或摘要不匹配；请运行 同步上游.cmd --locked')


def daily_data():
    base = os.environ.get('LOCALAPPDATA')
    if not base:
        raise ValidationError('未设置 LOCALAPPDATA')
    return safe_path(Path(base) / 'KimiPlusSuite' / 'kimicode-plus' / 'data')


@contextmanager
def operation_lock(delivery):
    if os.name != 'nt':
        raise ValidationError('运行入口要求 Windows')
    import msvcrt

    try:
        cache = safe_path(delivery / 'cache')
        cache.mkdir(exist_ok=True)
        handle = safe_path(cache / 'operation.lock').open('a+b')
    except (ValidationError, OSError):
        raise Failure(5, '无法打开同步与启动互斥锁') from None
    with handle:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            raise Failure(5, '正在同步、启动或等待附着，请稍后再试') from None
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def atomic_json(path, obj):
    safe_path(path)
    fd, name = tempfile.mkstemp(prefix=f'.{path.name}-', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write((json.dumps(obj, ensure_ascii=False, indent=2) + '\n').encode('utf-8'))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def redact(reason):
    text = re.sub(r'https?://\S+', '[URL]', str(reason), flags=re.I)
    text = re.sub(r'(?i)(?:["\']?(?:authorization|pairingToken|sessionToken|pairingUrl|api[_-]?key|token|password|secret)["\']?\s*[:=]\s*|bearer\s+)\S+', '[凭据]', text)
    text = re.sub(r'[a-fA-F0-9]{32,}|[A-Za-z0-9_=-]{40,}', '[已脱敏]', text)
    return ''.join(ch if ch.isprintable() else ' ' for ch in text)[:260]


def cli(action):
    handler = None
    try:
        if sys.version_info < (3, 10) or os.name != 'nt':
            raise ValidationError('需要 Windows 和 Python 3.10+')
        log_dir = safe_path(U / 'logs')
        log_dir.mkdir(exist_ok=True)
        log = safe_path(log_dir / 'delivery.log')
        for index in (1, 2):
            safe_path(log.with_name(f'{log.name}.{index}'))
        handler = RotatingFileHandler(log, maxBytes=1 << 20, backupCount=2, encoding='utf-8', delay=True)
        handler.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
        LOG.addHandler(handler)
        LOG.setLevel(logging.INFO)
        return action() or 0
    except KeyboardInterrupt:
        print('已取消。', file=sys.stderr)
        return 8
    except (Failure, OSError) as exc:
        code = exc.code if isinstance(exc, Failure) else 2
        print(f'错误 {code}：{redact(exc)}', file=sys.stderr)
        if handler:
            LOG.error('exit=%d reason=%s', code, redact(exc))
        return code
    except Exception as exc:
        print(f'内部错误 1：{type(exc).__name__}', file=sys.stderr)
        if handler:
            LOG.error('exit=1 reason=%s', type(exc).__name__)
        return 1
    finally:
        if handler:
            LOG.removeHandler(handler)
            handler.close()


def answer(prompt, choices):
    try:
        value = input(prompt).strip()
    except EOFError:
        raise Failure(8, '缺少明确确认输入，已取消') from None
    if value not in choices:
        raise Failure(8, '输入不在确认选项中，已取消')
    return value


def confirm(prompt):
    if answer(f'{prompt} [YES/no] ', {'YES', 'no', ''}) != 'YES':
        raise Failure(8, '用户取消')


def read_runtime(data, lock, assertion=None):
    try:
        raw = read_json(data / 'runtime.json', 64 << 10)
        url, token, pid, version = (raw.get(key) for key in ('url', 'pairingToken', 'pid', 'version'))
        endpoint = LOOPBACK.fullmatch(url) if isinstance(url, str) else None
        if (not endpoint or not 1 <= int(endpoint[1]) <= 65535 or int(endpoint[1]) == PUBLIC_PORT
                or not matches(TOKEN, token) or type(pid) is not int or pid <= 0
                or version != lock['version'] or assertion is not None and assertion != url):
            raise ValidationError('runtime.json 的地址、PID、凭据、版本或 URL 断言不匹配')
        return url, token, pid, int(endpoint[1])
    except ValidationError as exc:
        raise Failure(6, f'核心离线或不可信：{exc}；请检查上游控制台') from None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class APIError(Failure):
    def __init__(self, status=0, reason='', detail=''):
        self.status = status
        self.reason = reason if re.fullmatch(r'[A-Z0-9_]{1,80}', reason) else '请求失败'
        self.uncertain = not status or status >= 500 or reason == 'INVALID_RESPONSE'
        super().__init__(6, f'HTTP {status or "连接失败"} {self.reason} {redact(detail)}'.strip())


def http_json(url, method, suffix, body=None, token=None, timeout=5):
    endpoint = LOOPBACK.fullmatch(url)
    if not endpoint or int(endpoint[1]) > 65535:
        raise APIError()
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if method == 'POST':
        headers['Content-Type'] = 'application/json'
    data = json.dumps(body).encode() if body is not None else None
    try:
        with closing(HTTPConnection('127.0.0.1', int(endpoint[1]), timeout=timeout)) as conn:
            conn.request(method, API + suffix, data, headers)
            with conn.getresponse() as response:
                status = response.status
                if not 200 <= status < 300:
                    try:
                        error = decode_json(response.read(16 << 10)).get('error', {})
                        reason, detail = error.get('code', ''), error.get('message', '')
                    except (OSError, ValueError, AttributeError, RecursionError, HTTPException):
                        reason, detail = '', ''
                    raise APIError(status, reason if isinstance(reason, str) else '', detail)
                raw = response.read((8 << 20) + 1)
        if len(raw) > 8 << 20:
            raise APIError(status, 'INVALID_RESPONSE')
        payload = decode_json(raw)
    except (OSError, ValueError, RecursionError, HTTPException):
        raise APIError() from None
    expected = 201 if method == 'POST' and suffix == '/plugins/install' else 200
    if status != expected or not isinstance(payload, dict):
        raise APIError(status, 'INVALID_RESPONSE')
    return payload


class Client:
    def __init__(self, identity, read_anchor, write=False, request=http_json):
        self.identity = identity
        self.read_anchor = read_anchor
        self.anchor = identity()
        self.url, self.pairing = self.anchor[:2]
        self.permissions = ['core:read', 'plugins:read'] + (['plugins:write'] if write else [])
        self.request = request
        self.token = None
        self.repaired = False

    def check(self, *, full=False):
        same = self.read_anchor() == self.anchor[:3]
        if (full or not same) and (self.identity() != self.anchor or not same):
            raise Failure(6, '运行实例已改变，停止当前批次')

    def pair(self):
        self.check()
        reply = self.request(self.url, 'POST', '/pair', {'pairingToken': self.pairing, 'permissions': self.permissions})
        token, permissions = reply.get('sessionToken'), reply.get('permissions')
        try:
            expires = datetime.fromisoformat(reply['expiresAt'].replace('Z', '+00:00'))
            valid = expires > datetime.now(timezone.utc)
        except (KeyError, ValueError, TypeError, AttributeError):
            valid = False
        if (not matches(TOKEN, token) or not valid or not isinstance(permissions, list)
                or not all(isinstance(item, str) for item in permissions)
                or sorted(permissions) != sorted(self.permissions)):
            raise Failure(6, '配对返回的令牌、有效期或权限范围无效')
        self.token = token

    def call(self, method, suffix, body=None):
        self.check()
        if not self.token:
            self.pair()
            self.check()
        timeout = 5 if method == 'GET' else 60 if suffix == '/plugins/install' else 20
        try:
            return self.request(self.url, method, suffix, body, self.token, timeout)
        except APIError as exc:
            if exc.status != 401 or method != 'GET' or self.repaired:
                raise
            self.repaired = True
            self.check(full=True)
            self.pair()
            self.check()
            return self.request(self.url, method, suffix, body, self.token, timeout)

    def health(self, version):
        health = self.call('GET', '/health')
        if health.get('status') != 'OK' or health.get('version') != version or type(health.get('safeMode')) is not bool:
            raise Failure(6, '健康响应与锁定核心不符')
        return health


class CheckParser(argparse.ArgumentParser):
    def error(self, message):
        raise ValidationError(message)


def main():
    parser = CheckParser()
    sub = parser.add_subparsers(dest='command', required=True)
    check = sub.add_parser('local-check')
    check.add_argument('--suite-root', type=Path, required=True)
    try:
        args = parser.parse_args()
        if not args.suite_root.is_absolute():
            raise ValidationError('--suite-root 必须是绝对路径')
        result = local_check(args.suite_root)
    except ValidationError as exc:
        result = {'schema': 1, 'ok': False, 'errors': [str(exc)]}
    line = json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n'
    if hasattr(sys.stdout, 'buffer'):
        sys.stdout.buffer.write(line.encode('utf-8'))
    else:
        sys.stdout.write(line)
    return 0 if result['ok'] else 2


if __name__ == '__main__':
    raise SystemExit(main())
