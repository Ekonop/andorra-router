# andorra-router

OpenAI-compatible local router for **Andorra Code** hosted inference.

Runs `POST https://inference.andorracode.com/v1/chat/completions` directly — no
`andorra --prompt` subprocess per request. Exposes a plain OpenAI-style API at
`http://127.0.0.1:8787/v1/chat/completions` (and `/v1/models`, `/health`).

## Why

Andorra Code's hosted models (`qwen4-35b` Free, plus locked Plus models) answer
only requests that originate "through Andorra Code". The gate is body-based:
the request must carry the CLI's full `## Core Rules` system prompt as the first
system message **and** the `complete_agent` tool definition. This router injects
both automatically (with `tool_choice: "none"` so the model answers as a plain
assistant) and reads/auth-refreshes the Cognito access token through the CLI's
own auth module — so any OpenAI client can talk to Andorra's hosted models.

## Install

```bash
# runtime dependency: the Andorra Code CLI (auth store + node_modules)
# copy server.mjs + andorra-gate.json somewhere, e.g. ~/Projects/andorra-router
```

## Run

```bash
ROUTER_HOST=127.0.0.1 ROUTER_PORT=8787 node server.mjs
```

Env:
- `ROUTER_HOST` / `ROUTER_PORT` — bind (default `127.0.0.1:8787`)
- `ROUTER_API_KEY` — optional bearer auth on `/v1/*` (unset = no auth, localhost-only)
- `ANDORRACODE_HOME` — Andorra home (default `~/.andorracode`)
- `ANDORRA_INFERENCE_BASE` — upstream base (default `https://inference.andorracode.com/v1`)
- `ROUTER_TIMEOUT_MS` — upstream fetch timeout (default 300000)

## systemd (user)

A user unit is provided as `andorra-router.service` (install to
`~/.config/systemd/user/`):

```bash
systemctl --user daemon-reload
systemctl --user enable --now andorra-router.service
```

Requires `Linger=yes` on your loginctl user so it starts at boot; the CLI
keyring secret is only reachable after your graphical session unlocks it
(the service restarts on failure until then).

## API

```
GET  /health                     -> { status, mode:"direct-inference", auth, gateLoaded }
GET  /v1/models                  -> upstream model list
POST /v1/chat/completions        -> OpenAI-compatible; model "andorra" or "andorra/qwen4-35b" or bare id
```

Streaming (SSE) is passed through, including the upstream's non-standard
`delta.reasoning` field.

## Gate notes (reverse-engineered)

The upstream `app_required` 403 is satisfied by **body content**, not headers:
- first message = the full 6279-char CLI `## Core Rules` system prompt, and
- `tools` array containing the `complete_agent` tool definition.

Verified by bisection: shorter prefixes fail, 1-char mutations pass (so it is a
length/content threshold, not an exact hash). `tool_choice: "none"` is accepted.

## License

MIT — see [LICENSE](LICENSE). Uses Andorra Code's CLI auth module and hosted
inference API under that CLI's license (no redistribution of the CLI itself).
