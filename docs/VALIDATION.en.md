# Validation record

Date: 29 November 2026. Host: Windows x64, Node.js v24.22.3.

## Automated checks

`node --test tests/*.test.mjs`: **26 passed, 0 failed**.

Coverage includes fixed-size TCP framing under split/coalesced reads, FIFO delivery after backpressure, deterministic educational loss/recovery, 100% modeled loss followed by recovery, reset epochs, actual loopback TCP and UDP, HTTP endpoints, CSV metadata, origin/Host checks, and the EN/KO translation module.

Language checks cover dictionary and interpolation parity, English as the independent default, URL and saved-language priority, persistence, blocked browser storage, DOM/accessibility/title changes, localized structured events, and the translation-module HTTP route.

## Browser verification

- English initial interface verified.
- Switched to Korean without resetting the live experiment; the title, controls, metrics, explanations and packet log changed language.
- Reloading retained Korean; switching back restored English.
- Verified the narrow responsive layout and the desktop layout.
- Captured normal communication, an actual receiver bottleneck, and the separately labeled educational model.

A fresh clone downloaded from GitHub also passed all 26 tests and the launcher's actual TCP/UDP check. The Windows portable ZIP was extracted into a Korean/spaced folder and launched with no Node.js on PATH while the default port was occupied; it selected an available port and passed the same actual-socket startup check.

One actual-socket screenshot shows TCP state age of 7,502 ms versus UDP state age of 219 ms, with 163 observed UDP sequence gaps. These are one run's observations, not universal protocol performance or a measured internet packet-loss rate. The receiver interval was 120 ms and the actual UDP buffer was 16,384 bytes.

## Interpretation limits

The real experiment uses loopback sockets and slows receiving applications. It does not inject IP loss or measure TCP retransmission counts. The model separately simulates loss, delay, retries and ordered delivery. State age includes application queues and is not RTT. UDP freshness is an application policy, not a transport guarantee.

The agent performed these implementation and verification checks. The student should record only their own completed review, testing and interpretation as personal work.
