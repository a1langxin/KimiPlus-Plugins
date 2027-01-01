from contextlib import contextmanager, redirect_stdout
from io import StringIO
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

from core import (APIError, Client, EXE, FILES, LOCK, PACKAGES, REQUIRED, SUITE, U, UPSTREAM, Failure,
                  atomic_json, exists, http_json, load_items, load_lock, local_check, plugin_manifest, read_json,
                  safe_path)
from plugins import Manager, checked_plugin, parse, run
from release_io import archive_path, isolated_env, validated_archive
from start import ready_event, stop_child
from transaction import check_runtime
from winhost import identity, private_data, runtime_anchor, snapshot

PIN = {
    'schema': 1, 'repository': 'wssz527/kimicode-plus', 'target': 'windows-amd64', 'version': '0.2.39',
    'source': 'github', 'verification': 'SHA256SUMS', 'archiveBytes': 10275408,
    'archiveSha256': 'c9af1697c5ba670fc589da8d8b71864e1e3df83e591cbb3ca4a7eefe215c53a6',
    'exeSha256': '8f966dbd84724a525f82674a55551fb01fe6ea78aa8ccb4b850b338181b6f548',
}
PREVIOUS = '0.2.38'


def require(condition, message):
    if not condition:
        raise Failure(7, message)


def copy_tree(source, target):
    safe_path(source, 'dir')
    target.mkdir()
    for path in source.iterdir():
        safe_path(path)
        if path.is_dir():
            copy_tree(path, target / path.name)
        else:
            shutil.copyfile(safe_path(path, 'file'), target / path.name)


class Fixture:
    def __init__(self, batch):
        self.batch = batch
        self.root = batch / '套件 镜像'
        self.delivery = self.root / UPSTREAM
        self.data = batch / '空数据'
        self.workspace = batch / '隔离项目'
        self.items = load_items(SUITE)
        self.paths = {str(self.root / PACKAGES / item['dir']) for item in self.items}
        self.ids = {item['id'] for item in self.items}
        self.allowed = {('POST', '/pair'), ('GET', '/health'), ('GET', '/plugins'),
                        ('GET', '/plugins/dev-watch'), ('POST', '/plugins/preview'), ('POST', '/plugins/install')}
        for plugin_id in self.ids:
            route = '/plugins/' + plugin_id
            self.allowed.update({('GET', route), ('POST', route + '/enable'), ('POST', route + '/disable'),
                                 ('POST', route + '/dev-watch'), ('DELETE', route + '/dev-watch')})
        self.trace = []
        self.child = None
        self.url = None
        self.initial_hosts = ()
        self.env = isolated_env()
        for key in ('USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR'):
            path = batch / key.lower()
            path.mkdir()
            self.env[key] = str(path)
        self.env['PYTHONDONTWRITEBYTECODE'] = '1'
        self.env.pop('PYTHONOPTIMIZE', None)
        self.workspace.mkdir()
        self.delivery.mkdir(parents=True)
        (self.root / PACKAGES).mkdir()
        for name in REQUIRED:
            target = self.delivery / name
            target.parent.mkdir(exist_ok=True)
            shutil.copyfile(safe_path(U / name, 'file'), target)
        for item in self.items:
            copy_tree(SUITE / PACKAGES / item['dir'], self.root / PACKAGES / item['dir'])
        checked = local_check(self.root)
        require(checked['ok'] and checked.get('lock') == PIN, '镜像交付文件或锁定版本验证失败')

    def sync(self, *args, response='', installed):
        print('发行镜像：' + ' '.join(args), flush=True)
        env = {**os.environ, **self.env, 'KIMIPP_PYTHON': str(safe_path(Path(sys.executable), 'file'))}
        env.pop('PYTHONOPTIMIZE', None)
        entry = safe_path(self.delivery / '同步上游.cmd', 'file')
        shell = safe_path(Path(os.environ['SystemRoot']) / 'System32/cmd.exe', 'file')
        require(not any(ch in str(entry) for ch in '%"\r\n'), '镜像批处理路径含不安全的 CMD 字符')
        quoted_command = '""' + str(entry) + '" ' + ' '.join(args) + '"'
        result = subprocess.run(f'"{shell}" /d /s /v:off /c {quoted_command}', executable=str(shell), cwd=self.root,
                                env=env, input=response.encode('ascii'), stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, timeout=480)
        if result.returncode:
            print(result.stdout.decode('utf-8', errors='replace')[-1000:].strip(), file=sys.stderr)
            raise Failure(result.returncode, '隔离同步、版本切换或回退被阻断')
        lock = load_lock(self.delivery / LOCK)
        require(lock['version'] == installed, '同步后发行版本不符')
        require(check_runtime(self.delivery / 'runtime', lock), '镜像运行目录无效')
        require(set(FILES) == {p.name for p in (self.delivery / 'runtime').iterdir()}, '镜像包文件不符')
        zip_path = archive_path(self.delivery / 'cache', lock)
        validated_archive(zip_path, lock)
        return zip_path

    def verify_releases(self):
        archive = self.sync('--version', PIN['version'], installed=PIN['version'])
        original = archive.stat().st_mtime_ns
        self.sync('--locked', installed=PIN['version'])
        require(archive.stat().st_mtime_ns == original, '锁定同步未复用已验缓存')
        self.sync('--version', PREVIOUS, response='YES\n', installed=PREVIOUS)
        require(load_lock(self.delivery / 'cache/previous.json') == PIN, '上一版指针未保留已验证锁')
        self.sync('--rollback', installed=PIN['version'])
        require(load_lock(self.delivery / 'cache/previous.json')['version'] == PREVIOUS, '回退后指针未互换')
        require(load_lock(self.delivery / LOCK) == PIN, 'HTTP 阶段拒绝非锁定测试版本')

    def hosts(self):
        return tuple(sorted((p.pid, p.parent, p.started, p.path or '') for p in snapshot().processes
                            if p.name.casefold() == 'kimi code.exe'))

    def current(self):
        require(self.child is not None and self.child.poll() is None and self.url is not None, '隔离核心未运行')
        verified = identity(self.data, PIN, self.url, self.delivery)
        require(verified[2] == self.child.pid, '运行 PID 不属于隔离子进程')
        return verified

    @contextmanager
    def server(self):
        require(load_lock(self.delivery / LOCK) == PIN and check_runtime(self.delivery / 'runtime', PIN),
                '隔离启动仅允许当前锁定版本')
        require(not exists(self.data), '隔离数据目录必须是全新目录')
        private_data(self.data, empty=True)
        require(self.data.parent == self.batch and self.workspace.parent == self.batch
                and self.root.parent == self.batch and not any(self.data.iterdir()), '隔离目录预检失败')
        safe_path(self.workspace, 'dir')
        self.initial_hosts = self.hosts()
        core = safe_path(self.delivery / 'runtime' / EXE, 'file')
        args = [str(core), '--data-dir', str(self.data), '--port', '0', '--workspace', str(self.workspace)]
        print('启动临时无宿主核心。', flush=True)
        try:
            self.child = subprocess.Popen(args, cwd=self.workspace, env=self.env, stdin=subprocess.DEVNULL,
                                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                          creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
            event = ready_event(self.child)
            require('host' not in event and 'hostError' not in event and event.get('version') == PIN['version'],
                    '隔离核心报告了宿主附着或版本不符')
            self.url = event.get('url')
            health = self.manager(False).health
            require(all(module.get('id') != 'native-host' for module in health.get('modules', [])), '隔离核心初始化了原生宿主服务')
            self.check_host()
            yield
            self.check_host()
        finally:
            if self.child is not None:
                try:
                    stop_child(self.child, self.data, force_isolated=True)
                finally:
                    self.child.stdout.close()
                require(self.child.returncode == 0, '隔离核心未正常退出')

    def check_host(self):
        require(not exists(self.data / 'attach-state.json') and not exists(self.data / 'update-restart.json'),
                '隔离数据记录出现桌面附着或重启')
        require(self.hosts() == self.initial_hosts, '验收过程中检测到官方客户端进程变化')

    def request(self, url, method, suffix, body=None, token=None, timeout=5):
        require(url == self.url and (method, suffix) in self.allowed, 'HTTP 验收请求不在固定白名单')
        if suffix in ('/plugins/preview', '/plugins/install'):
            require(isinstance(body, dict) and body.get('root') in self.paths, '插件路径超出隔离镜像范围')
            safe_path(Path(body['root']), 'dir')
        if method == 'POST' and suffix.endswith('/dev-watch'):
            require(isinstance(body, dict) and body.get('sourceDir') in self.paths, '监听路径超出隔离镜像范围')
            safe_path(Path(body['sourceDir']), 'dir')
        require(self.child is not None and self.child.poll() is None, '禁止向已退出的核心地址发请求')
        try:
            result = http_json(url, method, suffix, body, token, timeout)
        except APIError as exc:
            self.trace.append((method, suffix, exc.status))
            if exc.uncertain:
                cause = type(exc.__context__).__name__
                print(f'HTTP {method} {suffix}：{exc.status} {exc.reason} ({cause})', file=sys.stderr)
            raise
        self.trace.append((method, suffix, 201 if method == 'POST' and suffix == '/plugins/install' else 200))
        return result

    def manager(self, write):
        client = Client(self.current, lambda: runtime_anchor(self.data, PIN, self.url),
                        write=write, request=self.request)
        return Manager(client, PIN, self.root)

    def plugin(self, directory):
        return next(item for item in self.items if item['dir'] == directory)

    def command(self, words, responses, expected=0):
        args = parse([*words, '--data-dir', str(self.data), '--core-url', self.url])
        captured = StringIO()
        with patch('sys.stdin', StringIO(responses)), redirect_stdout(captured):
            try:
                actual = run(args, self.delivery, self.root, connector=self.manager)
            except Failure as exc:
                actual = exc.code
                print(str(exc))
        if actual != expected:
            print(captured.getvalue()[-1000:], file=sys.stderr)
        require(actual == expected, f'管理命令 {words} 返回 {actual}，预期 {expected}')
        print(f'管理命令 {" ".join(words)}：退出 {actual}。', flush=True)

    def auth_denials(self):
        def denied(action, status, reason):
            try:
                action()
            except APIError as exc:
                require((exc.status, exc.reason) == (status, reason), f'预期 {status} {reason}，收到 {exc}')
                return
            raise Failure(7, f'请求应被拒绝：{status} {reason}')

        denied(lambda: self.request(self.url, 'GET', '/health'), 401, 'AUTH_REQUIRED')
        item = self.plugin('Git')
        root = self.root / PACKAGES / item['dir']
        body = {'root': str(root)}
        read = self.manager(False)
        denied(lambda: read.call('POST', '/install', body), 403, 'PERMISSION_DENIED')
        write = self.manager(True)
        before = write.listing()[1]
        preview = write.call('POST', '/preview', body)
        require(bool(preview.get('privilegedCapabilities')), '高权限测试插件未声明高权限')
        valid = {**body, 'packageDigest': preview['packageDigest'], 'capabilities': preview['capabilities']}
        invalid = [({k: v for k, v in valid.items() if k != 'capabilities'}, 'PLUGIN_CONSENT_REQUIRED'),
                   ({k: v for k, v in valid.items() if k != 'packageDigest'}, 'PLUGIN_PACKAGE_DIGEST_REQUIRED'),
                   (valid, 'PLUGIN_PRIVILEGED_CONFIRM_REQUIRED'),
                   ({**valid, 'capabilities': ['ui:message'], 'confirmPrivileged': True}, 'PLUGIN_CAPABILITY_UNDECLARED')]
        for request, reason in invalid:
            denied(lambda: write.call('POST', '/install', request), 400, reason)
        changed = root / 'accept-test-marker.txt'
        with changed.open('x', encoding='utf-8') as stream:
            stream.write('change after preview\n')
        try:
            denied(lambda: write.call('POST', '/install', {**valid, 'confirmPrivileged': True}), 409, 'PLUGIN_PACKAGE_CHANGED')
        finally:
            changed.unlink()
        require(write.listing()[1] == before, '权限拒绝导致核心安装状态发生变化')

    def exercise(self):
        read = self.manager(False)
        before = read.listing()[1]
        start = len(self.trace)
        agree = '\nYES\n' + 'YES\n' * 7
        self.command(['install'], agree)
        install_trace = self.trace[start:]
        require(install_trace.count(('POST', '/plugins/preview', 200)) == 7, '缺少七次成功预览')
        require(install_trace.count(('POST', '/plugins/install', 201)) == 7, '缺少七次 HTTP 201 安装')
        last_preview = max(i for i, row in enumerate(install_trace) if row == ('POST', '/plugins/preview', 200))
        for item in self.items:
            key = item['id']
            route = '/plugins/' + key
            enabled_at = install_trace.index(('POST', route + '/enable', 200))
            require(any(row == ('POST', '/plugins/install', 201) for row in install_trace[last_preview + 1:enabled_at])
                    and ('GET', route, 200) in install_trace[enabled_at + 1:], f'{key} 缺少完整安装与回读顺序')
        after = read.listing()[1]
        require((set(after) - self.ids) == (set(before) - self.ids), '非白名单插件发生增删')
        require(not read.watches(), '常规安装意外启用了开发监听')
        for item in self.items:
            manifest = plugin_manifest(self.root, item)
            checked_plugin(after[item['id']], item['id'], manifest['version'], manifest.get('capabilities', []), True)
        git, title = (self.plugin(name) for name in ('Git', '自定义模型标题'))
        self.command(['disable', '--only', 'Git'], 'YES\n')
        require(read.listing()[1][git['id']]['enabled'] is False, 'Git 未停用')
        self.command(['enable', '--only', 'Git'], 'YES\n')
        self.command(['install', '--only', 'Git'], agree)
        reinstalled = read.listing()[1]
        require(reinstalled[git['id']]['revision'] > after[git['id']]['revision'], '同版重装 revision 未更新')
        changed = {git['id'], title['id']}
        for item in (git, title):
            package = self.root / PACKAGES / item['dir']
            path = package / 'plugin.json'
            data = read_json(path)
            pieces = data['version'].split('.')
            data['version'] = '.'.join([*pieces[:2], str(int(pieces[2]) + 1)])
            atomic_json(path, data)
        self.command(['update', '--only', 'Git,标题'], agree)
        updated = read.listing()[1]
        for key in changed:
            require(updated[key]['revision'] > reinstalled[key]['revision']
                    and updated[key]['version'] != reinstalled[key]['version'], f'{key} 更新后版本或 revision 未变')
            matches = [item for item in self.items if item['id'] == key]
            source_manifest = read_json(self.root / PACKAGES / matches[0]['dir'] / 'plugin.json')
            installed_manifest = read_json(self.data / 'plugins' / key / 'plugin.json')
            require(installed_manifest == source_manifest, f'{key} 更新后的内容与预览源不同')
        require(({key: value['revision'] for key, value in updated.items() if key not in changed}
                 == {key: value['revision'] for key, value in reinstalled.items() if key not in changed}), '子集更新触及其它插件')
        middle = self.plugin('聊天图片内联预览')
        path = self.root / PACKAGES / middle['dir'] / 'plugin.json'
        data = read_json(path)
        atomic_json(path, {**data, 'entry': {'renderer': 'missing.js'}})
        try:
            self.command(['update', '--only', 'Git,图片,标题'], agree, expected=7)
        finally:
            atomic_json(path, data)
        tail = read.listing()[1]
        require(tail[title['id']]['revision'] > updated[title['id']]['revision'] and
                tail[middle['id']]['revision'] == updated[middle['id']]['revision'], '中间包失败阻断了后续或替换了坏包')
        self.command(['install', '--only', 'Git', '--dev-watch'], agree)
        require(set(read.watches()) == {git['id']}, '仅 Git 应启动开发监听')
        self.command(['watch-off', '--only', 'Git'], 'YES\n')
        require(not read.watches(), 'Git 开发监听未停止')


def acceptance():
    require(os.name == 'nt' and sys.version_info >= (3, 10), '隔离验收需要 Windows 与 Python 3.10+')
    require(load_lock(U / LOCK) == PIN, '本验收仅开放当前已审查的版本锁')
    test_root = safe_path(SUITE / '测试文件夹')
    test_root.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='kimipp-accept-', dir=test_root) as temp:
        fixture = Fixture(Path(temp))
        fixture.verify_releases()
        with fixture.server():
            fixture.auth_denials()
            fixture.exercise()
    print('隔离发行切换、回退、无宿主 HTTP 授权和七插件回读验收通过。')
