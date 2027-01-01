from pathlib import Path
import subprocess
import sys

DELIVERY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DELIVERY))

from core import Failure, redact
from http_fixture import acceptance


def main():
    try:
        acceptance()
    except Failure as exc:
        print(f'隔离验收阻断（{exc.code}）：{redact(exc)}', file=sys.stderr)
        return exc.code
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
        print(f'隔离验收异常：{type(exc).__name__} {redact(exc)}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
