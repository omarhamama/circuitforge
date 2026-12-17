# CircuitForge simulation service: FastAPI + ngspice (internal only, port 8100).
#
#   docker build -t circuitforge/simulation services/simulation
#   docker run --rm -p 8100:8100 -e SIMULATION_SERVICE_TOKEN=... \
#     --read-only --tmpfs /tmp:rw,noexec,nosuid,size=512m --network <internal> circuitforge/simulation
#
# NOTE: Debian's ngspice package may be older than the ngspice 47 used in
# development; the netlists use only basic features (R/C/L/V/I/D/Q, .model,
# .op/.dc/.tran, .options interp, .save). /healthz reports the actual version.
#
# Firmware builds use arduino-cli and the official arduino:avr core (which
# bundles avr-gcc and avr-libc), installed at image build time. At run time the
# container itself is the build sandbox (FIRMWARE_SANDBOX=container): it must
# run on an internal-only network, with a read-only root and no secrets other
# than the service token — see docker-compose.yml.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PYTHON=/usr/local/bin/python3 \
    UV_PROJECT_ENVIRONMENT=/opt/venv

ARG ARDUINO_CLI_VERSION=1.5.1
ARG ARDUINO_AVR_CORE=1.8.8

RUN apt-get update \
 && apt-get install -y --no-install-recommends ngspice ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

# arduino-cli (checksum-verified release) + arduino:avr into /opt/arduino.
RUN set -eux; \
    case "$(dpkg --print-architecture)" in amd64) a=Linux_64bit ;; arm64) a=Linux_ARM64 ;; *) echo "unsupported architecture" >&2; exit 1 ;; esac; \
    base="https://github.com/arduino/arduino-cli/releases/download/v${ARDUINO_CLI_VERSION}"; \
    file="arduino-cli_${ARDUINO_CLI_VERSION}_${a}.tar.gz"; \
    cd /tmp; curl -fsSLO "${base}/${file}"; curl -fsSLO "${base}/${ARDUINO_CLI_VERSION}-checksums.txt"; \
    grep " ${file}\$" "${ARDUINO_CLI_VERSION}-checksums.txt" | sha256sum -c -; \
    tar -xzf "${file}" -C /usr/local/bin arduino-cli; rm -f "${file}" "${ARDUINO_CLI_VERSION}-checksums.txt"; \
    export ARDUINO_DIRECTORIES_DATA=/opt/arduino ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/arduino-dl; \
    arduino-cli core update-index; \
    arduino-cli core install "arduino:avr@${ARDUINO_AVR_CORE}"; \
    rm -rf /tmp/arduino-dl; \
    chmod -R a+rX /opt/arduino

COPY --from=ghcr.io/astral-sh/uv:0.11.3 /uv /usr/local/bin/uv

WORKDIR /srv/simulation
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app ./app

RUN useradd --system --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin sim
USER sim:sim

ENV PATH="/opt/venv/bin:${PATH}" \
    NGSPICE_PATH=/usr/bin/ngspice \
    SIM_WORK_DIR=/tmp \
    ARDUINO_CLI=/usr/local/bin/arduino-cli \
    ARDUINO_DATA_DIR=/opt/arduino \
    FIRMWARE_SANDBOX=container \
    FIRMWARE_CACHE_DIR=/tmp/firmware-cache

EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8100/healthz', timeout=3).status == 200 else 1)"]

# Plain uvicorn (no uvloop): the runner relies on the stdlib asyncio subprocess
# support for start_new_session + preexec_fn (rlimits).
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]
