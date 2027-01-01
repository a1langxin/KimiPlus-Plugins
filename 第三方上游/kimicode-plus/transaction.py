import os
from pathlib import Path
import re
import shutil
import tempfile
from uuid import uuid4

from core import (EXE, FILES, HASH, LOCK, VERSION, Failure, ValidationError, atomic_json, exists,
                  load_lock, matches, read_json, safe_path, sha256, validate_lock)
from release_io import archive_name, archive_path, validated_archive

PHASES = ('prepared', 'saved-old', 'placed-new', 'saved-previous', 'committed')


def check_runtime(path, expected):
    if not exists(path):
        return False
    try:
        safe_path(path, 'dir')
        if {member.name for member in path.iterdir()} != set(FILES):
            raise ValueError
        for name in FILES:
            safe_path(path / name, 'file')
        if sha256(path / EXE) == expected['exeSha256']:
            return True
    except (OSError, ValueError, ValidationError):
        pass
    raise Failure(4, f'目录 {path.name} 的运行文件结构或 EXE 摘要不符')


class Transaction:
    def __init__(self, delivery):
        self.delivery = delivery
        self.cache = safe_path(delivery / 'cache', 'dir')
        self.runtime = delivery / 'runtime'
        self.lock_path = delivery / LOCK
        self.previous_path = self.cache / 'previous.json'
        self.record = self.cache / 'transaction.json'

    def previous(self):
        return load_lock(self.previous_path) if exists(self.previous_path) else None

    def set_previous(self, value):
        if value is None:
            safe_path(self.previous_path).unlink(missing_ok=True)
        else:
            atomic_json(self.previous_path, value)

    def new_stage(self):
        return Path(tempfile.mkdtemp(prefix='staging-', dir=self.cache))

    def paths(self, data):
        if (type(data.get('schema')) is not int or data['schema'] != 1 or data.get('phase') not in PHASES
                or type(data.get('oldInstalled')) is not bool
                or not matches(re.compile(r'staging-[a-z0-9_]{8,32}'), data.get('staging'))
                or not matches(re.compile(r'backup-[a-f0-9]{32}'), data.get('backup'))
                or set(data) != {'schema', 'phase', 'oldInstalled', 'staging', 'backup', 'old', 'new', 'previous'}):
            raise Failure(5, '切换事务格式无效，保留现有目录')
        validate_lock(data['old'])
        validate_lock(data['new'])
        if data['previous'] is not None:
            validate_lock(data['previous'])
        return (safe_path(self.cache / data['staging']), safe_path(self.cache / data['backup']))

    def recover(self):
        if not exists(self.record):
            return
        try:
            data = read_json(self.record)
            stage, backup = self.paths(data)
            old, new, had_old = data['old'], data['new'], data['oldInstalled']
            disk = load_lock(self.lock_path)
            if disk != old and disk != new:
                raise Failure(5, '当前发行锁与事务不符')
            staged = check_runtime(stage, new)
            backed = check_runtime(backup, old)
            present = exists(self.runtime)
            if backed and not had_old:
                raise Failure(5, '首次部署出现未知备份')
            previous = self.previous()
            target_previous = old if had_old else data['previous']
            if previous not in (data['previous'], target_previous):
                raise Failure(5, '上一版指针已发生未知变动')
            if disk == new and present and not staged:
                check_runtime(self.runtime, new)
                if had_old:
                    validated_archive(archive_path(self.cache, old), old)
                self.set_previous(target_previous)
                self.cleanup(backup)
                return
            if disk != old:
                raise Failure(5, '已提交发行锁与运行目录不匹配')
            if backed:
                if present:
                    if staged:
                        raise Failure(5, '运行目录和暂存目录同时存在，无法安全回滚')
                    check_runtime(self.runtime, new)
                    os.replace(self.runtime, stage)
                os.replace(backup, self.runtime)
            elif had_old:
                if not check_runtime(self.runtime, old):
                    raise Failure(5, '找不到可恢复的旧运行目录')
            elif present:
                if staged:
                    raise Failure(5, '首次部署有多个运行目录，无法安全回滚')
                check_runtime(self.runtime, new)
                os.replace(self.runtime, stage)
            self.set_previous(data['previous'])
            self.cleanup(stage)
        except (OSError, Failure) as exc:
            raise Failure(5, f'恢复事务失败，保留未判定目录：{exc}') from None

    def cleanup(self, directory):
        if exists(directory):
            shutil.rmtree(directory)
        self.record.unlink()

    def switch(self, stage, old, new, had_old, recheck):
        data = {'schema': 1, 'phase': 'prepared', 'staging': stage.name, 'backup': 'backup-' + uuid4().hex,
                'old': old, 'new': new, 'oldInstalled': had_old, 'previous': self.previous()}
        _, backup = self.paths(data)
        if exists(self.record) or exists(backup):
            raise Failure(5, '未完成事务或备份名冲突')
        recheck()
        if check_runtime(self.runtime, old) != had_old or not check_runtime(stage, new):
            raise Failure(5, '切换前运行目录已变化')
        if had_old:
            validated_archive(archive_path(self.cache, old), old)
        try:
            atomic_json(self.record, data)
            if had_old:
                os.replace(self.runtime, backup)
            self.mark(data, 'saved-old')
            os.replace(stage, self.runtime)
            self.mark(data, 'placed-new')
            self.set_previous(old if had_old else data['previous'])
            self.mark(data, 'saved-previous')
            atomic_json(self.lock_path, new)
            self.mark(data, 'committed')
        except (OSError, Failure) as exc:
            if exists(self.record):
                self.recover()
            raise Failure(5, f'发行切换中断，请重查当前版本：{exc}') from None
        self.recover()
        self.prune(new, self.previous())

    def mark(self, data, phase):
        data['phase'] = phase
        atomic_json(self.record, data)

    def prune(self, current, previous):
        keep = {archive_path(self.cache, lock) for lock in (current, previous) if lock}
        for version in self.cache.iterdir():
            if not matches(VERSION, version.name) or not version.is_dir():
                continue
            try:
                safe_path(version, 'dir')
                for hash_dir in version.iterdir():
                    if not matches(HASH, hash_dir.name) or not hash_dir.is_dir():
                        continue
                    safe_path(hash_dir, 'dir')
                    candidate = hash_dir / archive_name(version.name)
                    if candidate not in keep and exists(candidate) and list(hash_dir.iterdir()) == [candidate]:
                        safe_path(candidate, 'file')
                        if sha256(candidate) == hash_dir.name:
                            candidate.unlink()
                            hash_dir.rmdir()
                if not any(version.iterdir()):
                    version.rmdir()
            except (OSError, ValidationError):
                print(f'已完成切换，旧缓存 {version.name} 未能清理。')
