# Incident Relay

Incident Relay is a browser prototype for NOC incident triage and shift handoff, built for the Open Agentic Web Challenge. Three agents review an alert and draft a handoff: `coordinator` delegates to `analyst` and `guide`. An operator edits and reviews the draft and can post it to a simulated board.

Every incident, service, team, runbook and metric in this repository is invented. No real systems, providers or infrastructure are contacted by the default demo or by the tests.

## Run locally

Requirements: Node.js 22 or later. There are no dependencies to install.

```sh
cd ~/Documents/Incident-Relay
node --test tests.mjs
node server.mjs     # serves 127.0.0.1:8740 (app), 8741 (peer artifacts), 8742 (fixture)
```

Open `http://127.0.0.1:8740/`. Use `127.0.0.1`, not `localhost`: the fixture checks the exact Origin.

### Site modes

**Static demo (default).** This is what a visitor gets when the files are served by any static host. The page decides its mode without making any request:

- **Bundled data:** cases, manifest and network load as JSON module imports, which are ordinary static assets. `app.js` contains no `fetch` calls of its own.
- **In-browser board:** posting goes to an explicitly labelled in-browser synthetic board, `synthetic://in-browser/board/entries`. Nothing leaves the tab.
- **Same write rules as loopback mode:** the confirmation shows destination and arguments, the idempotency key stays stable, late-ack and lost-request simulations report `unknown`, verification is a separate read, and nothing retries.
- **Disabled options:** "Ask local review peer" and "Read local MCP runbook" are disabled, so the demo never contacts the visitor's localhost.
- **Provider calls:** the default provider is Simulation, with no provider calls. Model mode needs the visitor to enter a base URL, model and key, and to confirm each request.

**Loopback mode (local opt-in).** Loopback mode needs both of these:

1. The local marker `<meta name="relay-mode" content="loopback" data-peer=… data-fixture=…>`. `server.mjs` adds it only when its app server serves `index.html`. The `index.html` file on disk has no marker.
2. A page origin that is exactly `http://127.0.0.1:<port>`.

A page carrying the marker on any other origin (remote HTML, `localhost`, HTTPS, other loopback addresses) stays in static mode. A marker on a loopback page with invalid or overlapping origins stops the app.

**Checker markers.** The question input has `data-agent-check="input"` and the Run button has `data-agent-check="send"`. These attribute values have not been confirmed against the official checker.

### Alternative ports

If the default ports are taken, choose three different unused ports from 1024 to 65535:

```sh
RELAY_APP_PORT=18740 RELAY_PEER_PORT=18741 RELAY_FIXTURE_PORT=18742 node server.mjs
```

Then open `http://127.0.0.1:18740/`. Any variable you leave unset keeps its default.

- All three servers bind to `127.0.0.1` only.
- The app reads the actual peer and fixture origins from the local marker. It accepts only exact `http://127.0.0.1:<port>` origins and does not fetch `/config.json`. The server still serves `/config.json` for local tooling.
- The fixture accepts only requests whose Origin is the configured app origin. Requests from other ports get 403.
- Startup fails closed. Invalid values, duplicate ports, or any bind error (for example `EADDRINUSE`) close every server already started and exit with status 1. Startup never connects to an existing listener.
- Collisions are detected only by the operating system's bind error. Some systems allow binding `127.0.0.1:<port>` while another process holds the wildcard address on that port. Pick ports you know are free rather than relying on collision detection.
- The server adjusts the default review binding and allowed peer origin to the selected port in served JSON. Source files are unchanged. A denied origin takes precedence.

## Files

| File | Purpose |
| --- | --- |
| `agent-manifest.json` | Manifest: two named networks, front agents, closed peer policy and a placeholder router |
| `relay.network.json` | JSON agent network: `metadata` plus three `tools` (agents) |
| `links.json` | Published review URL for the optional peer |
| `review.network.json` | Separate single-agent review network |
| `composition.mjs` | Graph and schema validation, scoped URL resolution, budgets and peer policy |
| `runtime.mjs` | Graph validation, delegation, provider streaming, MCP client, simulated write and verification |
| `app.js`, `index.html`, `style.css` | Browser UI |
| `cases.json` | Five invented alerts |
| `fixture.mjs` | Loopback fixture: MCP runbook tool and an in-memory handoff board |
| `server.mjs` | Loopback app and peer servers plus the fixture, with port configuration and fail-closed startup |
| `tests.mjs` | Local tests (`node:test`) |

## Behaviour

**Network loading and validation.** The app selects the exact relay entry. The peer resolver treats the last URL component as the network name, selects one matching manifest entry and resolves its JSON path relative to the site base or as an absolute URL. It validates the graph before model use. The supported profile has named agents with text instructions and a required string input. Schema key order is immaterial. Duplicate names or edges, missing or unreachable nodes, extra executable fields on agents, cycles and invalid schemas stop execution.

**Execution bounds.** The UI runs one request at a time. An exercise shares 90 seconds and 20 remote calls across peer discovery, MCP and inference. Each peer GET has an eight-second timeout. MCP has 15 seconds total. Graphs allow up to 12 agents, six execution levels, three peer levels and 24,000 serialized characters per network. The local graph runs three agents. Composed runs allow at most 12 invocations. The model limit is 350 requested tokens and 6,000 received text characters per reply. Read arguments and identifiers share 1,024 characters, draft calls 4,096. Board operations have separate five-second timeouts.

**Bounded history.** Each alert keeps its latest four question and answer turns. Only the coordinator receives history, clipped to 600 characters per field.

**Simulation mode (default).** Deterministic local rules produce the evidence, next checks and handoff. No model is called. Simulation does not establish MVP conformance. The manifest uses a reserved .invalid placeholder. There is no working default inference service.

**Model mode (optional).** Choose a compatible HTTPS router, model and key. Each POST requires approval. The key stays in tab memory and can be cleared in settings. The bundled graph uses four streamed requests, or five with review enabled. The analyst requests read_case for the selected fixture. The coordinator can return text or propose_handoff with only a summary. Either path produces a draft. Only the operator can review and authorize a write.

**Peer network (optional).** Enable “Ask local review peer” and run triage. The app resolves the review link, requests consent separately for manifest and definition, and runs the peer front agent locally. Fetches omit credentials, referrers and redirects. The caller passes synthetic observations through its own inference path. History, private state, operator question, site actions and keys stay out of peer input. No private-context sharing is enabled. The result returns to the local coordinator.

**MCP runbook (optional).** Enable “Read local MCP runbook” for the loopback exercise. Each initialization, initialized notification, tools/list page and get_runbook request shows its destination and parameters for approval. Only the synthetic read is supported. The client handles JSON or SSE replies, up to four discovery pages and a run-scoped session ID. Session permissions shows the most recent 24 decisions in this tab.

**Simulated board write.** After a draft is marked reviewed, the desk shows the exact destination (`POST http://127.0.0.1:8742/board/entries`) and the JSON arguments that will be sent. The arguments are `key` (idempotency key), `incident`, `team` and `summary`. They are validated before any request: only known fields, an incident that exists, the team that owns that incident, and a summary of 1 to 1,200 characters. The confirmation prompt repeats the destination and arguments.

Write outcomes:

| State | Meaning |
| --- | --- |
| `not_sent` | Operator declined, or validation failed |
| `rejected` | Board returned 4xx (for example 409 when a key is reused with different content) |
| `acknowledged` | Board returned 2xx. This is an acknowledgement only, not verification |
| `unknown` | Timeout, lost connection or 5xx after the request was sent |
| `verified` | A separate GET returned an entry matching every argument |
| `not_found` / `mismatch` / `unchecked` | Result of the separate read |

The write is attempted once per click, and the app never retries it. After `acknowledged` or `unknown`, posting stays disabled until the operator runs "Verify by separate read". If the read reports `not_found`, the operator may post again manually with the same key and arguments. The fixture treats an identical repeat as idempotent. The "Fixture behaviour" selector demonstrates two timeout cases: the board commits and acknowledges late, or the request is lost before commit.

## What the tests cover

Running `node --test tests.mjs` gives 39 passing tests. Every server the tests start binds to an ephemeral or explicitly chosen loopback port, so the tests never use the default ports.

- All five fixtures produce handoffs containing their ID, priority, runbook, evidence, uncertainty and steps, with trace order analyst → guide → coordinator.
- Malformed graphs are rejected: duplicate agent, missing reference, cycle, extra executable field, missing schema, unknown reference, wrong front man.
- The invocation budget holds even after the graph is mutated.
- `read_case` scope and router URL policy (HTTPS only, no query or credentials).
- Peer consent before each GET, an exact manifest entry, omitted credentials and no redirects.
- SSE decoding: byte-split frames, truncated streams, streamed tool-call fragments, unexpected or wrong tools.
- A model run against a mocked provider: four streamed requests, tool delegation result passed back, bounded history reaching the coordinator, and no request when consent is declined.
- MCP: a full handshake and call against the real loopback fixture, denial before discovery and before the call, unknown runbook, a non-loopback address refused.
- Fixture binding: the address is `127.0.0.1`, and requests without the expected Origin get 403.
- Write argument validation, destination and argument visibility before the write, and no request when the operator declines.
- Acknowledged versus verified; the post-write timeout after commit reports `unknown` with one POST and is later verified by read; the lost write reports `unknown` with one POST, no retry, and the read returns `not_found`.
- Port configuration: defaults, overrides, out-of-range or malformed values, duplicate ports.
- Exact loopback origin parsing (rejects `localhost`, HTTPS, missing port, paths, queries, credentials, other loopback addresses).
- Alternative ports end to end: `/config.json` reports the bound origins; the peer serves only public artifacts; the fixture accepts the configured app origin and rejects the default app origin and the peer origin; peer loading, MCP, write and verify work on the new ports.
- Collisions on each of the app, peer and fixture ports: startup fails with `EADDRINUSE`, the other ports are released, and the blocking test listener receives no connection.
- The `node server.mjs` command exits with status 1, with nothing printed to stdout, on an invalid port or a collision.
- Site mode: loopback only with the marker and an exact loopback page origin. A remote, `localhost`, HTTPS, IPv6, other-loopback, `null` or file origin carrying the marker stays static. A marker on a loopback page with invalid or overlapping origins fails closed.
- Only the served loopback page carries the marker (not `index.html` on disk, not the peer server). `index.html` has the `data-agent-check` input and send attributes.
- `app.js` contains no `fetch` calls or `config.json` reference. Its network calls sit behind the loopback gate (source check).
- A static session runs a handoff, write, identical repeat, conflicting repeat, late acknowledgement, lost request and verification reads with zero `fetch` calls and exactly five board POSTs.
- The in-browser board cannot be combined with a loopback or network destination, and only its preview carries the in-browser label.


- Additional tests cover schema permutations, a distinct second-origin network, relative and absolute resolution, policy denial, nested network cycles, expired deadlines and remote-call exhaustion.
- A synthetic router test checks that the caller's model wins, the peer receives no prior turns or private question, and the peer result reaches the coordinator. A proposal with an extra destination fails validation.
- Mock MCP tests cover session scoping, paginated discovery, SSE frames and notifications before the matching reply. The actual fixture uses JSON.

## MVP evidence and remaining validation

Reference: [Minimum Viable Specification, profile 0.3, 18 November 2026](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md), especially sections 2–6. Deterministic simulation is an exercise. It does not prove conformance.

| Area | Local evidence | Remaining validation |
| --- | --- | --- |
| Publication | Manifest, both resolved networks and links served as JSON with CORS on two loopback origins | Test public HTTPS hosting and an independent consumer. Check the applicable challenge version and official checker. |
| Browser | Scripted browser checks covered denied peer access, approved review, MCP, handoff, human review, board acknowledgement and separate verification. The static demo also completed a verified write with zero cross-origin resources. | Repeat in target browsers with real prompts. Browser smoke checks are separate from the Node suite. Static hosts must serve JSON modules with the correct MIME type. |
| Model | In-memory streams test delegation, tool fragments, proposal validation and caller-owned routing. No live credentials were used. | Test a permitted provider for CORS, streaming, model capabilities, billing prompts and credential isolation. There is no funded default inference service. |
| Peer composition | Closed allowlist, deny precedence, per-contact consent, exact selection and scoped input. The local review network adds a separate result. | Validate against independently authored networks. The loader supports the documented text schema and direct network URL edges. It does not implement arbitrary schemas, executable bundles, private-field forwarding or external writes. |
| MCP and actions | Approved synthetic runbook reads, operator-owned board writes and independent reads. Timeouts stay unknown. | Verify independent MCP compatibility if expanding beyond the local read tool. There is no general remote MCP catalog or authentication flow. |
| Limits | Mutated graph budget, depth, timed-out writes, expired shared deadline and blocked origins are tested. | Confirm full-duration cancellation and browser suspension behavior. The automated deadline test uses a shortened interval. |

The static demo intentionally disables loopback integrations. Do not expose the fixture or point public visitors at local ports. A production peer configuration would need a reviewed HTTPS binding, policy and UI enablement. The demo board resets on refresh in static mode or server restart in loopback mode.

## Submission status

See [local entry draft](SUBMISSION.md) and [browser capture](incident-relay.png). The [challenge rules](https://cognizant-agenticweb.devpost.com/rules) require a public working URL, a description, screenshots and a public YouTube demonstration. The demo should stay under two minutes and include the entrant explaining the browser workflow. The [public demo](https://dineshravichandiran.github.io/incident-relay/) runs on GitHub Pages. The manifest is served as JSON with cross-origin access. A browser smoke check generated a handoff, recorded a human-approved simulated write and confirmed it by a separate read. An entrant-narrated video and the Devpost submission are pending. This folder contains no license grant.
