from contextlib import closing
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import hashlib
from http.client import HTTPException
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, build_opener
import zipfile
import zlib

from core import (EXE, FILES, HASH, REPOSITORY, TARGET, VERSION, Failure, NoRedirect, ValidationError,
                  decode_json, exists, matches, safe_path, sha256)

LIMIT = 128 << 20
META_LIMIT = 2 << 20
SOURCES = {'github': f'https://github.com/{REPOSITORY}/releases',
           'cnb': f'https://cnb.cool/{REPOSITORY}/-/releases'}
REDIRECTS = {301, 302, 303, 307, 308}


class NetworkError(Failure):
    def __init__(self, detail, *, status=0, retry=False, wait=0):
        super().__init__(3, detail)
        self.status, self.retry, self.wait = status, retry, wait


def archive_name(version):
    return f'enhanced-kimi-{version}-{TARGET}.zip'


def archive_path(cache, lock):
    return safe_path(cache / lock['version'] / lock['archiveSha256'] / archive_name(lock['version']))


def retry_delay(value):
    try:
        return max(0, int(value))
    except (ValueError, TypeError):
        try:
            return max(0, (parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds())
        except (ValueError, TypeError, OverflowError):
            return 0


def allowed_download(source, version, name, url):
    base = f'{SOURCES[source]}/download/v{version}/{name}'
    try:
        parsed = urlsplit(url)
        if url == base:
            return True
        if parsed.scheme != 'https' or parsed.fragment or any(ch.isspace() for ch in url):
            return False
        if source == 'cnb':
            return (parsed.netloc == 'asset.cnb.cool' and not parsed.query
                    and matches(re.compile(r'/assets/t/[A-Za-z0-9]{27}'), parsed.path))
        return (source == 'github' and parsed.netloc == 'release-assets.githubusercontent.com'
                and parsed.path.startswith('/github-production-release-asset/'))
    except ValueError:
        return False


class ReleaseSource:
    def __init__(self, source, timeout=30, retries=2, opener=None, clock=time.monotonic, sleep=time.sleep):
        self.source = source
        self.root = SOURCES[source]
        self.opener = opener if opener is not None else build_opener(NoRedirect())
        self.timeout, self.retries, self.clock, self.sleep = timeout, retries, clock, sleep
        self.budget = 180
        self.end = None

    def remaining(self):
        budget = self.end - self.clock()
        if budget <= 0:
            raise NetworkError(f'{self.source} 已用完总请求预算')
        return budget

    def again(self, action):
        started = self.clock()
        self.end = started + self.budget
        try:
            for attempt in range(self.retries + 1):
                self.remaining()
                try:
                    return action()
                except (URLError, OSError, HTTPException) as exc:
                    problem = NetworkError(f'{self.source} 网络中断（{type(exc).__name__}）', retry=True)
                except NetworkError as exc:
                    problem = exc
                if not problem.retry or attempt == self.retries:
                    raise problem
                wait = max(problem.wait, 1 if attempt == 0 else 3)
                if wait >= self.remaining():
                    raise NetworkError(f'{self.source} 重试等待超出总请求预算', status=problem.status)
                self.sleep(wait)
        finally:
            self.budget = max(0, self.budget - (self.clock() - started))
            self.end = None

    def open(self, url, method='GET'):
        try:
            return self.opener.open(Request(url, method=method, headers={'User-Agent': 'KimiPlusSuite/1'}),
                                    timeout=min(10, self.remaining()))
        except HTTPError as exc:
            if exc.code in REDIRECTS:
                return exc
            with exc:
                status, wait = exc.code, retry_delay(exc.headers.get('Retry-After'))
            raise NetworkError(f'{self.source} HTTP {status}', status=status,
                               retry=status == 429 or status >= 500, wait=wait) from None

    def latest(self):
        def request():
            url = self.root + '/latest'
            try:
                with closing(self.open(url, 'HEAD')) as response:
                    status, location = response.status, response.headers.get('Location')
            except NetworkError as exc:
                if exc.status not in (400, 403, 405, 501):
                    raise
                status, location = exc.status, None
            if status not in REDIRECTS or not location:
                with closing(self.open(url)) as response:
                    status, location = response.status, response.headers.get('Location')
            if status not in REDIRECTS or not location:
                raise NetworkError(f'{self.source} latest 没有稳定发布跳转')
            resolved = urljoin(self.root + '/latest', location)
            prefix = self.root + '/tag/v'
            version = resolved.removeprefix(prefix)
            if not resolved.startswith(prefix) or not matches(VERSION, version):
                raise NetworkError(f'{self.source} latest 跳转不属于本仓库稳定标签')
            return version
        return self.again(request)

    def asset(self, version, name):
        url = f'{self.root}/download/v{version}/{name}'
        for _ in range(6):
            if not allowed_download(self.source, version, name, url):
                raise Failure(4, f'{self.source} 发行资产跳转地址不受信')
            response = self.open(url)
            if response.status == 200:
                return response
            with closing(response):
                location = response.headers.get('Location')
                if response.status not in REDIRECTS or not location:
                    raise NetworkError(f'{self.source} 发行资产响应无效')
                url = urljoin(url, location)
        raise NetworkError(f'{self.source} 发行资产跳转超过五次')

    def chunks(self, response, maximum):
        length = response.headers.get('Content-Length')
        if length is not None and (not length.isascii() or not length.isdecimal() or len(length) > 12):
            raise NetworkError(f'{self.source} 响应大小声明无效')
        length = int(length) if length is not None else None
        if length is not None and length > maximum:
            raise Failure(4, f'{self.source} 响应超出大小上限')
        total = 0
        while True:
            idle = min(self.timeout, self.remaining())
            raw = getattr(getattr(response, 'fp', None), 'raw', None)
            sock = getattr(raw, '_sock', None)
            if sock is not None:
                sock.settimeout(idle)
            block = getattr(response, 'read1', response.read)(min(1 << 16, maximum - total + 1))
            self.remaining()
            if not block:
                break
            total += len(block)
            if total > maximum:
                raise Failure(4, f'{self.source} 响应超出大小上限')
            yield block
        if length is not None and total != length:
            raise NetworkError(f'{self.source} 下载被截断', retry=True)

    def metadata(self, version, name):
        def request():
            with closing(self.asset(version, name)) as response:
                return b''.join(self.chunks(response, META_LIMIT))
        try:
            return self.again(request)
        except NetworkError as exc:
            if exc.status == 404:
                return None
            raise

    def evidence(self, version):
        name = archive_name(version)
        sums = self.metadata(version, 'SHA256SUMS')
        if sums is not None:
            digest = checksum(sums, name)
            if digest:
                return digest, 'SHA256SUMS', None
        manifest = self.metadata(version, 'manifest.json')
        if manifest is not None:
            digest, size = manifest_evidence(manifest, version, name)
            if digest:
                return digest, 'manifest', size
        return None

    def download(self, cache, version, digest, expected_bytes):
        def request():
            fd, filename = tempfile.mkstemp(prefix='download-', suffix='.part', dir=cache)
            part = Path(filename)
            try:
                actual = hashlib.sha256()
                size = 0
                with os.fdopen(fd, 'wb') as stream, closing(self.asset(version, archive_name(version))) as response:
                    for block in self.chunks(response, LIMIT - 1):
                        stream.write(block)
                        actual.update(block)
                        size += len(block)
                    stream.flush()
                    os.fsync(stream.fileno())
                result = actual.hexdigest()
                if not size or digest and digest != result or expected_bytes is not None and size != expected_bytes:
                    raise Failure(4, f'{self.source} ZIP 摘要或大小不符')
                return part, result, size
            except BaseException:
                part.unlink(missing_ok=True)
                raise
        return self.again(request)


def checksum(raw, name):
    try:
        text = raw.decode('utf-8')
    except UnicodeError:
        raise Failure(4, 'SHA256SUMS 编码无效') from None
    found = []
    for line in text.splitlines():
        if not line.strip():
            continue
        record = re.fullmatch(r'([a-f0-9]{64})[ \t]+\*?([^\s]+)', line)
        if not record:
            raise Failure(4, 'SHA256SUMS 行格式无效')
        if record[2] == name:
            found.append(record[1])
    if len(found) > 1:
        raise Failure(4, 'SHA256SUMS 同名资产不唯一')
    return found[0] if found else None


def manifest_evidence(raw, version, name):
    try:
        rows = decode_json(raw)
        if not isinstance(rows, list) or not rows or not all(isinstance(row, dict) for row in rows):
            raise ValueError
        if not all(all(isinstance(row.get(key), str) for key in ('target', 'archive', 'version', 'sha256'))
                   for row in rows):
            raise ValueError
        found = [row for row in rows if row['target'] == TARGET or row['archive'] == name]
        if not found:
            return None, None
        if len(found) != 1:
            raise ValueError
        row = found[0]
        size = row.get('packageBytes')
        if (row['target'] != TARGET or row['archive'] != name or row['version'] != version
                or not matches(HASH, row['sha256']) or size is not None and (type(size) is not int or not 0 < size < LIMIT)):
            raise ValueError
        return row['sha256'], size
    except (ValueError, RecursionError):
        raise Failure(4, '发布 manifest.json 格式、版本或资产身份无效') from None


def validated_archive(path, lock):
    try:
        safe_path(path, 'file')
        size = path.stat().st_size
        if 0 < size == lock['archiveBytes'] < LIMIT and sha256(path) == lock['archiveSha256']:
            return path
    except (ValidationError, OSError):
        pass
    raise Failure(4, '缓存 ZIP 不存在或摘要、大小不符')


def unpack(archive, staging, expected_exe=None):
    try:
        with zipfile.ZipFile(archive) as bundle:
            rows = bundle.infolist()
            if len(rows) != len(FILES) or {row.filename for row in rows} != set(FILES):
                raise Failure(4, 'ZIP 根文件集合不符合发行约定')
            if sum(row.file_size for row in rows) > LIMIT:
                raise Failure(4, 'ZIP 解包大小超限')
            for row in rows:
                mode = row.external_attr >> 16
                if (row.orig_filename != row.filename or row.is_dir() or row.flag_bits & 1
                        or row.external_attr & 0x410 or stat.S_IFMT(mode) not in (0, stat.S_IFREG)
                        or not 0 < row.file_size <= LIMIT):
                    raise Failure(4, 'ZIP 文件类型或大小无效')
                total = 0
                with bundle.open(row) as entry, (staging / row.filename).open('xb') as output:
                    while block := entry.read(1 << 16):
                        total += len(block)
                        if total > row.file_size:
                            raise Failure(4, 'ZIP 实际解包大小超限')
                        output.write(block)
                    if total != row.file_size:
                        raise Failure(4, 'ZIP 文件被截断')
                    output.flush()
                    os.fsync(output.fileno())
        actual = sha256(staging / EXE)
        if expected_exe is not None and actual != expected_exe:
            raise Failure(4, 'ZIP 内程序摘要不匹配')
        return actual
    except (OSError, zipfile.BadZipFile, zlib.error, RuntimeError, NotImplementedError):
        raise Failure(4, 'ZIP 校验或解包失败') from None


def isolated_env(base=None):
    base = os.environ if base is None else base
    skip = {'KIMI_CODE_HOME', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'}
    result = {k: v for k, v in base.items() if k.upper() not in skip
              and not k.upper().startswith(('EKD_', 'ENHANCED_KIMI_'))}
    return {**result, 'EKD_DISABLE_AUTO_UPDATE_CHECK': '1', 'EKD_DISABLE_OS_KEYCHAIN': '1'}


def probe_version(staging, version):
    try:
        result = subprocess.run([str(staging / EXE), '--version'], cwd=staging, env=isolated_env(),
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=10, check=True)
        if result.stdout.decode('utf-8').strip() == version:
            return
    except (OSError, subprocess.SubprocessError, UnicodeError):
        pass
    raise Failure(4, '上游程序 --version 与目标版本不符')
