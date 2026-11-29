# Packet Lab

**Computer Networks — Assignment 4** · [GitHub repository](https://github.com/ahngunwoo12/CN_Assignment_4)

An interactive comparison of **real TCP and UDP sockets** when a receiver processes live position updates slowly. A separate educational model demonstrates how simulated delay, loss, retries, and ordered delivery affect the displayed state.

The interface opens in English; use the **EN / 한국어** language control for Korean. [Original Korean documentation](docs/README.ko.md).

**Downloads:** [Windows x64 portable ZIP — Node.js included](https://github.com/ahngunwoo12/CN_Assignment_4/releases/download/v1.0.0/packet-lab-windows-x64.zip) · [English screenshots ZIP](https://github.com/ahngunwoo12/CN_Assignment_4/releases/download/v1.0.0/CN_Assignment_4-screenshots.zip).

## Run from source

Requirements: **Node.js 20 or later** and a modern web browser. The app uses only Node.js built-in modules: **no npm install, external account, or internet connection is required** once the source and Node.js are available.

Download and extract the repository, open a terminal in its root folder, and run:

```sh
node server.mjs
```

Open the address printed in the terminal. The default is `http://127.0.0.1:8787`. If that port is occupied, use `node server.mjs --port 8788` and open the new address. Stop the server with **Ctrl+C**.

The optional classroom launcher chooses an available port and opens the browser:

```sh
node classroom.mjs
```

On Windows, `start.cmd` provides the same convenient launch. Keep its console open during the demo. The [portable Windows package](https://github.com/ahngunwoo12/CN_Assignment_4/releases/tag/v1.0.0) includes Node.js: extract the entire ZIP and double-click `start.cmd`. That package targets **Windows 10/11 x64** and needs no separate Node.js installation.

The source uses cross-platform Node.js APIs; testing to date has been on Windows. macOS and Linux have not been independently verified. Open the server URL rather than opening `public/index.html` directly. Static hosting such as GitHub Pages cannot run this socket backend.

## Five-minute evaluation

1. Keep **Auto movement** on. Select **Healthy link** and observe both received positions for 5–10 seconds. The selected run mode is **Real sockets**.
2. Select **Slow receiver**. Wait 10–15 seconds and compare TCP's **Current data age** and **Pending updates** with UDP's **Observed seq. gaps**. The actual number of gaps depends on OS buffering and timing.
3. Select **Save results as CSV** before changing experiments to retain the actual-socket record. Preset buttons and mode changes start a fresh run.
4. Select **Loss experiment**. The selected run mode changes to **Network model**, and the screen identifies an **EDUCATIONAL NETWORK MODEL**. Observe the initial 15% loss probability, then raise it to 30% and inspect the event log and **Modeled losses**.
5. Optionally save a separate model CSV. Do not combine model outputs with actual-socket measurements as if they were one network benchmark.

Turn Auto movement off to drag the source position or use arrow keys/WASD. Reset starts a fresh run; all open tabs share the same in-memory experiment.

## What is real and what is modeled?

| | Real sockets | Network model |
| --- | --- | --- |
| Transport | `node:net` TCP and `node:dgram` UDP over `127.0.0.1` | A separate application-level simulation |
| Slow receiver | A receiving worker waits after processing each message | Configurable simulated delay |
| Loss | UDP datagrams can be dropped when the real OS receive buffer fills | An explicit loss probability for both paths, using independent draws |
| TCP behavior | Actual stream framing, ordered receiving, and sender backpressure | Simplified retry and ordered-delivery scheduling |
| Does not measure | IP loss, TCP retransmission counts, or congestion-control behavior | Real TCP retransmission timing or internet performance |

In actual mode, each path receives the same position, creation timestamp, and sequence number. Each application message is **16 KiB**, padded to make a slow receiver visible in a short demo. Header overhead is not included in this size. The target send frequency is **30 updates per second**; actual timing depends on the OS and event loop.

TCP and UDP receivers run in separate worker threads. TCP uses a fixed-size frame parser because a TCP `data` event is not a message boundary. The sender respects `write()`/`drain` backpressure and keeps a FIFO queue; new updates pause at a queue limit of 4,096. UDP uses a small real receive buffer whose reported size is displayed in the UI.

The model is deliberately simpler than TCP: it does not implement actual ACKs, segments, RTT estimation, window management, congestion control, or exponential backoff. The app displays only a newer sequence number when UDP messages arrive out of order. Selecting newer state is an **application policy**, not a UDP guarantee.

## Read the measurements correctly

| Metric | Meaning |
| --- | --- |
| Current data age (`ageMs`) | Time since the displayed position was generated, including application queues and receiver waiting. **Not network RTT.** |
| Delivery time (`deliveryMs`) | Time from position generation to processing by the receiving app. |
| Sent / received | Socket writes or successful send callbacks versus messages processed by the receiving app; a send does not prove delivery. |
| Observed seq. gaps (`missing`, Real sockets) | Cumulative sequence gaps observed on arrival. It excludes an unseen trailing sequence and does not subtract later reordered arrivals. **Not a definitive packet-loss percentage.** |
| Modeled losses (`missing`, Network model) | UDP messages intentionally lost by the model. |
| Pending updates (`queue`) | Generated TCP inputs not yet processed by the receiving app, including queued and in-flight messages. |

Pausing new sends does not cancel in-flight reception. Once no newer coordinate is generated, the last displayed coordinate continues to get older. Actual-mode TCP retransmissions are unmeasured (`null`), not claimed to be zero.

The result is not “UDP is always faster.” Compare completeness, ordering, freshness, receiver capacity, and the needs of the application.

## Screenshots

Healthy link — actual loopback sockets:

![Healthy link in English](docs/screenshots/01-normal-en.jpg)

Slow receiver — actual sockets and slow receiving applications:

![Slow receiver in English](docs/screenshots/02-bottleneck-en.jpg)

Loss experiment — separately labeled educational model:

![Educational loss model in English](docs/screenshots/03-model-en.jpg)

## Implementation and verification

```text
Browser -- HTTP input/state --> Node.js experiment engine
                                |-- TCP socket --> TCP receiver worker
                                `-- UDP socket --> UDP receiver worker

Model mode: a separate delay/loss/retry scheduler replaces socket reception.
```

- `server.mjs`: local HTTP server, static assets, JSON API, and CSV export.
- `engine.mjs`: experiment state, real senders, queues, and educational model.
- `receiver.mjs`: receiving worker for each protocol.
- `protocol.mjs`: fixed-size message format, TCP framing, and seeded randomness.
- `public/`: bilingual UI, movement canvases, graph, and controls.
- `tests/`: protocol, engine, and HTTP checks.

Run the tests with:

```sh
node --test tests/*.test.mjs
```

The latest recorded Windows run passed **26 tests**. The tests exercise real loopback sockets and the bilingual interface. They do not require an exact UDP drop count, which varies with OS timing. Configuration and measurements are in memory and are cleared on reset or shutdown. The server binds only to `127.0.0.1` for a single-user local demonstration.

Agentic AI assisted implementation and verification. See the [validation record](docs/VALIDATION.en.md), [AI development record](docs/AI-DEVELOPMENT.md), [English presentation script](docs/PRESENTATION.en.md), and [submission checklist](docs/SUBMISSION.md).
