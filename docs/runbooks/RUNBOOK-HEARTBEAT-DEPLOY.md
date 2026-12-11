# Runbook: deploy the heartbeat Worker

The heartbeat Worker (`workers/heartbeat/`) runs on Cloudflare's own cron every 15 minutes. It GETs the fixed `/health` URLs in `src/probe.ts`, reads the status code only, and writes one log line. If an alert address is set it also posts the target name and code. It never reads a body, keeps no header and sends no visitor data.

Today its targets are staging only. A production URL is a code change and waits until the owner opens production.

## One-time setup (the owner, in the browser; nothing in chat)

1. Settings, Environments, New environment: `heartbeat-deploy`. Required reviewers: the owner. Deployment branches: `main` only.
2. In Cloudflare, create an API token named `ourwkrp-heartbeat-deploy`: permission Workers Scripts: Edit, limited to the one account. Cloudflare scopes this permission to the account, not to one script; that is as narrow as it allows. Rotate it every 90 days.
3. In the environment add the secret `CLOUDFLARE_DEPLOY_TOKEN` (that token) and the variable `CLOUDFLARE_ACCOUNT_ID` (not a secret).
4. Optional: the secret `ALERT_WEBHOOK_URL`, the address of the existing monitoring display. Leave it unset to get the log line only. No alert is sent between 9 PM and morning CT by the display's own rules; this Worker does not decide that.

## Deploy

Actions, "heartbeat deploy", Run workflow from `main`, type `DEPLOY`. The owner approves the run. It deploys the commit it ran from.

## Prove it worked

Cloudflare dashboard, Workers, `ose-heartbeat`, Logs: a `HEARTBEAT` line every 15 minutes with `"ok":true`.

## Off

Delete the Worker in the dashboard, or deploy a version with no cron. Rotate or delete the token when you stop using it.
