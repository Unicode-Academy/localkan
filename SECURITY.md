# Security policy

Localkan lets a server start AI agents and run commands on the machine where the bridge runs. Security problems can therefore reach that machine, so please report them privately.

## Reporting a vulnerability

Use GitHub's private reporting: **Security → Report a vulnerability** on this repository. Please do not open a public issue or pull request for a vulnerability.

Include what an attacker can do, the steps to reproduce, and the versions you tested (commit of the server and web, bridge version). We aim to answer within 7 days and to fix confirmed issues as fast as their severity requires. We will credit you in the release notes unless you prefer otherwise.

## Supported versions

Only the latest release and the `main` branch receive fixes.

## Scope

In scope, for example:

- Reaching another user's data, or using the server without an account.
- Making a bridge run commands or read files without the account owner's action.
- Secrets leaving the bridge machine unmasked (logs, screens, diffs relayed to the server).
- Bypassing `SETUP_TOKEN`, sessions or device pairing.

Out of scope:

- What an agent does with the permissions you gave it: agents run without per-command approval by design (see the [security model](README.md#security-model)).
- Attacks that need control of the server account or of the bridge machine already.
- Vulnerabilities in Orca or in the agent CLIs: report those to their projects.

## Hardening a self-hosted server

- Serve it over HTTPS behind a reverse proxy (see `deploy/nginx/localkan.conf.example`).
- Set `SETUP_TOKEN` before the first start, and use a strong password.
- Keep the backend and frontend containers bound to `127.0.0.1` (the default) when the proxy is on the same machine.
- Update the server and the bridge regularly.
