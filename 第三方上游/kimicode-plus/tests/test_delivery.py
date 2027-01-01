from contextlib import nullcontext, redirect_stdout
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import StringIO
from pathlib import Path
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import Mock, patch

DELIVERY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DELIVERY))

import core
import plugins
import start
from winhost import Process, Snapshot, identity, runtime_anchor


def fixture(root):
    delivery = root / core.UPSTREAM
    delivery.mkdir(parents=True)
    for name in core.REQUIRED:
        path = delivery / name
        path.parent.mkdir(exist_ok=True)
        path.touch()
    lock = core.load_lock(DELIVERY / core.LOCK)
    core.atomic_json(delivery / core.LOCK, lock)
    config = core.read_json(DELIVERY / 'plugins.json')
    core.atomic_json(delivery / 'plugins.json', config)
    for item in config['items']:
        package = root / core.PACKAGES / item['dir']
        package.mkdir(parents=True)
        (package / 'renderer.js').write_text('export {};\n', encoding='utf-8')
        core.atomic_json(package / 'plugin.json', {'id': item['id'], 'apiVersion': 2, 'version': '1.2.3',
                                                   'entry': {'renderer': 'renderer.js'},
                                                   'hostVersions': ['1.9.0'], 'capabilities': ['storage']})
    return delivery, lock, config['items']


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.delivery, self.lock, self.items = fixture(self.root)
        self.output = StringIO()
        redirect = redirect_stdout(self.output)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)

    def test_local_check_valid_without_runtime(self):
        result = core.local_check(self.root)
        self.assertTrue(result['ok'], result)
        self.assertEqual(len(result['plugins']), 7)
        self.assertFalse((self.delivery / 'runtime').exists())
        self.assertFalse((self.delivery / 'logs').exists())

    def test_invalid_lock(self):
        core.atomic_json(self.delivery / core.LOCK, {**self.lock, 'archiveBytes': True})
        self.assertFalse(core.local_check(self.root)['ok'])

    def test_invalid_manifest_and_entry(self):
        plugin = self.root / core.PACKAGES / 'Git' / 'plugin.json'
        old = core.read_json(plugin)
        for broken in ({'id': 'kimipp.fake'}, {'entry': {'renderer': '../theme.js'}}, {'version': '1.2'}):
            with self.subTest(broken=broken):
                core.atomic_json(plugin, {**old, **broken})
                self.assertFalse(core.local_check(self.root)['ok'])

    def test_chinese_selection_and_menu(self):
        self.assertEqual([item['alias'] for item in plugins.select(self.items, 'Git,标题,Git')], ['Git', '标题'])
        self.assertEqual(plugins.numbers('7, 2,7', 7), [6, 1])
        for raw in ('MCP', '技能', 'Git,', '../Git'):
            with self.subTest(raw=raw), self.assertRaises(core.ValidationError):
                plugins.select(self.items, raw)
        with patch('plugins.status', return_value=0), patch('builtins.input', side_effect=['1', '1,5']), \
                patch('plugins.batch', return_value=0) as batch:
            plugins.run(plugins.parse(['--data-dir', str(self.root)]), self.delivery, self.root, Mock())
        self.assertEqual([item['alias'] for item in batch.call_args.args[1]], ['Git', '标题'])

    def test_offline_status_lists_local_versions(self):
        connect = Mock(side_effect=core.Failure(6, '离线'))
        self.assertEqual(plugins.status(self.items, self.root, connect), 6)
        self.assertIn('Git', self.output.getvalue())
        self.assertEqual(self.output.getvalue().count('本地 1.2.3'), 7)

    def test_other_core_blocks_daily_launch_before_and_after_confirmation(self):
        alternate = Process(12, 1, core.EXE, str(self.root / 'modified' / core.EXE), 1, 'time', 'owner')
        host = Process(21, 1, 'Kimi Code.exe', str(self.root / 'Kimi Code.exe'), 1, 'time', 'owner', 'official')
        occupied = Snapshot('owner', 1, (host, alternate), {})
        idle = Snapshot('owner', 1, (host,), {})
        launch = Mock()
        with patch('start.operation_lock', return_value=nullcontext()), patch('start.verified_exe'), \
                patch.object(Snapshot, 'official', return_value=host), \
                patch('start.confirm') as confirm, patch('start.private_data'):
            for snapshots in ([occupied], [idle, occupied]):
                with self.subTest(snapshots=snapshots):
                    with self.assertRaisesRegex(core.Failure, '请先退出正在运行的其它增强核心（含旧修改版）再启动上游') as exc:
                        start.run(0, self.delivery, self.root / 'data', Mock(side_effect=snapshots), launch)
                    self.assertEqual(exc.exception.code, 5)
            confirm.assert_called_once()
        launch.assert_not_called()

    def test_ready_but_attach_failed(self):
        with self.assertRaises(core.Failure) as exc:
            start.validate_ready({'host': {'status': 'installed', 'hostPid': 11, 'daily': True},
                                  'hostError': 'fake failure'}, Mock(pid=11))
        self.assertEqual(exc.exception.code, 6)

    def test_port_conflict_is_a_distinct_error(self):
        sock = Mock()
        sock.__enter__ = Mock(return_value=sock)
        sock.__exit__ = Mock(return_value=False)
        sock.bind.side_effect = OSError('occupied')
        with patch('start.socket.socket', return_value=sock), self.assertRaises(core.Failure) as exc:
            start.check_port(4444)
        self.assertEqual(exc.exception.code, 5)

    def test_identity_anchors_only_the_requested_instance(self):
        data = self.root / 'data'
        data.mkdir()
        runtime = {'url': 'http://127.0.0.1:4321', 'pairingToken': 'a' * 64, 'pid': 11,
                   'version': self.lock['version']}
        record = data / 'runtime.json'
        core.atomic_json(record, runtime)
        exe = self.delivery / 'runtime' / core.EXE
        process = Process(11, 1, core.EXE, str(exe), 1, 'time', 'owner')
        other = replace(process, pid=12, path=str(self.root / 'modified' / core.EXE))
        listeners = {('127.0.0.1', 4321): {11}, ('127.0.0.1', 4322): {12}}
        view = Snapshot('owner', 1, (process, other), listeners)
        inspect = Mock(return_value=view)

        def connect():
            return identity(data, self.lock, runtime['url'], self.delivery, inspect)

        with patch('winhost.verified_exe', return_value=exe):
            self.assertEqual(connect(), (runtime['url'], runtime['pairingToken'], 11, 'time'))
            inspect.assert_called_once_with(11)
            for bad in (replace(view, processes=(replace(process, path=other.path), other)),
                        replace(view, processes=(replace(process, owner='other'), other)),
                        replace(view, processes=(replace(process, session=2), other)),
                        replace(view, listeners={('127.0.0.1', 4321): {12}}),
                        replace(view, listeners={**listeners, ('0.0.0.0', 4321): {12}})):
                with self.subTest(view=bad), self.assertRaises(core.Failure) as exc:
                    inspect.return_value = bad
                    connect()
                self.assertEqual(exc.exception.code, 6)
            inspect.return_value = view
            for wrong in ({'version': '0.0.0'}, {'pid': 12}, {'url': 'http://127.0.0.1:4322'}, {'pairingToken': 'x'}):
                with self.subTest(field=next(iter(wrong))), self.assertRaises(core.Failure) as exc:
                    core.atomic_json(record, {**runtime, **wrong})
                    connect()
                self.assertEqual(exc.exception.code, 6)

    def test_loopback_http_reads_403_without_forcing_connection_close(self):
        requests = []

        class Handler(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'
            log_message = Mock()

            def do_POST(self):
                requests.append((self.path, self.headers.get('Connection'), self.rfile.read(2)))
                response = b'{"error":{"code":"PERMISSION_DENIED"}}'
                self.send_response(403)
                self.send_header('Content-Length', str(len(response)))
                self.end_headers()
                self.wfile.write(response)

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            server.timeout = 5
            listener = Thread(target=server.handle_request, daemon=True)
            listener.start()
            try:
                with self.assertRaises(core.APIError) as exc:
                    core.http_json(f'http://127.0.0.1:{server.server_port}', 'POST', '/plugins/install', {})
                self.assertEqual((exc.exception.status, exc.exception.reason), (403, 'PERMISSION_DENIED'))
            finally:
                listener.join(5)
            self.assertFalse(listener.is_alive())
        self.assertEqual(requests, [(core.API + '/plugins/install', None, b'{}')])

    def test_401_read_repairs_once_and_403_never_retries(self):
        requests = []

        def request(url, method, path, body, token=None, timeout=5):
            requests.append((method, path, token))
            if path == '/pair':
                number = sum(1 for _, suffix, _ in requests if suffix == '/pair')
                return {'sessionToken': str(number) * 64, 'permissions': body['permissions'],
                        'expiresAt': (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()}
            if method == 'POST':
                raise core.APIError(403)
            if token == '1' * 64:
                raise core.APIError(401)
            return {'status': 'OK'}

        anchor = ('http://127.0.0.1:4321', 'a' * 64, 11, 'start')
        verify = Mock(return_value=anchor)
        client = core.Client(verify, lambda: anchor[:3], True, request)
        verify.assert_called_once_with()
        self.assertEqual(client.call('GET', '/health'), {'status': 'OK'})
        with self.assertRaises(core.APIError) as exc:
            client.call('POST', '/plugins/install', {})
        self.assertEqual(exc.exception.status, 403)
        self.assertEqual([path for _, path, _ in requests], ['/pair', '/health', '/pair', '/health', '/plugins/install'])
        self.assertEqual(verify.call_count, 2)

    def test_runtime_change_stops_client_before_sending_credentials(self):
        data = self.root / 'data'
        data.mkdir()
        record = data / 'runtime.json'
        fields = {'url': 'http://127.0.0.1:4321', 'pairingToken': 'a' * 64, 'pid': 11, 'version': self.lock['version']}
        core.atomic_json(record, fields)
        verify = Mock(return_value=(*runtime_anchor(data, self.lock), 'start'))
        request = Mock()
        client = core.Client(verify, lambda: runtime_anchor(data, self.lock), request=request)
        for _ in range(5):
            client.check()
        verify.assert_called_once_with()
        core.atomic_json(record, {**fields, 'pid': 12})
        with self.assertRaises(core.Failure) as exc:
            client.call('POST', '/plugins/install', {})
        self.assertEqual(exc.exception.code, 6)
        self.assertEqual(verify.call_count, 2)
        request.assert_not_called()

    def test_timeout_is_read_back_and_never_replays_write(self):
        fake = Mock()
        fake.health.return_value = {'safeMode': False}
        fake.call.side_effect = [core.APIError(), {'id': 'kimipp.git', 'version': '1.2.3', 'enabled': False}]
        manager = plugins.Manager(fake, self.lock, self.root)
        with self.assertRaisesRegex(plugins.PluginError, '结果不确定'):
            manager.write('POST', '/install', {}, 'kimipp.git')
        self.assertEqual([call.args[0] for call in fake.call.call_args_list], ['POST', 'GET'])

    def test_preview_rejects_forged_id_and_no_consent_sends_no_write(self):
        fake = Mock()
        fake.health.return_value = {'safeMode': False}
        fake.call.return_value = {'id': 'kimipp.forged', 'version': '1.2.3', 'apiVersion': 2, 'source': 'LOCAL',
                                  'installed': False, 'compatible': True, 'hostVersions': ['1.9.0'],
                                  'capabilities': ['storage'], 'packageDigest': 'a' * 64}
        manager = plugins.Manager(fake, self.lock, self.root)
        item = self.items[0]
        with self.assertRaises(plugins.PluginError):
            manager.preview(item, {}, {}, {'hostVersion': ''})
        fake.call.return_value['id'] = item['id']
        with patch.object(manager, 'listing', return_value=({'safeMode': False, 'hostVersion': ''}, {})), \
                patch.object(manager, 'watches', return_value={}), patch.object(manager, 'install') as install, \
                patch('builtins.input', side_effect=EOFError):
            with self.assertRaises(core.Failure) as exc:
                plugins.batch(manager, [item], 'install')
        self.assertEqual(exc.exception.code, 8)
        install.assert_not_called()


if __name__ == '__main__':
    unittest.main()
