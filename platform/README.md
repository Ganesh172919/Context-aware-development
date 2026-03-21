# ContextOS Labs Runtime

`platform/` is the experimental Python runtime lane for ContextOS.

It is active, versioned, and smoke-tested, but it is not part of the stable CLI/SDK release contract. Treat it as an optional labs surface for local experimentation, not as the canonical product path.

## Status

- lane: `labs-python`
- maturity: `experimental`
- primary interface: local HTTP server plus lightweight Python client
- verification: `python -m unittest discover -s platform/tests -v`

## What It Includes

- `main.py`: local runtime entrypoint
- `server.py`: HTTP routes and OpenAPI document
- `cli.py`: interactive CLI against the local server
- `sdk.py`: lightweight Python client
- `config.toml`: local env contract

## Local Run

```powershell
cd platform
python main.py
```

Health and docs:

- `GET /health`
- `GET /docs`

## Environment Contract

- `OPENAI_API_KEY`: optional key used by the runtime's AI engine when generation endpoints are exercised
- `platform/config.toml`: runtime host, port, feature flags, rate limits, and plugin behavior

## Verification

```powershell
python -m unittest discover -s platform/tests -v
```

The smoke test boots the runtime on a temporary port and probes the `/health` endpoint.
