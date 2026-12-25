# Security Policy

## Supported Versions

Security fixes are applied to the latest published `latest` / minor release line. Older tags do not receive backports.

| Version | Supported |
|---|---|
| `1.9.x` (current) | Yes |
| `< 1.9.0` | Please upgrade to the latest release |

## Reporting a Vulnerability

**Please do not open a public GitHub Issue for security vulnerabilities.**

Use GitHub's built-in **Private Vulnerability Reporting** on this repository:

- Go to the **[Security Advisories](https://github.com/ChrisBoardoo/Lan-Party-Manager/security/advisories/new)** page and click **"Report a vulnerability"**.

### What to include

- Affected version (image tag or desktop `.msi` version) and deployment setup (Docker Compose, reverse proxy, etc.)
- Steps to reproduce or a minimal proof of concept
- Potential impact (what an unauthenticated user or regular member can access or modify)

### Response expectations

- **Acknowledgement:** within **48 hours**
- **Fix & disclosure:** once confirmed and patched, a new Docker image tag is published with a short, honest note in the Release changelog. We will credit you in the advisory if you would like to be named.

## Scope Notes

LAN Party Manager is designed for private, invite-only friend groups running on a LAN or behind a reverse proxy. Reports covering authentication/authorization bypasses, SSRF, XSS, SQL injection, path traversal, or secret leakage are always in scope.
