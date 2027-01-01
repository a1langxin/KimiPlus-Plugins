import argparse
from dataclasses import dataclass
from pathlib import Path
import sys

from core import (APIError, Failure, HASH, LOCK, LOG, LOOPBACK, PACKAGES, SUITE, U, ValidationError, answer, cli,
                  confirm, daily_data, load_items, load_lock, matches, plugin_manifest, redact, safe_path, version_key)
from winhost import managed_client

ROUTE = '/plugins'
COMMANDS = ('status', 'list', 'install', 'update', 'enable', 'disable', 'watch-off')
INSTALL = {'install', 'update'}


class PluginError(Failure):
    def __init__(self, message):
        super().__init__(7, message)


def select(items, raw):
    lookup = {value: item for item in items for value in item.values()}
    selected = {}
    for value in raw.split(','):
        key = value.strip()
        if not key or key not in lookup:
            raise ValidationError('选择项为空或未知，请使用白名单目录名、ID 或别名')
        item = lookup[key]
        selected[item['id']] = item
    return list(selected.values())


def numbers(raw, count):
    choices = raw.split(',')
    if not all(part.strip() in {str(i) for i in range(1, count + 1)} for part in choices):
        raise ValidationError('数字多选含有空项或无效序号')
    return list(dict.fromkeys(int(part) - 1 for part in choices))


def string_list(raw, allow_null=False):
    if allow_null and raw is None:
        return []
    if (not isinstance(raw, list) or not all(isinstance(value, str) and value and value.strip() == value for value in raw)
            or len(raw) != len(set(raw))):
        raise PluginError('能力或宿主版本清单格式不正确')
    return raw


def index(items, key):
    if items is None:
        return {}
    if not isinstance(items, list):
        raise PluginError('服务端列表格式无效')
    result = {}
    for item in items:
        name = item.get(key) if isinstance(item, dict) else None
        if not isinstance(name, str) or not name or name in result:
            raise PluginError('服务端列表缺少 ID 或有重复 ID')
        result[name] = item
    return result


def change(local, remote):
    if remote is None:
        return '未安装'
    try:
        left, right = version_key(local), version_key(remote.get('version'))
    except ValidationError:
        return '版本不可比较'
    return '同版（可重装）' if left == right else '待升级' if left > right else '本地较旧'


def local_only(remote):
    if remote is not None and remote.get('source') != 'LOCAL':
        raise PluginError('已装同 ID 核心记录不是 LOCAL 来源')


def revision(remote):
    if remote is None:
        return None
    local_only(remote)
    number = remote.get('revision')
    if type(number) is not int or number <= 0:
        raise PluginError('已装插件 revision 缺失，需重新查状态')
    return number


@dataclass(frozen=True)
class PackagePlan:
    item: dict
    root: Path
    version: str
    digest: str
    caps: list
    high: list
    previous: dict | None

    @property
    def id(self):
        return self.item['id']

    def request(self):
        return {'root': str(self.root), 'packageDigest': self.digest, 'capabilities': self.caps,
                'confirmPrivileged': bool(self.high)}


def checked_plugin(obj, plugin_id, version, caps, enabled):
    if (obj.get('id') != plugin_id or obj.get('source') != 'LOCAL' or obj.get('version') != version
            or set(string_list(obj.get('capabilities'), allow_null=True)) != set(caps)
            or obj.get('enabled') is not enabled or obj.get('state') != ('ENABLED' if enabled else 'DISABLED')):
        raise PluginError('返回或回读的 ID、来源、版本、授权或启用状态不符合预期')
    return obj


class Manager:
    def __init__(self, client, lock, root):
        self.client, self.lock, self.root = client, lock, root
        self.health = client.health(lock['version'])

    def call(self, method, path='', body=None):
        return self.client.call(method, ROUTE + path, body)

    def listing(self):
        payload = self.call('GET')
        installed = index(payload.get('items'), 'id')
        if (payload.get('coreVersion') != self.lock['version'] or type(payload.get('apiVersion')) is not int
                or payload['apiVersion'] < 2 or type(payload.get('safeMode')) is not bool
                or type(payload.get('total')) is not int or payload['total'] != len(installed)
                or not isinstance(payload.get('hostVersion'), str)):
            raise Failure(6, '插件列表与锁定核心不匹配')
        return payload, installed

    def watches(self):
        return index(self.call('GET', '/dev-watch').get('items'), 'pluginId')

    def allowed(self, action, listing):
        if action in INSTALL | {'enable'} and (self.health['safeMode'] or listing['safeMode']):
            raise PluginError('安全模式下不能安装、更新或启用插件')

    def preview(self, item, installed, watches, listing):
        plugin_id = item['id']
        remote = installed.get(plugin_id)
        revision(remote)
        if plugin_id in watches:
            raise PluginError('已有开发监听，请先执行 watch-off')
        manifest = plugin_manifest(self.root, item)
        caps = string_list(manifest.get('capabilities', []))
        hosts = string_list(manifest.get('hostVersions'))
        minimum = manifest.get('minCoreVersion')
        if minimum is not None and version_key(minimum) > version_key(self.lock['version']):
            raise PluginError(f'插件要求核心至少为 {minimum}')
        if change(manifest['version'], remote) in {'本地较旧', '版本不可比较'}:
            raise PluginError('拒绝自动降级或无法比较的版本')
        root = safe_path(self.root / PACKAGES / item['dir'], 'dir')
        result = self.call('POST', '/preview', {'root': str(root)})
        digest = result.get('packageDigest')
        high = string_list(result.get('privilegedCapabilities'), allow_null=True)
        remote_hosts = string_list(result.get('hostVersions'))
        remote_caps = string_list(result.get('capabilities'), allow_null=True)
        if (result.get('id') != plugin_id or result.get('version') != manifest['version']
                or type(result.get('apiVersion')) is not int or result['apiVersion'] != 2
                or result.get('source') != 'LOCAL' or result.get('installed') is not (remote is not None)
                or result.get('compatible') is not True or remote_hosts != hosts or set(remote_caps) != set(caps)
                or not set(high) <= set(caps) or not matches(HASH, digest)):
            raise PluginError('安装预览与本地包或服务端已装状态不一致，或宿主版本不兼容')
        old_caps = string_list(remote.get('capabilities'), allow_null=True) if remote else []
        print(f'{item["dir"]}：{remote["version"] if remote else "未安装"} → {manifest["version"]}；'
              f'{change(manifest["version"], remote)}；完成后启用。')
        print(f'  宿主 {redact(listing["hostVersion"] or "未知")}；支持 {", ".join(hosts)}；'
              f'完整能力：{", ".join(caps) or "无"}')
        print(f'  新增：{", ".join(sorted(set(caps) - set(old_caps))) or "无"}；'
              f'撤销：{", ".join(sorted(set(old_caps) - set(caps))) or "无"}；'
              f'高权限：{", ".join(high) or "无"}')
        for limit in result.get('platformLimitations') or []:
            print('  平台限制：' + redact(limit))
        return PackagePlan(item, root, manifest['version'], digest, caps, high, remote)

    def readback(self, plugin_id, version, caps, enabled):
        values = (plugin_id, version, caps, enabled)
        direct = checked_plugin(self.call('GET', '/' + plugin_id), *values)
        _, installed = self.listing()
        listed = checked_plugin(installed.get(plugin_id, {}), *values)
        if revision(direct) != revision(listed):
            raise PluginError('单包与列表回读版本次序不一致，请重新查看状态')

    def write(self, method, path, body, plugin_id):
        try:
            return self.call(method, path, body)
        except APIError as exc:
            if not exc.uncertain:
                raise
            try:
                seen = self.call('GET', '/' + plugin_id)
                if seen.get('id') != plugin_id:
                    raise PluginError('回读未匹配 ID')
                observation = f'当前版本 {redact(seen.get("version"))}，启用={seen.get("enabled") is True}'
            except APIError as read_exc:
                if read_exc.status in (401, 403):
                    raise
                observation = f'回读 HTTP {read_exc.status or "连接失败"}'
            raise PluginError(f'写入结果不确定，{observation}；请先看 status 再决定下一步') from None

    def install(self, plan, action, dev_watch):
        listing, installed = self.listing()
        self.allowed(action, listing)
        if revision(installed.get(plan.id)) != revision(plan.previous) or plan.id in self.watches():
            raise PluginError('预览后来源、revision 或开发监听发生变化，请重新预览授权')
        safe_path(plan.root, 'dir')
        path = '/' + plan.id
        result = self.write('POST', '/install', plan.request(), plan.id)
        enabled = result.get('enabled') is True
        checked_plugin(result, plan.id, plan.version, plan.caps, enabled)
        if not enabled:
            try:
                result = self.write('POST', path + '/enable', {}, plan.id)
                checked_plugin(result, plan.id, plan.version, plan.caps, True)
            except Failure as exc:
                if global_error(exc):
                    print(f'{plan.id}：已安装；身份或授权失效，启用状态未确认。')
                    raise
                current = self.call('GET', path)
                if current.get('id') == plan.id and current.get('source') == 'LOCAL' and current.get('version') == plan.version:
                    print(f'{plan.id}：已安装；回读{"已启用" if current.get("enabled") is True else "未启用"}。')
                else:
                    print(f'{plan.id}：已安装；当前状态回读不一致。')
                raise
        self.readback(plan.id, plan.version, plan.caps, True)
        if dev_watch:
            watch = self.write('POST', path + '/dev-watch', {'sourceDir': str(plan.root)}, plan.id)
            if (watch.get('pluginId') != plan.id or watch.get('sourceDir') != str(plan.root)
                    or self.watches().get(plan.id, {}).get('sourceDir') != str(plan.root)):
                raise PluginError('已安装并启用，开发监听回读不符')

    def toggle(self, action, item, previous):
        plugin_id = item['id']
        path = '/' + plugin_id
        listing, installed = self.listing()
        self.allowed(action, listing)
        remote = installed.get(plugin_id)
        if not remote or revision(remote) != revision(previous):
            raise PluginError('尚未安装或确认后 revision 改变')
        if action == 'watch-off':
            if plugin_id not in self.watches():
                return '已停止'
            reply = self.write('DELETE', path + '/dev-watch', None, plugin_id)
            if reply.get('pluginId') != plugin_id or plugin_id in self.watches():
                raise PluginError('开发监听停止回读不符')
            return '监听已停止'
        caps = string_list(remote.get('capabilities'), allow_null=True)
        version = remote.get('version')
        version_key(version)
        result = self.write('POST', path + '/' + action, {}, plugin_id)
        checked_plugin(result, plugin_id, version, caps, action == 'enable')
        self.readback(plugin_id, version, caps, action == 'enable')
        return '已启用' if action == 'enable' else '已停用'


def manifests(root, items):
    result = {}
    for item in items:
        try:
            result[item['id']] = plugin_manifest(root, item)['version']
        except ValidationError as exc:
            result[item['id']] = '不可用：' + redact(exc)
    return result


def status(items, root, connect):
    versions = manifests(root, items)
    code, installed, watches = 0, {}, {}
    try:
        manager = connect(False)
        listing, installed = manager.listing()
        watches = manager.watches()
        print(f'已连接 {manager.client.url}；核心 {listing["coreVersion"]}；'
              f'安全模式：{"开" if listing["safeMode"] else "关"}；宿主：{redact(listing["hostVersion"] or "未知")}。')
    except Failure as exc:
        print(f'离线/不可信：{redact(exc)}')
        code = 6
    for i, item in enumerate(items, 1):
        key = item['id']
        remote = installed.get(key)
        local = versions[key]
        detail = '远端未知' if code else change(local, remote)
        if remote and not code:
            detail += (f'；已装 {redact(remote.get("version"))}；{redact(remote.get("source"))}；'
                       f'{"已启用" if remote.get("enabled") is True else "未启用"}')
        if key in watches and not code:
            detail += '；开发监听活动中'
            if watches[key].get('lastError'):
                detail += '；' + redact(watches[key]['lastError'])
        print(f'{i}. {item["dir"]}（{key}） 本地 {local}；{detail}')
    return code


def global_error(exc):
    return exc.status in (401, 403) if isinstance(exc, APIError) else exc.code == 6


def record(item, stage, exc):
    reason = redact(exc)
    print(f'{item["id"]}：{stage}失败：{reason}')
    LOG.warning('plugin=%s phase=%s exit=%d reason=%s', item['id'], stage, exc.code, reason)


def batch(manager, selected, action, dev_watch=False):
    listing, installed = manager.listing()
    manager.allowed(action, listing)
    planned, rejected, succeeded = [], 0, 0
    if action in INSTALL:
        watches = manager.watches()
        for item in selected:
            try:
                planned.append(manager.preview(item, installed, watches, listing))
            except Failure as exc:
                if global_error(exc):
                    print('身份或授权失效，整批未写入。')
                    raise
                rejected += 1
                record(item, '预览', exc)
        if planned:
            for i, plan in enumerate(planned, 1):
                print(f'  {i}. {plan.item["dir"]} 待确认')
            raw = input_or_cancel('保留全部回车，或输入要剔除的序号（逗号多选）；q 取消：')
            if raw == 'q':
                raise Failure(8, '已取消整批操作')
            removed = set(numbers(raw, len(planned))) if raw else set()
            rejected += len(removed)
            for i in sorted(removed):
                print(f'{planned[i].id}：已剔除。')
            planned = [plan for i, plan in enumerate(planned) if i not in removed]
            if not planned:
                raise Failure(8, '未保留任何项目')
            print('确认下列完整能力（重复安装会替换并启用，含已停用插件）：')
            for plan in planned:
                print(f'  {plan.id}：{", ".join(plan.caps) or "无"}')
            if dev_watch:
                print('本次成功的包会启动开发监听。')
            confirm('确认安装选定插件并授予上述能力？')
        approved = []
        for plan in planned:
            if plan.high and answer(f'{plan.id} 的高权限可操作客户端或读取受限数据：{", ".join(plan.high)}；明确同意？ [YES/no] ',
                                    {'YES', 'no', ''}) != 'YES':
                rejected += 1
                print(f'{plan.id}：高权限未授权，已跳过。')
            else:
                approved.append(plan)
        if not approved and len(planned) == len(selected):
            raise Failure(8, '选定项目均未获授权')
        jobs = [(plan.item, plan) for plan in approved]
    else:
        jobs = []
        for item in selected:
            remote = installed.get(item['id'])
            try:
                if not remote:
                    raise PluginError('尚未安装')
                revision(remote)
                caps = string_list(remote.get('capabilities'), allow_null=True)
                print(f'{item["id"]}：{action}；当前能力：{", ".join(caps) or "无"}')
                jobs.append((item, remote))
            except Failure as exc:
                rejected += 1
                record(item, '检查', exc)
        if jobs:
            confirm('确认对上述插件执行操作？')
    blocked = False
    unexecuted = 0
    for item, previous in jobs:
        if blocked:
            unexecuted += 1
            print(f'{item["id"]}：身份或授权失效，未执行。')
            continue
        try:
            if action in INSTALL:
                manager.install(previous, action, dev_watch)
                result = '已安装、启用并回读'
            else:
                result = manager.toggle(action, item, previous)
            print(f'{item["id"]}：{result}。')
            succeeded += 1
        except Failure as exc:
            rejected += 1
            blocked = global_error(exc)
            record(item, '执行', exc)
    print(f'成功 {succeeded} / 失败或拒绝 {rejected} / 未执行 {unexecuted}；用 status 复查。')
    return 6 if blocked else 7 if rejected else 0


def input_or_cancel(prompt):
    try:
        return input(prompt).strip()
    except EOFError:
        raise Failure(8, '缺少明确确认输入，已取消') from None


def run(args, delivery=U, root=SUITE, connector=None):
    items = load_items(root)
    lock = load_lock(delivery / LOCK)
    command, only = args.command, args.only
    if args.data_dir is not None:
        data = safe_path(args.data_dir)
    else:
        data = daily_data()
    if args.core_url is not None:
        endpoint = LOOPBACK.fullmatch(args.core_url)
        if not endpoint or int(endpoint[1]) > 65535:
            raise ValidationError('--core-url 须为精确的 IPv4 回环地址和端口')

    def connect(write):
        if connector is not None:
            return connector(write)
        return Manager(managed_client(data, lock, args.core_url, delivery, write=write), lock, root)

    if command in ('status', 'list'):
        return status(items, root, connect)
    if command is None:
        code = status(items, root, connect)
        if code:
            return code
        choice = answer('1 安装/更新  2 启用  3 停用  4 停止开发监听  0 退出：', {'0', '1', '2', '3', '4'})
        if choice == '0':
            return 0
        command = ('install', 'enable', 'disable', 'watch-off')[int(choice) - 1]
        raw = input_or_cancel('选择序号（逗号多选；安装留空为全选）：')
        selected = [items[i] for i in numbers(raw, len(items))] if raw or command != 'install' else items
    elif only is not None:
        selected = select(items, only)
    elif command in INSTALL:
        selected = items
    else:
        raise ValidationError(f'{command} 需要 --only 指定明确子集')
    return batch(connect(True), selected, command, args.dev_watch)


def parse(argv=None):
    parser = argparse.ArgumentParser(description='管理七款套件白名单插件')
    parser.add_argument('command', nargs='?', choices=COMMANDS)
    parser.add_argument('--only')
    parser.add_argument('--data-dir', type=Path)
    parser.add_argument('--core-url')
    parser.add_argument('--dev-watch', action='store_true')
    args = parser.parse_args(argv)
    if args.dev_watch and args.command not in INSTALL:
        parser.error('--dev-watch 只接受 install 或 update')
    if args.only is not None and args.command in (None, 'status', 'list'):
        parser.error('--only 只接受明确的变更命令')
    return args


def main(argv=None):
    args = parse(argv)
    return cli(lambda: run(args))


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
