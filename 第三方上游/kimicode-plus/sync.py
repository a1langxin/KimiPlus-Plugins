import argparse
import os
import shutil
import sys

from core import (LOCK, REPOSITORY, TARGET, U, Failure, ValidationError, cli, confirm, daily_data,
                  exists, load_lock, operation_lock, safe_path, version_key)
from release_io import NetworkError, ReleaseSource, archive_path, probe_version, unpack, validated_archive
from transaction import Transaction, check_runtime
from winhost import refuse_switch


def parse(argv=None):
    parser = argparse.ArgumentParser(description='同步已发布的 Kimi Code++ Windows 成品')
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--version')
    action.add_argument('--locked', action='store_true')
    action.add_argument('--rollback', action='store_true')
    parser.add_argument('--source', choices=('auto', 'github', 'cnb'), default='auto')
    parser.add_argument('--timeout', type=int, default=30, help='每次读取闲置秒数（1–180）')
    parser.add_argument('--retries', type=int, default=2, help='额外重试次数（0–8）')
    parser.add_argument('--accept-recorded', action='store_true')
    args = parser.parse_args(argv)
    if not 1 <= args.timeout <= 180 or not 0 <= args.retries <= 8:
        parser.error('读取闲置秒数须为 1–180，额外重试次数须为 0–8')
    if args.accept_recorded and (args.locked or args.rollback):
        parser.error('--accept-recorded 仅用于首次固定未知版本')
    return args


def source_order(args):
    return ('github', 'cnb') if args.source == 'auto' else (args.source,)


def latest(sources):
    errors = []
    for source in sources:
        try:
            return source.latest()
        except NetworkError as exc:
            errors.append(str(exc))
    raise Failure(3, '无法解析稳定发布：' + '；'.join(errors))


def evidence(sources, version, known):
    offers, errors = {}, []
    digest = known['archiveSha256'] if known else None
    size = known['archiveBytes'] if known else None
    for source in sources:
        try:
            result = source.evidence(version)
        except NetworkError as exc:
            errors.append(str(exc))
            continue
        if result is None:
            continue
        other, mode, reported_size = result
        if digest and digest != other or size is not None and reported_size is not None and size != reported_size:
            raise Failure(4, f'{version} 发布摘要或大小与锁/另一来源冲突')
        digest = other
        size = size if size is not None else reported_size
        offers[source.source] = mode
    return digest, size, offers, errors


def acquire(cache, version, sources, known=None, allow_recorded=False, cache_only=False):
    if known:
        path = archive_path(cache, known)
        if exists(path) or cache_only:
            return validated_archive(path, known), known
    digest, size, offers, errors = evidence(sources, version, known)
    if not digest:
        if errors:
            raise Failure(3, '无法确定发布摘要：' + '；'.join(errors))
        if not allow_recorded or len(sources) != 2:
            raise Failure(4, '双源均无可用发布摘要时，须用 --source auto --accept-recorded 并二次确认')
        confirm(f'{version} 没有发布摘要，是否继续下载以记录实算值？')
    verification = next(iter(offers.values()), 'recorded')
    for source in sources:
        try:
            print(f'下载 {version}：{source.source}')
            part, actual, count = source.download(cache, version, digest, size)
        except NetworkError as exc:
            errors.append(str(exc))
            continue
        record = (known or {'schema': 1, 'repository': REPOSITORY, 'target': TARGET, 'version': version,
                            'source': source.source, 'verification': offers.get(source.source, verification),
                            'archiveSha256': actual, 'archiveBytes': count})
        try:
            if digest is None:
                print(f'实算 ZIP SHA-256：{actual}；大小 {count} 字节。')
                confirm('是否固定此内容为 recorded 版本并继续激活？')
            target = archive_path(cache, record)
            target.parent.mkdir(parents=True, exist_ok=True)
            safe_path(target)
            if exists(target):
                validated_archive(target, record)
            else:
                os.replace(part, target)
            return target, record
        finally:
            part.unlink(missing_ok=True)
    raise Failure(3, f'{version} 下载失败：' + '；'.join(errors))


def run(args, delivery=U, data=None, guard=refuse_switch, source_factory=ReleaseSource, probe=probe_version):
    if args.version is not None:
        version_key(args.version)
    data = daily_data() if data is None else data
    notified = False

    def recheck():
        nonlocal notified
        if guard(delivery, data) and not notified:
            print('提示：检测到其它目录的增强核心，发行同步和回退可继续。')
            notified = True

    def sources():
        return [source_factory(name, args.timeout, args.retries) for name in source_order(args)]

    print('预检发行锁、运行目录与进程占用…')
    with operation_lock(delivery):
        tx = Transaction(delivery)
        old = load_lock(delivery / LOCK)
        recheck()
        tx.recover()
        old = load_lock(delivery / LOCK)
        had_old = check_runtime(tx.runtime, old)
        previous = tx.previous()
        if args.rollback and previous is None:
            raise ValidationError('没有已验证的上一版，无法回退')
        candidates = sources()
        known = previous if args.rollback else old if args.locked else None
        wanted = known['version'] if known else args.version or latest(candidates)
        if known is None:
            known = next((lock for lock in (old, previous) if lock and lock['version'] == wanted), None)
        if had_old and known == old and not args.rollback:
            print(f'{wanted} 已校验，成功 0 / 跳过 1 / 失败 0；可双击启动上游。')
            return
        if version_key(wanted) < version_key(old['version']):
            if not (args.rollback or args.version):
                raise Failure(3, 'latest 低于当前发行锁，已拒绝自动降级')
            confirm(f'从 {old["version"]} 降至 {wanted}；程序回退不会回退数据，请确认已另行备份日用数据')
        if had_old:
            acquire(tx.cache, old['version'], sources(), old)
        archive, proposed = acquire(tx.cache, wanted, candidates, known, args.accept_recorded, args.rollback)
        stage = tx.new_stage()
        try:
            digest = unpack(archive, stage, proposed.get('exeSha256'))
            probe(stage, wanted)
            new = {**proposed, 'exeSha256': digest}
            tx.switch(stage, old, new, had_old, recheck)
        finally:
            if not exists(tx.record) and exists(stage):
                shutil.rmtree(stage)
        proof = '实算摘要已固定' if new['verification'] == 'recorded' else '发布 SHA-256 已核对'
        print(f'{old["version"] if had_old else "待部署"} → {wanted}，{new["source"]}，{proof}；'
              f'{"可回退" if tx.previous() else "首次部署"}。成功 1 / 跳过 0 / 失败 0；可双击启动上游。')


def main(argv=None):
    args = parse(argv)
    return cli(lambda: run(args))


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
