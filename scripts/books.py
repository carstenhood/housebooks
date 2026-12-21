"""Private local storage for HouseBooks. Shared by the server and CLI tools."""

import fcntl
import os
import re
import sys
from contextlib import contextmanager
from pathlib import Path

os.umask(0o077)
DATA_ROOT = str(Path(os.environ.get("HOUSEBOOKS_HOME", "~/.housebooks/books")).expanduser().resolve())


def books():
    return {
        p.name: str(p)
        for p in Path(DATA_ROOT).iterdir()
        if re.fullmatch(r"[a-z0-9_-]+", p.name) and not p.is_symlink() and (p / "config.json").is_file()
    }


def paths(name):
    folder = books().get(name)
    if not folder:
        sys.exit(f"Unknown book {name!r}. See README.md to create a book.")
    return folder, *(os.path.join(folder, f + ".json") for f in ("transactions", "overlay", "config"))


def add_arg(parser):
    parser.add_argument("--book", help="local book ID")
    return parser


@contextmanager
def write_lock(folder):
    fd = os.open(folder, os.O_RDONLY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("Book in use. Stop the local server or finish other edits before importing.")
        yield
    finally:
        os.close(fd)
