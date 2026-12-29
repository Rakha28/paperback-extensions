# MadaraDex Turnstile solver service

MadaraDex 3.4.17 first asks this self-hosted endpoint for a Turnstile token:

```
POST https://31-59-109-113.sslip.io/solve
Authorization: Bearer <SOLVER_TOKEN>
Content-Type: application/json

{"url":"https://madaradex.org/title/.../chapter-1/","sitekey":"0x...","action":"mdx_reader_document","cdata":"..."}
```

It returns `{"success":true,"token":"...","elapsed_ms":6850,"solver":"proofofbot-local"}`.
If the endpoint fails, the extension falls back to the free hosted ProofOfBot API and then to the app web view.

## How it works

`server.py` is a small authenticated Python stdlib HTTP wrapper around
[`proofofbots/cloudflare-challenge-solver`](https://github.com/proofofbots/cloudflare-challenge-solver),
the browserless `cf-solve` binary also used by the hosted ProofOfBot service. It runs in a V8 isolate on the VPS,
needs no browser or proxy, and limits concurrent solves (default 2).

## Deployment (Ubuntu 24.04, dedicated IP)

1. Download the Linux release of `cloudflare-challenge-solver` from its GitHub repository and extract it to
   `/opt/turnstile-solver/cf-bin/` so the binary is
   `/opt/turnstile-solver/cf-bin/cloudflare-challenge-solver/cf-solve`.
2. Copy `server.py`, `mdx-turnstile.service` and `mdx-solver.nginx.conf` to `/opt/turnstile-solver/` (or the nginx sites directory).
3. Create `/opt/turnstile-solver/server.env` from `server.env.example` (mode 600) and set `SOLVER_TOKEN`.
   The same token is bundled in `src/MadaraDex/turnstileSolver.ts`; rotate both together.
4. Enable the service: `systemctl enable --now mdx-turnstile`.
5. Put the nginx site in place (update `server_name` to your hostname) and issue a certificate:
   `certbot --nginx -d 31-59-109-113.sslip.io --non-interactive --agree-tos --register-unsafely-without-email --redirect`.
6. Check `GET /health`, then a `POST /solve` with a real sitekey, action, cdata and bearer token.

`31-59-109-113.sslip.io` is a free wildcard DNS name that resolves to the VPS dedicated IP `31.59.109.113`.
If the VPS IP, hostname or token changes, update `OWN_SOLVER_URL` and `OWN_SOLVER_TOKEN` in
`src/MadaraDex/turnstileSolver.ts` and rebuild.

## Notes

- Cloudflare risk scoring depends heavily on the egress IP reputation. A residential proxy can serve as a secondary
  path for this endpoint if the VPS IP is ever blocked; the current VPS dedicated IP solves directly without one.
- The old Playwright/Chrome experiments are not needed for the deployed solution.
