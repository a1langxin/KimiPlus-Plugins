# 上游发行版维护约定

- 发行来源：`wssz527/kimicode-plus` 的 Windows amd64 发布资产。`release.lock.json` 固定版本和双摘要，`plugins.json` 是管理和门禁共用的七包白名单；版本由各包自己的 `plugin.json` 提供。
- 三个用户入口见 [README](README.md)。运行程序的唯一受信位置是 `runtime/enhanced-kimi-windows-amd64.exe`（按发布资产原样展开）；`runtime/`、`cache/`、`logs/` 属本地运行目录。
- 同步改动：沿 `sync.py` → `release_io.py` → `transaction.py` 核对固定版本、包核验、原子提交与恢复。启动或身份改动：沿 `start.py` → `winhost.py` 核对会话、进程身份、数据目录、端口属主和本组退出。权限改动：沿 `plugins.py` → `core.py` 核对预览、确认、配对作用域和回读。
- 本地门禁只读 `core.py local-check --suite-root <套件根绝对路径>`，无需运行目录。Python 标准库，3.10+；源文件 UTF-8 无 BOM、LF，批处理纯 ASCII 无 BOM，每个代码文件最多 500 行。
- 套件根离线快测：`PY -m unittest discover -s "第三方上游/kimicode-plus/tests" -p "test_*.py"`（`PY` 定义见根规范）。联网验收须单独授权：运行 `PY "第三方上游/kimicode-plus/tests/accept_http.py"`。
- `tests/test_delivery.py`、`tests/test_sync.py` 为长期离线测试，`tests/http_fixture.py` 为联网验收驱动。验收只准用锁定程序、私有临时目录、空数据、随机端口和自建进程组（`测试文件夹/` 清理遵守根规范）。真实客户端、日用数据、安装与授权留给用户确认。
