from contextlib import redirect_stdout
from functools import partial
from io import BytesIO, StringIO
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import zipfile

DELIVERY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DELIVERY))

import core
import release_io
import sync
import transaction
from winhost import Process, Snapshot, refuse_switch


class SyncTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.u = Path(temp.name)
        (self.u / 'cache').mkdir()
        self.old = self.make_release('0.2.37', b'old')
        self.new = self.make_release('0.2.38', b'new')
        core.atomic_json(self.u / core.LOCK, self.old)

    def make_release(self, version, payload):
        lock = {**core.load_lock(DELIVERY / core.LOCK), 'version': version}
        bundle = BytesIO()
        import hashlib
        with zipfile.ZipFile(bundle, 'w') as archive:
            for name in core.FILES:
                archive.writestr(name, payload if name == core.EXE else b'fixture')
        data = bundle.getvalue()
        lock.update(archiveSha256=hashlib.sha256(data).hexdigest(), archiveBytes=len(data),
                    exeSha256=hashlib.sha256(payload).hexdigest())
        path = release_io.archive_path(self.u / 'cache', lock)
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
        return lock

    def unpack(self, lock, destination):
        destination.mkdir(exist_ok=True)
        release_io.unpack(release_io.archive_path(self.u / 'cache', lock), destination, lock['exeSha256'])

    def test_relative_latest_and_foreign_target(self):
        opener = Mock()
        reply = SimpleNamespace(status=307, headers={'Location': '/wssz527/kimicode-plus/-/releases/tag/v0.2.38'}, close=Mock())
        opener.open.return_value = reply
        source = release_io.ReleaseSource('cnb', opener=opener)
        self.assertEqual(source.latest(), '0.2.38')
        self.assertEqual(opener.open.call_args.args[0].get_method(), 'HEAD')
        reply.headers['Location'] = 'https://foreign.example/wssz527/kimicode-plus/-/releases/tag/v0.2.38'
        with self.assertRaises(release_io.NetworkError):
            source.latest()

    def test_cnb_asset_redirect_is_limited_to_the_official_download_endpoint(self):
        asset = 'https://asset.cnb.cool/assets/t/' + 'a' * 27
        opener = Mock()
        reply = SimpleNamespace(status=200, close=Mock())
        opener.open.side_effect = [SimpleNamespace(status=302, headers={'Location': asset}, close=Mock()), reply]
        source = release_io.ReleaseSource('cnb', opener=opener)
        self.assertIs(source.again(lambda: source.asset('0.2.38', 'SHA256SUMS')), reply)
        self.assertEqual(opener.open.call_args.args[0].full_url, asset)
        for wrong_source, url in (('github', asset), ('cnb', asset.replace('https:', 'http:')),
                                  ('cnb', asset.replace('cnb.cool', 'cnb.cool.example')),
                                  ('cnb', asset.replace('/assets/t/', '/assets/')),
                                  ('cnb', asset + '?redirect=1'), ('cnb', asset + '#fragment')):
            with self.subTest(source=wrong_source, url=url):
                self.assertFalse(release_io.allowed_download(wrong_source, '0.2.38', 'SHA256SUMS', url))

    def test_network_failure_falls_back_at_same_version(self):
        fail = Mock(source='github')
        fail.evidence.side_effect = release_io.NetworkError('timeout')
        fail.download.side_effect = release_io.NetworkError('timeout')
        good = Mock(source='cnb')
        good.evidence.return_value = ('b' * 64, 'SHA256SUMS', 20)
        part = self.u / 'cache/test.part'
        part.write_bytes(b'fixture')
        good.download.return_value = part, 'b' * 64, 20
        _, lock = sync.acquire(self.u / 'cache', '0.2.39', [fail, good])
        self.assertEqual(lock['version'], '0.2.39')
        self.assertEqual(lock['source'], 'cnb')
        for src in (fail, good):
            src.download.assert_called_once_with(self.u / 'cache', '0.2.39', 'b' * 64, 20)

    def test_conflicting_official_digests_stop_before_download(self):
        sources = [Mock(source=name) for name in ('github', 'cnb')]
        for src, digest in zip(sources, ('a' * 64, 'b' * 64)):
            src.evidence.return_value = (digest, 'SHA256SUMS', 9)
        with self.assertRaises(core.Failure) as exc:
            sync.acquire(self.u / 'cache', '0.2.39', sources)
        self.assertEqual(exc.exception.code, 4)
        for src in sources:
            src.download.assert_not_called()

    def test_cache_checksum_and_zip_slip_denied(self):
        path = release_io.archive_path(self.u / 'cache', self.old)
        path.write_bytes(b'wrong digest')
        with self.assertRaises(core.Failure) as exc:
            release_io.validated_archive(path, self.old)
        self.assertEqual(exc.exception.code, 4)
        with zipfile.ZipFile(path, 'w') as archive:
            for name in (*core.FILES[:-1], '../escape.txt'):
                archive.writestr(name, b'data')
        stage = self.u / 'stage'
        stage.mkdir()
        with self.assertRaises(core.Failure):
            release_io.unpack(path, stage)
        self.assertFalse((self.u / 'escape.txt').exists())
        self.assertFalse(any(stage.iterdir()))

    def test_switch_and_rollback_keep_revalidated_archives(self):
        tx = transaction.Transaction(self.u)
        self.unpack(self.old, tx.runtime)
        stage = tx.new_stage()
        self.unpack(self.new, stage)
        tx.switch(stage, self.old, self.new, True, lambda: None)
        self.assertEqual(core.load_lock(tx.lock_path), self.new)
        self.assertEqual(tx.previous(), self.old)
        stage = tx.new_stage()
        self.unpack(tx.previous(), stage)
        tx.switch(stage, self.new, self.old, True, lambda: None)
        self.assertEqual(core.load_lock(tx.lock_path), self.old)
        self.assertTrue(transaction.check_runtime(tx.runtime, self.old))
        self.assertEqual(tx.previous(), self.new)
        self.assertFalse(tx.record.exists())

    def test_other_directory_core_allows_sync_and_rollback_without_signals(self):
        tx = transaction.Transaction(self.u)
        self.unpack(self.old, tx.runtime)
        tx.set_previous(self.new)
        data = self.u / 'data'
        data.mkdir()
        alternate = Process(11, 1, core.EXE, str(self.u / 'modified' / core.EXE), 1, 'time', 'owner')
        core.atomic_json(data / 'runtime.json', {'pid': alternate.pid})
        inspect = Mock(return_value=Snapshot('owner', 1, (alternate,), {}))
        guard = partial(refuse_switch, inspect=inspect)
        with patch('sync.confirm'), patch('os.kill') as signal, patch('subprocess.Popen') as launch:
            for words, expected in ((['--version', '0.2.38'], self.new), (['--rollback'], self.old)):
                with self.subTest(words=words), redirect_stdout(StringIO()) as output:
                    sync.run(sync.parse(words), self.u, data, guard, probe=Mock())
                    self.assertEqual(core.load_lock(tx.lock_path), expected)
                    self.assertTrue(transaction.check_runtime(tx.runtime, expected))
                    self.assertEqual(output.getvalue().count('其它目录的增强核心'), 1)
        self.assertEqual([call.args for call in inspect.call_args_list], [(alternate.pid,)] * 4)
        signal.assert_not_called()
        launch.assert_not_called()

    def test_switch_blocks_target_path_and_unresolved_target_candidates(self):
        exe = self.u / 'runtime' / core.EXE
        data = self.u / 'data'
        for path, session in ((str(exe), 2), (None, 1), (core.EXE, 2)):
            process = Process(11, 1, core.EXE, path, session, 'time', 'owner')
            inspect = Mock(return_value=Snapshot('owner', 1, (process,), {}))
            with self.subTest(path=path, session=session):
                with self.assertRaises(core.Failure) as exc:
                    refuse_switch(self.u, data, inspect)
                self.assertEqual(exc.exception.code, 5)

    def test_runtime_marker_checks_pid_without_blocking_a_stale_record(self):
        data = self.u / 'data'
        data.mkdir()
        core.atomic_json(data / 'runtime.json', {'pid': 11})
        inspect = Mock(return_value=Snapshot('owner', 1, (), {}))
        self.assertFalse(refuse_switch(self.u, data, inspect))
        inspect.assert_called_once_with(11)
        for path in (str(self.u / 'runtime' / core.EXE), None):
            process = Process(11, 1, 'recorded-process.exe', path, 2, 'time', 'owner')
            inspect.return_value = Snapshot('owner', 1, (process,), {})
            with self.subTest(path=path), self.assertRaises(core.Failure) as exc:
                refuse_switch(self.u, data, inspect)
            self.assertEqual(exc.exception.code, 5)

    def test_each_precommit_rename_failure_restores_old(self):
        tx = transaction.Transaction(self.u)
        self.unpack(self.old, tx.runtime)
        original = os.replace
        for match in ('backup-', 'runtime', 'previous.json', core.LOCK):
            with self.subTest(match=match):
                stage = tx.new_stage()
                self.unpack(self.new, stage)
                triggered = False

                def fail_once(src, dst):
                    nonlocal triggered
                    if Path(dst).name.startswith(match) and not triggered:
                        triggered = True
                        raise OSError('simulated interruption')
                    return original(src, dst)

                with patch.object(transaction.os, 'replace', side_effect=fail_once), self.assertRaises(core.Failure) as exc:
                    tx.switch(stage, self.old, self.new, True, lambda: None)
                self.assertTrue(triggered)
                self.assertEqual(exc.exception.code, 5)
                self.assertEqual(core.load_lock(tx.lock_path), self.old)
                self.assertTrue(transaction.check_runtime(tx.runtime, self.old))
                self.assertFalse(tx.record.exists())

    def test_ambiguous_recovery_keeps_both_copies(self):
        tx = transaction.Transaction(self.u)
        stage = tx.new_stage()
        backup = tx.cache / ('backup-' + 'a' * 32)
        self.unpack(self.new, stage)
        self.unpack(self.old, backup)
        self.unpack(self.old, tx.runtime)
        core.atomic_json(tx.record, {'schema': 1, 'phase': 'saved-old', 'oldInstalled': True,
                                    'old': self.old, 'new': self.new, 'previous': None,
                                    'staging': stage.name, 'backup': backup.name})
        with self.assertRaises(core.Failure) as exc:
            tx.recover()
        self.assertEqual(exc.exception.code, 5)
        self.assertTrue(stage.exists() and backup.exists() and tx.record.exists())


if __name__ == '__main__':
    unittest.main()
