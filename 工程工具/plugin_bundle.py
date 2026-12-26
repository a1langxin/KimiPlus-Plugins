"""Reproduce single-module renderer entries from the maintained plugin sources."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

PLUGINS = Path(__file__).resolve().parents[1]
DESKTOP = 'shared/desktop.js'
PARTS = {
    'MCP': (DESKTOP, 'services.js', 'tools.js', 'controls.js', 'config.js', 'editor.js', 'panel.js'),
    'Git': (DESKTOP, 'toolbar.js', 'graph.js', 'client.js', 'repositories.js', 'file-search.js',
            'file-cache.js', 'file-tree.js', 'file-settings.js', 'views.js', 'panel.js', 'activate.js'),
    'image-preview': (DESKTOP, 'host.js', 'sources.js', 'gallery.js', 'activate.js'),
    'models': ('panel.js', 'core-status.js', 'model-values.js', 'models.js'),
    'skills': ('files.js', DESKTOP, 'catalog.js', 'panel.js'),
    'hooks': ('rules.js', 'groups.js', 'panel.js'),
}
# Source names match the verification targets. Installation folders retain their display names.
FOLDERS = {'image-preview': '聊天图片内联预览', 'models': '模型管理', 'skills': '技能', 'hooks': '钩子'}


def assemble(plugins, name='MCP'):
    order = PARTS[name]
    source = plugins / 'src' / name
    entry = plugins / FOLDERS.get(name, name) / 'renderer.js'
    manifest = json.loads(entry.with_name('plugin.json').read_bytes())
    if manifest['id'] != 'kimipp.' + name.lower() or manifest['entry']['renderer'] != entry.name:
        raise ValueError(f'{name} 插件标识或安装入口与生成规则不符')
    if name == 'Git' and manifest['entry'].get('settings') != 'settings.js':
        raise ValueError('Git 设置入口与清单不符')
    if entry.resolve() != entry or source.resolve() != source:
        raise ValueError(f'{name} 源码或入口目录被重定向')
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


def check(plugins=PLUGINS, name='MCP'):
    entry, data = assemble(plugins, name)
    if not entry.is_file() or entry.read_bytes() != data:
        raise ValueError(f'{name} 安装入口缺失或与源码不一致，请运行 py -3 工程工具/plugin_bundle.py {name} --write')
    print(f'{name} 入口与 {len(PARTS[name])} 份源码逐字节一致：{len(data.splitlines())} 行，{len(data)} 字节')
    return entry


def generate(name='MCP'):
    entry, data = assemble(PLUGINS, name)
    subprocess.run(['node', '--input-type=module', '--check'], input=data, check=True)
    with tempfile.TemporaryDirectory(dir=PLUGINS) as folder:
        output = Path(folder) / 'bundle.tmp'
        output.write_bytes(data)
        output.replace(entry)


def main():
    parser = argparse.ArgumentParser(description='核对独立插件安装入口')
    parser.add_argument('plugin', choices=(*PARTS, 'desktop'), help='desktop 处理共用桌面识别模块的所有插件')
    parser.add_argument('--write', action='store_true', help='从维护源码生成指定插件的安装入口')
    args = parser.parse_args()
    names = [name for name, parts in PARTS.items() if DESKTOP in parts] if args.plugin == 'desktop' else [args.plugin]
    try:
        for name in names:
            if args.write:
                generate(name)
            check(name=name)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'FAIL {exc}\n')


if __name__ == '__main__':
    main()
