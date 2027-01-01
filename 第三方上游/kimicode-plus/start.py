import argparse
import os
from queue import Empty, Queue
import signal
import socket
import subprocess
import sys
from threading import Thread
import time

from core import (LOCK, PUBLIC_PORT, U, Failure, ValidationError, cli, confirm, daily_data, decode_json,
                  exists, load_lock, operation_lock, read_json, verified_exe)
from winhost import data_marker, managed_client, private_data, snapshot

CORE_CONFLICT = '请先退出正在运行的其它增强核心（含旧修改版）再启动上游'


def check_port(port):
    if not port:
        return
    with socket.socket() as sock:
        if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(('127.0.0.1', port))
        except OSError:
            raise Failure(5, '指定的回环端口已被占用') from None


def ready_event(child, seconds=110):
    events = Queue(maxsize=1)

    def drain():
        published, overflow = False, False
        try:
            while line := child.stdout.readline(64 << 10):
                complete = line.endswith(b'\n')
                if not overflow and complete and not published:
                    try:
                        data = decode_json(line)
                    except (ValueError, RecursionError):
                        data = None
                    if isinstance(data, dict) and data.get('status') == 'READY':
                        events.put_nowait({key: data[key] for key in ('url', 'version', 'host', 'hostError') if key in data})
                        published = True
                overflow = not complete
        finally:
            if not published:
                events.put_nowait(None)

    Thread(target=drain, daemon=True).start()
    try:
        event = events.get(timeout=seconds)
    except Empty:
        raise Failure(6, '等待核心 READY 超时') from None
    if event is None:
        raise Failure(6, '核心在 READY 前退出；请检查端口和运行目录')
    return event


def stop_child(child, data, *, force_isolated=False):
    if child.poll() is None:
        try:
            child.send_signal(signal.CTRL_BREAK_EVENT)
            child.wait(timeout=15)
        except (subprocess.TimeoutExpired, OSError):
            if child.poll() is None:
                if force_isolated:
                    child.kill()
                    child.wait(timeout=10)
                raise Failure(5, f'本次核心 PID {child.pid} 未在 15 秒内正常退出，请检查其控制台') from None
    until = time.monotonic() + 2
    while exists(data / 'runtime.json') and time.monotonic() < until:
        time.sleep(.1)
    if exists(data / 'runtime.json'):
        raise Failure(5, '核心已退出但运行记录仍存在，请检查数据目录')


def validate_ready(event, host):
    result = event.get('host')
    if ('hostError' in event or not isinstance(result, dict) or result.get('status') != 'installed'
            or result.get('hostPid') != host.pid or result.get('daily') is not True):
        raise Failure(6, '核心已启动但未确认附着；请完整退出并重新打开官方客户端后重试')


def run(port, delivery=U, data=None, inspect=snapshot, popen=subprocess.Popen):
    data = daily_data() if data is None else data
    child = None
    try:
        print('预检发行锁、运行程序、会话和端口…')
        with operation_lock(delivery):
            lock = load_lock(delivery / LOCK)
            exe = verified_exe(delivery, lock)
            if exists(delivery / 'cache/transaction.json'):
                raise Failure(5, '存在未完成切换；先运行 同步上游.cmd --locked')
            has_runtime = data_marker(data)
            view = inspect()
            if has_runtime:
                try:
                    client = managed_client(data, lock, delivery=delivery, inspect=inspect)
                    client.health(lock['version'])
                except Failure:
                    raise Failure(5, '运行记录与本实例不匹配；请检查上游控制台和运行记录') from None
                if port and not client.url.endswith(f':{port}'):
                    raise Failure(5, '本实例已占用另一端口；请先在启动窗口退出')
                print(f'上游 {lock["version"]} 已运行：{client.url}。成功 0 / 跳过 1 / 失败 0。')
                return
            if view.cores():
                raise Failure(5, CORE_CONFLICT)
            host = view.official()
            check_port(port)
        confirm('本次将在本控制台启动核心并接入当前官方 Kimi Code 日用窗口，是否授权？')
        with operation_lock(delivery):
            if (load_lock(delivery / LOCK) != lock or exists(delivery / 'cache/transaction.json')
                    or data_marker(data)):
                raise Failure(5, '确认期间核心或发行状态改变，请重新启动')
            verified_exe(delivery, lock)
            private_data(data)
            current = inspect()
            if current.cores():
                raise Failure(5, CORE_CONFLICT)
            if current.official() != host:
                raise Failure(5, '确认期间官方主进程身份变化，请重新启动')
            check_port(port)
            env = {key: value for key, value in os.environ.items()
                   if key.upper() not in {'EKD_UPDATE_CHILD_TICKET', 'EKD_DISABLE_AUTO_UPDATE_CHECK'}}
            env['EKD_DISABLE_AUTO_UPDATE_CHECK'] = '1'
            argv = [str(exe), '--data-dir', str(data), '--port', str(port), '--allow-daily-instance']
            try:
                child = popen(argv, cwd=delivery / 'runtime', env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
            except OSError:
                raise Failure(6, '无法启动锁定上游程序') from None
            event = ready_event(child)
            validate_ready(event, host)
            client = managed_client(data, lock, event.get('url'), delivery, inspect)
            if (event.get('url') != client.url or event.get('version') != lock['version']
                    or client.anchor[2] != child.pid or inspect().official() != host):
                raise Failure(6, 'READY、运行记录和官方宿主身份不一致')
            client.health(lock['version'])
            try:
                state = read_json(data / 'attach-state.json')
            except ValidationError:
                raise Failure(6, '缺少可读的 Windows 附着记录') from None
            if (state.get('status'), state.get('corePid'), state.get('hostPid')) != ('installed', child.pid, host.pid):
                raise Failure(6, '附着记录与已核实的客户端和核心不一致')
            print(f'已接入官方 Kimi Code；上游 {lock["version"]}：{client.url}。成功 1 / 跳过 0 / 失败 0。')
        print('在本窗口按 Ctrl+C 退出本次核心。若客户端页面残留，可自行重开官方窗口。')
        if child.wait() != 0:
            raise Failure(6, '上游核心异常退出')
    except KeyboardInterrupt:
        if child is None:
            raise
        print('正在等待本次核心结束…')
    finally:
        if child is not None:
            stop_child(child, data)
            if child.stdout:
                child.stdout.close()
    print('本次上游核心已退出。')


def main(argv=None):
    parser = argparse.ArgumentParser(description='启动并附着已锁定上游（前台）')
    parser.add_argument('--port', type=int, default=0)
    args = parser.parse_args(argv)
    if args.port == PUBLIC_PORT or not 0 <= args.port <= 65535:
        parser.error('端口须为 0 或 1–65535，48177 保留给公共增强核心')
    return cli(lambda: run(args.port))


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
