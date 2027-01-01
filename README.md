# andorra-router

![API](https://img.shields.io/badge/API-OpenAI--compatible-0f766e?style=flat-square) ![Runtime](https://img.shields.io/badge/runtime-Node.js-1f2937?style=flat-square) ![Mode](https://img.shields.io/badge/mode-Direct%20HTTP-0284c7?style=flat-square)

[![CI](https://github.com/Ekonop/andorra-router/actions/workflows/ci.yml/badge.svg)](https://github.com/Ekonop/andorra-router/actions/workflows/ci.yml)


<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg" />
    <img src="docs/assets/architecture-dark.svg" width="900" alt="OpenAI-compatible local router that translates SDK requests into direct HTTP calls to Andorra Code hosted inference with no CLI subprocess per request." />
  </picture>
  <br />
  <sub>Generated from <a href="diagrams/architecture.motion"><code>diagrams/architecture.motion</code></a> using <a href="https://github.com/Ekonop/readme-motion">readme-motion</a>.</sub>
</p>

OpenAI-compatible local router for **Andorra Code** hosted inference — works on
Linux, macOS, and Windows.

It calls `https://inference.andorracode.com/v1/chat/completions` directly over
HTTP — no `andorra --prompt` subprocess per request — and exposes a plain
OpenAI-style API on `http://127.0.0.1:8787/v1`:

- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions` (streaming and non-streaming)

Any OpenAI-compatible client (OpenAI SDKs, Cline, Continue, curl, …) can point
at it. It uses **your own** signed-in Andorra Code account: the access token is
read through the CLI's own auth module and refreshed automatically.

## Requirements

- Node.js **22.19+** (matches the Andorra Code CLI requirement; tested on Node
  22 and 24, Linux/macOS/Windows). No npm dependencies.
- The [Andorra Code](https://andorracode.com) CLI installed and signed in:
  - **macOS / Linux** — `curl -fsSL https://updates.andorralabs.com/cli/install.sh | sh`
  - **Windows** — `npm install -g @andorra-labs/code` (or install the desktop
    app from [andorracode.com](https://andorracode.com))
  - Then sign in with `andorra login`.

## Install

```bash
git clone https://github.com/Ekonop/andorra-router.git
cd andorra-router
node server.mjs
```

The router loads `andorra-gate.json` and the Andorra CLI auth module at startup.
There is nothing to `npm install`.

### Windows

```powershell
git clone https://github.com/Ekonop/andorra-router.git "$HOME\Projects\andorra-router"
cd "$HOME\Projects\andorra-router"
node server.mjs
```

The router locates the CLI auth module automatically in the global npm prefix
(`%APPDATA%\npm\node_modules\@andorra-labs\code\dist\src\auth\index.js`), next
to the running `node.exe`, under `%USERPROFILE%\.andorracode\runtime\...`, or
via `npm root -g`. If your CLI is in a custom location, override it:

```powershell
$env:ANDORRA_AUTH_MODULE = "D:\npm\lib\node_modules\@andorra-labs\code\dist\src\auth\index.js"
node server.mjs
```

Auto-start at sign-in (no admin rights needed — creates a hidden launcher in
your Startup folder and starts the router now):

```powershell
powershell -ExecutionPolicy Bypass -File .\windows\install-windows.ps1
# optional: -Port 8787 -BindHost 127.0.0.1 -ApiKey "my-secret"
# remove the Startup entry and stop the router:
powershell -ExecutionPolicy Bypass -File .\windows\install-windows.ps1 -Uninstall
```

The CLI's secret is stored in Windows Credential Manager, so token refresh
works whenever you are signed in.

## Run

```bash
node server.mjs
# or
npm start
```

Environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `ROUTER_HOST` | `127.0.0.1` | Bind address. Keep it on loopback unless you add an API key. |
| `ROUTER_PORT` | `8787` | Listen port. |
| `ROUTER_API_KEY` | _(unset)_ | If set, `/v1/*` requires `Authorization: Bearer <key>`. `/health` stays open. |
| `ROUTER_TIMEOUT_MS` | `300000` | Upstream request timeout in ms. |
| `ANDORRACODE_HOME` | `~/.andorracode` | Andorra Code home directory (`%USERPROFILE%\.andorracode` on Windows). |
| `ANDORRA_AUTH_MODULE` | _(auto-discovered)_ | Full path to `@andorra-labs/code/dist/src/auth/index.js` if auto-discovery misses. |
| `ANDORRA_INFERENCE_BASE` | `https://inference.andorracode.com/v1` | Upstream API base URL. |
| `ROUTER_DEFAULT_MODEL` | `qwen4-35b` | Fallback model for the `andorra` alias. |

## Usage

Check that it is up and signed in:

```bash
curl -s http://127.0.0.1:8787/health
```

Non-streaming chat completion:

```bash
curl -s http://127.0.0.1:8787/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{
    "model": "andorra/qwen4-35b",
    "messages": [{"role": "user", "content": "Say hello in one word."}]
  }'
```

Streaming:

```bash
curl -N -s http://127.0.0.1:8787/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{
    "model": "andorra/qwen4-35b",
    "stream": true,
    "messages": [{"role": "user", "content": "Count from 1 to 5."}]
  }'
```

Python with the official OpenAI SDK:

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8787/v1", api_key="unused")

resp = client.chat.completions.create(
    model="andorra/qwen4-35b",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(resp.choices[0].message.content)
```

Notes:

- `model` accepts `andorra` (default model from your Andorra config), an
  `andorra/<model>` name, or a bare upstream model id such as `qwen4-35b`.
- Streaming passes through the upstream SSE stream, including the non-standard
  `delta.reasoning` field on reasoning models.
- Your own `system` / `developer` messages are appended to the Andorra gate
  prompt; user/assistant messages are forwarded as-is.

## Service / auto-start

### macOS / Linux — systemd user service

A portable user unit is included as [`andorra-router.service`](andorra-router.service).
It assumes the repository is cloned to `~/Projects/andorra-router`; adjust the
paths if it lives elsewhere.

```bash
mkdir -p ~/.config/systemd/user
cp andorra-router.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now andorra-router.service
```

To start at boot without logging in, enable lingering:

```bash
loginctl enable-linger "$USER"
```

On Linux the CLI's secret lives in your desktop keyring, so token refresh
requires an unlocked user session (the service restarts on failure until then).

### Windows — Startup launcher

Use [`windows/install-windows.ps1`](windows/install-windows.ps1) as shown in
the Windows section above.

## How it works

Andorra Code's hosted models answer only requests that look like they came
"through Andorra Code". The gate is **body-based** — the request must carry:

1. the full 6279-char CLI `## Core Rules` system prompt as the first system
   message, and
2. the `complete_agent` tool definition in the `tools` array.

This router injects both (`andorra-gate.json`), sets `tool_choice: "none"` so
the model answers as a plain assistant, and authenticates with your Cognito
access token obtained via the CLI's own `auth` module (`getAccessToken()`),
cached until near expiry and refreshed on `401`.

Auth module discovery (`lib/auth-module.mjs`) checks the bundled runtime layout
(`~/.andorracode/runtime/node/...`), the global npm prefix
(`%APPDATA%\npm\node_modules` on Windows, `/usr/local/lib/node_modules` etc. on
POSIX), the directory next to the running `node` binary, and finally
`npm root -g`. `ANDORRA_AUTH_MODULE` overrides everything.

Gate notes from the reverse-engineering bisection:

- shorter prefixes of the system prompt fail, 1-char mutations pass — it is a
  length/content threshold, not an exact hash;
- `tool_choice: "none"` is accepted;
- client system/developer text can be appended to the gate prompt.

## Disclaimer

This is an unofficial community project, not affiliated with or endorsed by
Andorra Labs / Andorra Code. It does not include or redistribute the Andorra
Code CLI. You need your own Andorra Code account and must comply with the CLI's
license and terms of service. Use at your own risk.

## License

MIT — see [LICENSE](LICENSE).
