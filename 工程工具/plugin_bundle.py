"""Reproduce single-module renderer entries from the maintained plugin sources."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

PLUGINS = Path(__file__).resolve().parents[1] / 'kimi++增强插件'
DESKTOP = 'shared/desktop.js'
PARTS = {
    'Git': (DESKTOP, 'toolbar.js', 'graph.js', 'client.js', 'repositories.js', 'file-search.js',
            'file-cache.js', 'file-tree.js', 'file-settings.js', 'views.js', 'panel.js', 'activate.js'),
    'image-preview': (DESKTOP, 'host.js', 'sources.js', 'gallery.js', 'activate.js'),
    'hooks': ('rules.js', 'groups.js', 'panel.js'),
}
FOLDERS = {'image-preview': '聊天图片内联预览', 'hooks': '钩子'}
WRITABLE = tuple(PARTS)


def assemble(plugins, name):
    order = PARTS[name]
    source = plugins / 'src' / name
    entry = plugins / FOLDERS.get(name, name) / 'renderer.js'
    manifest_path = entry.with_name('plugin.json')
    if any(path.resolve() != path for path in (entry, source, manifest_path)):
        raise ValueError(f'{name} 源码、清单或入口被重定向')
    try:
        manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
        if manifest['id'] != 'kimipp.' + name.lower() or manifest['entry']['renderer'] != entry.name:
            raise ValueError('插件标识或安装入口与生成规则不符')
        if name == 'Git' and manifest['entry'].get('settings') != 'settings.js':
            raise ValueError('Git 设置入口与清单不符')
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError(f'{manifest_path}：{exc}') from exc
    extra = {p.name for p in source.iterdir()} - set(order)
    if extra:
        raise ValueError(f'{name} 源码目录有未纳入生成的文件：{sorted(extra)}')
    chunks = []
    for filename in order:
        path = (plugins / 'src' if filename.startswith('shared/') else source) / filename
        if not path.is_file() or path.resolve() != path:
            raise ValueError(f'{name} 源文件缺失或被重定向：{path}')
        data = path.read_bytes()
        if not data.decode('utf-8').strip() or not data.endswith(b'\n') or b'\r' in data:
            raise ValueError(f'{name} 源文件应为非空 UTF-8 文本，以 LF 换行：{path}')
        chunks.append(data)
    return entry, b''.join(chunks)


def check(plugins, name):
    entry, data = assemble(plugins, name)
    if not entry.is_file() or entry.read_bytes() != data:
        raise ValueError(f'{name} 安装入口缺失或与源码不一致；'
                         f'请运行 "{sys.executable}" -B -X utf8 工程工具/plugin_bundle.py {name} --write')
    print(f'{name} 入口与 {len(PARTS[name])} 份源码逐字节一致：{len(data.splitlines())} 行，{len(data)} 字节')
    return entry


def generate(name):
    if name not in WRITABLE:
        raise ValueError(f'{name} 只允许核对；--write 请逐一指定 ' + '、'.join(WRITABLE))
    entry, data = assemble(PLUGINS, name)
    subprocess.run(['node', '--input-type=module', '--check'], input=data, check=True)
    with tempfile.TemporaryDirectory(dir=PLUGINS) as folder:
        output = Path(folder) / 'bundle.tmp'
        output.write_bytes(data)
        output.replace(entry)


def main():
    parser = argparse.ArgumentParser(description='核对独立插件安装入口')
    parser.add_argument('plugin', choices=(*PARTS, 'desktop'), help='desktop 只读核对 Git 和图片预览入口')
    parser.add_argument('--write', action='store_true', help='逐名生成：' + '、'.join(WRITABLE))
    args = parser.parse_args()
    names = [name for name, parts in PARTS.items() if DESKTOP in parts] if args.plugin == 'desktop' else [args.plugin]
    try:
        if args.write:
            generate(args.plugin)
        for name in names:
            check(PLUGINS, name)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'FAIL {exc}\n')


if __name__ == '__main__':
    main()
