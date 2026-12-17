"""Sandboxed firmware builds for the ATmega328P (Arduino Uno).

Two languages, both compiled by real toolchains:

* ``arduino``: an Arduino sketch built by ``arduino-cli compile --fqbn
  arduino:avr:uno`` with the official ``arduino:avr`` core;
* ``avr-c``: C / C++ / assembly built directly with ``avr-gcc`` and avr-libc
  (``-mmcu=atmega328p -DF_CPU=16000000UL``).

User sources are untrusted. Each build gets a fresh private temp dir, and
every tool runs with the same process-group / rlimit / timeout handling as
ngspice plus a filesystem and network sandbox:

* ``sandbox-exec`` (macOS): a generated profile denies all network access,
  denies writes outside the build dir and the shared core cache, and denies
  reads under ``/Users``, ``/Volumes``, the system temp dirs and the work dir's
  parent, except the build dir, the cache and the toolchain directories — so
  ``#include "/Users/.../secret"`` fails with "Operation not permitted";
* ``container``: the operator asserts (``FIRMWARE_SANDBOX=container``) that the
  service runs in a dedicated container with no secrets mounted and no
  network egress; nothing extra is applied.

Without a sandbox, builds are refused. Output is validated (the Intel HEX must
parse and fit in flash) and build paths are removed from logs.
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import re
import resource
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import Field, field_validator, model_validator

from .errors import error_dict
from .ir import StrictModel
from .runner import _BoundedLog, _drain, _kill_group, _reap, _set_limit

FLASH_BYTES = 32 * 1024
#: The Uno bootloader takes the top 512 bytes; sketches must fit below it.
UNO_SKETCH_MAX = 32256
RAM_BYTES = 2048
NOFILE_LIMIT = 256
MAX_FILES = 32
MAX_FILE_BYTES = 256 * 1024
MAX_TOTAL_BYTES = 1024 * 1024
MAX_DIAGNOSTICS = 200
RAW_LOG_BYTES = 1024 * 1024

Language = Literal["arduino", "avr-c"]
BuildStatus = Literal["succeeded", "failed", "timed_out"]

_FILE_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_\-]{0,63}\.(ino|c|cpp|cc|h|hpp|S)$")
_SOURCE_EXT = {"c", "cpp", "cc", "S"}
_DIAG = re.compile(r"^(?P<file>[^:\n]+?):(?P<line>\d+):(?:(?P<col>\d+):)? (?P<sev>fatal error|error|warning|note): (?P<msg>.*)$", re.M)
_LINK_ERR = re.compile(r"(undefined reference to [^\n]*|multiple definition of [^\n]*|region `[^']*' overflowed[^\n]*|will not fit in region[^\n]*)")


class FirmwareFile(StrictModel):
    name: str
    content: Annotated[str, Field(max_length=MAX_FILE_BYTES)]

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        if not _FILE_NAME.fullmatch(v):
            raise ValueError("file names are letters, digits, _ and - with a .ino/.c/.cpp/.cc/.h/.hpp/.S extension")
        return v

    @field_validator("content")
    @classmethod
    def _content(cls, v: str) -> str:
        if "\x00" in v:
            raise ValueError("source files must be text (no NUL bytes)")
        return v


class FirmwareBuildRequest(StrictModel):
    target: Literal["atmega328p"]
    language: Language
    files: Annotated[list[FirmwareFile], Field(min_length=1, max_length=MAX_FILES)]
    #: The sketch (arduino) whose name becomes the sketch folder; ignored for avr-c.
    mainFile: str | None = None

    @model_validator(mode="after")
    def _check(self) -> FirmwareBuildRequest:
        names = [f.name for f in self.files]
        if len(set(n.lower() for n in names)) != len(names):
            raise ValueError("file names must be unique (case-insensitive)")
        if sum(len(f.content.encode()) for f in self.files) > MAX_TOTAL_BYTES:
            raise ValueError(f"sources exceed {MAX_TOTAL_BYTES} bytes in total")
        exts = {n.rsplit(".", 1)[1] for n in names}
        if self.language == "arduino":
            sketches = [n for n in names if n.endswith(".ino")]
            if not sketches:
                raise ValueError("an Arduino build needs a .ino sketch")
            main = self.mainFile or sketches[0]
            if main not in sketches:
                raise ValueError("mainFile must be one of the .ino files")
            self.mainFile = main
        else:
            if "ino" in exts:
                raise ValueError(".ino sketches need language 'arduino'")
            if not exts & _SOURCE_EXT:
                raise ValueError("an avr-c build needs at least one .c, .cpp, .cc or .S file")
        return self


# --- toolchain discovery -----------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Toolchain:
    sandbox: Literal["sandbox-exec", "container"] | None
    arduino_cli: str | None = None
    arduino_cli_version: str | None = None
    arduino_data_dir: str | None = None
    arduino_core_version: str | None = None
    avr_gcc_bin: str | None = None
    avr_gcc_version: str | None = None

    def availability(self, language: Language) -> tuple[bool, str | None]:
        if self.sandbox is None:
            return False, "no build sandbox is available (macOS sandbox-exec, or FIRMWARE_SANDBOX=container in a dedicated container)"
        if language == "arduino":
            if not self.arduino_cli:
                return False, "arduino-cli was not found (set ARDUINO_CLI)"
            if not self.arduino_core_version:
                return False, "the arduino:avr core is not installed in ARDUINO_DATA_DIR"
            return True, None
        if not self.avr_gcc_bin:
            return False, "avr-gcc was not found (set AVR_GCC_DIR to its bin directory)"
        return True, None

    def version(self, language: Language) -> str | None:
        if language == "arduino":
            return f"arduino-cli {self.arduino_cli_version or '?'} · arduino:avr {self.arduino_core_version or '?'}"
        return f"avr-gcc {self.avr_gcc_version or '?'}" if self.avr_gcc_bin else None

    def describe(self) -> dict[str, Any]:
        out: dict[str, Any] = {"sandbox": self.sandbox, "target": "atmega328p", "languages": {}}
        for lang in ("arduino", "avr-c"):
            ok, reason = self.availability(lang)  # type: ignore[arg-type]
            out["languages"][lang] = {"available": ok, "version": self.version(lang) if ok else None, "reason": reason}
        return out


_MAC_ARDUINO_CLI = "/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli"


def _version_key(name: str) -> list[Any]:
    return [int(p) if p.isdigit() else p for p in re.split(r"[.\-]", name)]


def _newest(path: Path) -> Path | None:
    if not path.is_dir():
        return None
    dirs = sorted((p for p in path.iterdir() if p.is_dir()), key=lambda p: _version_key(p.name))
    return dirs[-1] if dirs else None


def _output(argv: list[str]) -> str:
    try:
        out = subprocess.run(argv, capture_output=True, text=True, timeout=15, check=False)
    except (OSError, subprocess.SubprocessError):
        return ""
    return (out.stdout or out.stderr).strip()


def detect_toolchain(env: dict[str, str] | None = None) -> Toolchain:
    env = dict(os.environ if env is None else env)
    mode = (env.get("FIRMWARE_SANDBOX") or "").strip().lower()
    if mode == "container":
        sandbox: Literal["sandbox-exec", "container"] | None = "container"
    elif mode in ("", "auto", "sandbox-exec") and sys.platform == "darwin" and os.access("/usr/bin/sandbox-exec", os.X_OK):
        sandbox = "sandbox-exec"
    else:
        sandbox = None

    home = Path(env.get("HOME") or Path.home())
    data_env = (env.get("ARDUINO_DATA_DIR") or "").strip()
    candidates = [Path(data_env)] if data_env else [home / "Library" / "Arduino15", home / ".arduino15"]
    data_dir = next((p for p in candidates if p.is_dir()), None)

    cli = (env.get("ARDUINO_CLI") or "").strip() or shutil.which("arduino-cli") or (_MAC_ARDUINO_CLI if os.access(_MAC_ARDUINO_CLI, os.X_OK) else None)
    cli_version = None
    if cli:
        try:
            cli_version = json.loads(_output([cli, "version", "--format", "json"]) or "{}").get("VersionString")
        except (json.JSONDecodeError, AttributeError):
            cli_version = None
    core = _newest(data_dir / "packages" / "arduino" / "hardware" / "avr") if data_dir else None

    gcc_env = (env.get("AVR_GCC_DIR") or "").strip()
    gcc_bin: Path | None = None
    if gcc_env:
        gcc_bin = Path(gcc_env)
    elif which := shutil.which("avr-gcc"):
        gcc_bin = Path(which).parent
    elif data_dir and (tool := _newest(data_dir / "packages" / "arduino" / "tools" / "avr-gcc")):
        gcc_bin = tool / "bin"
    if gcc_bin and not os.access(gcc_bin / "avr-gcc", os.X_OK):
        gcc_bin = None
    gcc_version = None
    if gcc_bin:
        m = re.search(r"(\d+\.\d+\.\d+)", _output([str(gcc_bin / "avr-gcc"), "--version"]))
        gcc_version = m.group(1) if m else None

    return Toolchain(
        sandbox=sandbox,
        arduino_cli=cli,
        arduino_cli_version=cli_version,
        arduino_data_dir=str(data_dir.resolve()) if data_dir else None,
        arduino_core_version=core.name if core else None,
        avr_gcc_bin=str(gcc_bin.resolve()) if gcc_bin else None,
        avr_gcc_version=gcc_version,
    )


# --- sandbox profile ---------------------------------------------------------------


def _sb_str(path: str) -> str:
    return '"' + path.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _ancestors(path: str) -> list[str]:
    out = []
    p = Path(path)
    for parent in p.parents:
        out.append(str(parent))
    return out


def sandbox_profile(workdir: str, cache_dir: str, read_dirs: list[str]) -> str:
    """SBPL for sandbox-exec. Later rules take precedence over earlier ones."""
    deny_read = ["/Users", "/Volumes", "/private/tmp", "/private/var/folders", str(Path(workdir).parent)]
    allow_read = [workdir, cache_dir, *read_dirs]
    # Path resolution stats every ancestor; allow metadata (not contents) on those only.
    meta = sorted({a for d in allow_read for a in _ancestors(d)} - {"/"})
    lines = [
        "(version 1)",
        "(allow default)",
        "(deny network*)",
        '(deny file-write* (subpath "/"))',
        f'(allow file-write* (subpath {_sb_str(workdir)}) (subpath {_sb_str(cache_dir)}) (literal "/dev/null"))',
        "(deny file-read* " + " ".join(f"(subpath {_sb_str(d)})" for d in deny_read) + ")",
        "(allow file-read* " + " ".join(f"(subpath {_sb_str(d)})" for d in allow_read) + ")",
    ]
    if meta:
        lines.append("(allow file-read-metadata " + " ".join(f"(literal {_sb_str(d)})" for d in meta) + ")")
    return "\n".join(lines) + "\n"


# --- results -----------------------------------------------------------------------


@dataclass(slots=True)
class Diagnostic:
    severity: Literal["error", "warning", "note"]
    message: str
    file: str | None = None
    line: int | None = None
    column: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {"severity": self.severity, "message": self.message, "file": self.file, "line": self.line, "column": self.column}


@dataclass(slots=True)
class BuildResult:
    status: BuildStatus
    language: Language
    log: str
    diagnostics: list[Diagnostic] = field(default_factory=list)
    hex: str | None = None
    size: dict[str, int] | None = None
    toolchain: str | None = None
    duration_ms: int = 0
    error: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "language": self.language,
            "hex": self.hex,
            "size": self.size,
            "diagnostics": [d.to_dict() for d in self.diagnostics],
            "log": self.log,
            "toolchain": self.toolchain,
            "durationMs": self.duration_ms,
            "error": self.error,
        }


class HexError(ValueError):
    pass


def parse_intel_hex(text: str, max_bytes: int = FLASH_BYTES) -> int:
    """Validate an Intel HEX image; returns the highest address used + 1."""
    upper = 0
    end = 0
    seen_eof = False
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        if seen_eof:
            raise HexError(f"line {n}: data after the end-of-file record")
        if not line.startswith(":") or len(line) < 11 or (len(line) - 1) % 2:
            raise HexError(f"line {n}: not an Intel HEX record")
        try:
            data = bytes.fromhex(line[1:])
        except ValueError as exc:
            raise HexError(f"line {n}: invalid hex digits") from exc
        count, addr, rtype = data[0], (data[1] << 8) | data[2], data[3]
        if len(data) != count + 5:
            raise HexError(f"line {n}: byte count does not match the record length")
        if sum(data) & 0xFF:
            raise HexError(f"line {n}: checksum mismatch")
        if rtype == 0x00:
            end = max(end, upper + addr + count)
            if end > max_bytes:
                raise HexError(f"line {n}: data at 0x{upper + addr:X} is beyond the {max_bytes}-byte flash")
        elif rtype == 0x01:
            seen_eof = True
        elif rtype == 0x02:
            upper = ((data[4] << 8) | data[5]) << 4
        elif rtype == 0x04:
            upper = ((data[4] << 8) | data[5]) << 16
        elif rtype in (0x03, 0x05):
            continue
        else:
            raise HexError(f"line {n}: unsupported record type {rtype:02X}")
    if not seen_eof:
        raise HexError("missing end-of-file record")
    if end == 0:
        raise HexError("the image contains no program data")
    return end


def parse_diagnostics(text: str, user_files: set[str]) -> list[Diagnostic]:
    """gcc-style ``file:line:col: severity: message`` lines (paths already relative)."""
    out: list[Diagnostic] = []
    for m in _DIAG.finditer(text):
        sev = m.group("sev")
        severity: Literal["error", "warning", "note"] = "error" if sev in ("error", "fatal error") else sev  # type: ignore[assignment]
        name = m.group("file").strip()
        file = name if name in user_files else None
        message = m.group("msg").strip()
        if file is None:
            message = f"{Path(name).name}: {message}"
        out.append(Diagnostic(severity, message, file, int(m.group("line")), int(m.group("col")) if m.group("col") else None))
        if len(out) >= MAX_DIAGNOSTICS:
            break
    if not any(d.severity == "error" for d in out):
        for m in _LINK_ERR.finditer(text):
            out.append(Diagnostic("error", m.group(1).strip()))
            if len(out) >= MAX_DIAGNOSTICS:
                break
    return out


# --- builder -----------------------------------------------------------------------


@dataclass(slots=True)
class _Step:
    returncode: int | None
    log: str
    timed_out: bool


class FirmwareBuilder:
    def __init__(self, toolchain: Toolchain, *, work_dir: str | None, cache_dir: str, max_log_bytes: int, max_output_bytes: int) -> None:
        self.toolchain = toolchain
        self.work_dir = work_dir
        self.cache_dir = cache_dir
        self.max_log_bytes = max_log_bytes
        self.max_output_bytes = max_output_bytes

    async def build(self, req: FirmwareBuildRequest, timeout_s: float) -> BuildResult:
        started = time.monotonic()
        ok, reason = self.toolchain.availability(req.language)
        if not ok:
            code = "FIRMWARE_SANDBOX_UNAVAILABLE" if self.toolchain.sandbox is None else "FIRMWARE_TOOLCHAIN_UNAVAILABLE"
            return BuildResult("failed", req.language, "", error=error_dict(code, f"Firmware builds are unavailable: {reason}"))
        os.makedirs(self.cache_dir, exist_ok=True)
        workdir = os.path.realpath(tempfile.mkdtemp(prefix="cf-fw-", dir=self.work_dir))
        deadline = started + timeout_s
        try:
            if req.language == "arduino":
                result = await self._arduino(req, workdir, deadline)
            else:
                result = await self._avr_c(req, workdir, deadline)
        finally:
            shutil.rmtree(workdir, ignore_errors=True)
        result.toolchain = self.toolchain.version(req.language)
        if len(result.log) > self.max_log_bytes:
            half = self.max_log_bytes // 2
            result.log = result.log[:half] + "\n... [output trimmed] ...\n" + result.log[-half:]
        result.duration_ms = int((time.monotonic() - started) * 1000)
        if result.status == "timed_out" and result.error is None:
            result.error = error_dict("TIMEOUT", f"The build exceeded the {timeout_s:g} s time limit")
        return result

    # -- tools --------------------------------------------------------------------

    def _read_dirs(self) -> list[str]:
        dirs = []
        tc = self.toolchain
        if tc.avr_gcc_bin:
            dirs.append(str(Path(tc.avr_gcc_bin).parent))
        if tc.arduino_data_dir:
            dirs.append(tc.arduino_data_dir)
        if tc.arduino_cli:
            cli = Path(tc.arduino_cli).resolve()
            bundle = next((p for p in cli.parents if p.suffix == ".app"), None)
            dirs.append(str(bundle or cli.parent))
        return dirs

    async def _run(self, argv: list[str], workdir: str, deadline: float) -> _Step:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return _Step(None, "", True)
        tmp = os.path.join(workdir, ".tmp")
        os.makedirs(tmp, exist_ok=True)
        env = {"PATH": "/usr/bin:/bin", "HOME": workdir, "TMPDIR": tmp, "LC_ALL": "C"}
        if self.toolchain.sandbox == "sandbox-exec":
            profile = os.path.join(workdir, ".sandbox.sb")
            Path(profile).write_text(sandbox_profile(workdir, os.path.realpath(self.cache_dir), self._read_dirs()))
            argv = ["/usr/bin/sandbox-exec", "-f", profile, *argv]
        # No RLIMIT_AS: arduino-cli is a Go program that reserves a large address space;
        # in container mode the container's memory limit applies.
        limits = partial(_build_limits, int(math.ceil(remaining)) + 2, self.max_output_bytes)
        proc = await asyncio.create_subprocess_exec(
            *argv,
            cwd=workdir,
            env=env,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            start_new_session=True,
            preexec_fn=limits,
        )
        # arduino-cli reports as one JSON document, so capture generously and trim later.
        sink = _BoundedLog(max(self.max_log_bytes, RAW_LOG_BYTES))
        reader = asyncio.create_task(_drain(proc.stdout, sink))
        timed_out = False
        try:
            try:
                await asyncio.wait_for(proc.wait(), timeout=remaining)
            except TimeoutError:
                timed_out = True
        finally:
            _kill_group(proc.pid)
            await _reap(proc, reader)
        return _Step(proc.returncode, sink.text(), timed_out)

    def _clean(self, text: str, workdir: str, sketch_dir: str | None = None) -> str:
        if sketch_dir:
            text = text.replace(sketch_dir + "/", "")
        text = text.replace(workdir + "/", "").replace(workdir, "")
        for d, label in ((self.toolchain.arduino_data_dir, "<arduino>"), (self.toolchain.avr_gcc_bin and str(Path(self.toolchain.avr_gcc_bin).parent), "<avr-gcc>")):
            if d:
                text = text.replace(d, label)
        return text

    def _finish_hex(self, result: BuildResult, hex_path: Path, flash_max: int) -> BuildResult:
        try:
            text = hex_path.read_text("ascii")
            parse_intel_hex(text, flash_max)
        except (OSError, UnicodeDecodeError, HexError) as exc:
            result.status = "failed"
            result.error = error_dict("FIRMWARE_OUTPUT_INVALID", "The toolchain did not produce a valid firmware image", str(exc))
            return result
        result.hex = text
        return result

    # -- arduino ------------------------------------------------------------------

    async def _arduino(self, req: FirmwareBuildRequest, workdir: str, deadline: float) -> BuildResult:
        tc = self.toolchain
        assert tc.arduino_cli and tc.arduino_data_dir and req.mainFile
        name = req.mainFile.removesuffix(".ino")
        sketch = os.path.join(workdir, name)
        os.makedirs(sketch)
        for f in req.files:
            Path(sketch, f.name).write_text(f.content, encoding="utf-8")
        for d in ("user", "downloads", "build", "out"):
            os.makedirs(os.path.join(workdir, d))
        config = os.path.join(workdir, "arduino-cli.yaml")
        Path(config).write_text(
            json.dumps(
                {
                    "directories": {"data": tc.arduino_data_dir, "user": os.path.join(workdir, "user"), "downloads": os.path.join(workdir, "downloads")},
                    "build_cache": {"path": os.path.realpath(self.cache_dir)},
                    "updater": {"enable_notification": False},
                }
            )
        )
        argv = [
            tc.arduino_cli, "compile", "--fqbn", "arduino:avr:uno", "--config-file", config,
            "--build-path", os.path.join(workdir, "build"), "--output-dir", os.path.join(workdir, "out"),
            "--warnings", "default", "--no-color", "--format", "json", sketch,
        ]  # fmt: skip
        step = await self._run(argv, workdir, deadline)
        if step.timed_out:
            return BuildResult("timed_out", "arduino", self._clean(step.log, workdir, sketch))
        try:
            payload = json.loads(step.log[step.log.index("{") :]) if "{" in step.log else {}
        except json.JSONDecodeError:
            payload = {}
        out = self._clean(payload.get("compiler_out") or "", workdir, sketch)
        err = self._clean(payload.get("compiler_err") or "", workdir, sketch)
        log = (out + ("\n" if out and err else "") + err).strip()
        files = {f.name for f in req.files}
        result = BuildResult("succeeded" if payload.get("success") else "failed", "arduino", log, parse_diagnostics(err, files))
        if not payload.get("success"):
            message = self._clean(str(payload.get("error") or "arduino-cli failed"), workdir, sketch)
            if not log:
                result.log = message if payload else self._clean(step.log, workdir, sketch)
            result.error = error_dict("BUILD_FAILED", "The sketch did not compile" if result.diagnostics else message.splitlines()[0][:300], message[:4000])
            return result
        sections = {s.get("name"): s for s in (payload.get("builder_result") or {}).get("executable_sections_size") or []}
        text, data = sections.get("text", {}), sections.get("data", {})
        result.size = {
            "flash": int(text.get("size", 0)),
            "flashMax": int(text.get("max_size", UNO_SKETCH_MAX)),
            "ram": int(data.get("size", 0)),
            "ramMax": int(data.get("max_size", RAM_BYTES)),
        }
        return self._finish_hex(result, Path(workdir, "out", f"{req.mainFile}.hex"), FLASH_BYTES)

    # -- avr-c --------------------------------------------------------------------

    async def _avr_c(self, req: FirmwareBuildRequest, workdir: str, deadline: float) -> BuildResult:
        tc = self.toolchain
        assert tc.avr_gcc_bin
        bin_dir = Path(tc.avr_gcc_bin)
        src = Path(workdir, "src")
        obj = Path(workdir, "obj")
        src.mkdir()
        obj.mkdir()
        for f in req.files:
            Path(src, f.name).write_text(f.content, encoding="utf-8")
        files = {f.name for f in req.files}
        common = ["-mmcu=atmega328p", "-DF_CPU=16000000UL", "-Os", "-Wall", "-ffunction-sections", "-fdata-sections"]
        logs: list[str] = []
        objects: list[str] = []
        for f in req.files:
            ext = f.name.rsplit(".", 1)[1]
            if ext not in _SOURCE_EXT:
                continue
            compiler = "avr-g++" if ext in ("cpp", "cc") else "avr-gcc"
            lang = ["-std=gnu++17", "-fno-exceptions", "-fno-threadsafe-statics"] if ext in ("cpp", "cc") else (["-std=gnu11"] if ext == "c" else ["-x", "assembler-with-cpp"])
            out = f"obj/{f.name}.o"
            step = await self._run([str(bin_dir / compiler), *common, *lang, "-c", f"src/{f.name}", "-o", out], workdir, deadline)
            logs.append(self._clean(step.log, workdir).replace("src/", ""))
            if step.timed_out or step.returncode != 0:
                return self._c_failure(step, logs, files)
            objects.append(out)
        link = await self._run([str(bin_dir / "avr-gcc"), "-mmcu=atmega328p", "-Wl,--gc-sections", "-o", "firmware.elf", *objects], workdir, deadline)
        logs.append(self._clean(link.log, workdir).replace("src/", "").replace("obj/", ""))
        if link.timed_out or link.returncode != 0:
            return self._c_failure(link, logs, files)
        copy = await self._run([str(bin_dir / "avr-objcopy"), "-O", "ihex", "-R", ".eeprom", "firmware.elf", "firmware.hex"], workdir, deadline)
        size = await self._run([str(bin_dir / "avr-size"), "-A", "firmware.elf"], workdir, deadline)
        if copy.timed_out or size.timed_out:
            return BuildResult("timed_out", "avr-c", "\n".join(l for l in logs if l))
        sections = {m.group(1): int(m.group(2)) for m in re.finditer(r"^\.(text|data|bss)\s+(\d+)", size.log, re.M)}
        flash = sections.get("text", 0) + sections.get("data", 0)
        ram = sections.get("data", 0) + sections.get("bss", 0)
        log = "\n".join(l for l in logs if l).strip()
        summary = f"Program: {flash} bytes ({flash * 100 // FLASH_BYTES}% of {FLASH_BYTES}). Data: {ram} bytes ({ram * 100 // RAM_BYTES}% of {RAM_BYTES})."
        result = BuildResult("succeeded", "avr-c", (log + "\n" + summary).strip(), parse_diagnostics(log, files))
        result.size = {"flash": flash, "flashMax": FLASH_BYTES, "ram": ram, "ramMax": RAM_BYTES}
        return self._finish_hex(result, Path(workdir, "firmware.hex"), FLASH_BYTES)

    def _c_failure(self, step: _Step, logs: list[str], files: set[str]) -> BuildResult:
        log = "\n".join(l for l in logs if l).strip()
        if step.timed_out:
            return BuildResult("timed_out", "avr-c", log)
        diagnostics = parse_diagnostics(log, files)
        result = BuildResult("failed", "avr-c", log, diagnostics)
        result.error = error_dict("BUILD_FAILED", "The program did not compile" if diagnostics else "The toolchain reported an error", log[-4000:] or None)
        return result


def _build_limits(cpu_seconds: int, fsize_bytes: int) -> None:  # pragma: no cover - runs in child
    """``preexec_fn`` for toolchain processes (inherited by their children)."""
    _set_limit(resource.RLIMIT_CORE, 0)
    _set_limit(resource.RLIMIT_CPU, cpu_seconds, cpu_seconds + 1)
    _set_limit(resource.RLIMIT_FSIZE, fsize_bytes)
    _set_limit(resource.RLIMIT_NOFILE, NOFILE_LIMIT)
