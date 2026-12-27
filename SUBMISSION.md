# Incident Relay

**Tagline**  
Turn an alert into an evidence-backed shift handoff that a human can verify.

## Entry links

- [Public demo](https://dineshravichandiran.github.io/incident-relay/)
- [Source repository](https://github.com/dineshravichandiran/incident-relay)
- [Public agent manifest](https://dineshravichandiran.github.io/incident-relay/agent-manifest.json)
- [Screenshot](incident-relay.png)
- Public YouTube demo pending entrant narration

## Project description

A sudden spike in checkout latency arrives just before shift change. The database pool is nearly full, but the observations cannot establish cause. Incident Relay shows the readings, highlights the missing traces and pairs the alert with two concrete checks from a synthetic runbook.

A browser coordinator brings together an analyst and a runbook guide. In the local exercise, an operator can also request a second network's assessment and inspect every contact before approving it. The operator edits the draft and decides whether to post it to a simulated board. If the response is lost, the workspace reports uncertainty and offers a separate verification read. It never retries a write automatically.

All five exercises use invented data. Simulation runs without a model. Optional model mode uses an operator-selected compatible router. There is no connection to operational infrastructure.

## Browser walkthrough for the entrant

| Time | Show and explain |
| --- | --- |
| 0–20 s | Select IR-2048. Compare the 1,840 ms reading with the 800 ms threshold. Explain why correlation leaves the cause uncertain. |
| 20–40 s | Inspect RB-17, choose Handoff and point out the analyst, guide and coordinator in the trace. Identify the run as deterministic simulation. |
| 40–65 s | Edit the handoff and mark it reviewed. Inspect the simulated destination and request ID. |
| 65–95 s | Select late acknowledgement. Approve the post, wait for the unknown outcome and verify by a separate read. Explain why a blind retry could duplicate work. |
| 95–110 s | Show the empty provider settings and explain the limits of local testing. Keep all credentials off screen. |

Record the public demo and explain the workflow in your own voice. Keep the video under two minutes and publish it on YouTube. The screenshot shows the local exercise with peer review and MCP. The public demo uses an in-browser synthetic board. The original workflow and optional model settings use synthetic data only.
