"""The Cloud Run image runs as an unprivileged user, which still needs a home directory (#932)."""

from pathlib import Path

DOCKERFILE = Path(__file__).resolve().parents[1] / "Dockerfile"


def test_the_runtime_user_has_a_home_directory():
    """yfinance keeps its timezone and cookie caches under `$HOME/.cache`; `useradd --system` alone makes no home."""
    text = DOCKERFILE.read_text(encoding="utf-8")
    useradd = next(line for line in text.splitlines() if line.startswith("RUN useradd"))
    assert "--create-home" in useradd.split("&&")[0]
    assert "USER appuser" in text


def test_the_image_ships_compiled_bytecode_for_the_stdlib_and_the_app():
    """The `python:*-slim` image deletes the stdlib's `.pyc` files and PYTHONDONTWRITEBYTECODE stops them being kept at
    run time, so without this step every new instance compiles them again before it can listen (#942)."""
    lines = DOCKERFILE.read_text(encoding="utf-8").splitlines()
    step = next((i for i, line in enumerate(lines) if line.startswith("RUN python -m compileall")), None)
    assert step is not None
    assert "/usr/local/lib/python3.12" in lines[step] and "/srv/app" in lines[step]
    assert step > lines.index("COPY app ./app")
    assert step < lines.index("USER appuser")  # the stdlib is writable only by root
