import subprocess
import sys


def main() -> int:
    for label, args in (
        ("status", ["status", "--short"]),
        ("staged", ["diff", "--cached", "--no-ext-diff", "--no-textconv"]),
        ("unstaged", ["diff", "--no-ext-diff", "--no-textconv"]),
    ):
        result = subprocess.run(["git", *args], capture_output=True, encoding="utf-8",
                                errors="replace", timeout=15, check=False)
        print(f"## {label}")
        print(result.stdout[:14000])
        if len(result.stdout) > 14000:
            print("[输出已截断，可按文件查看]")
        if result.returncode:
            print(result.stderr, file=sys.stderr)
            return result.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main())
