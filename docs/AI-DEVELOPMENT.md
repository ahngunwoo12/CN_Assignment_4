# Agentic AI development record

The assignment requires Agentic AI to be part of the development process. In this project, an AI coding agent worked from the user's assignment and subsequent guidance to produce the implementation, supporting tests, documentation, and classroom packaging.

## Collaboration recorded in this work

| Role | Contribution |
| --- | --- |
| User | Supplied the assignment and professor's submission notice; requested explanations of TCP/UDP, demonstration guidance, a runnable classroom package, and preparation for GitHub submission. |
| AI coding agent | Developed the socket-based experiment and separate educational model; implemented supporting protocol, engine, and HTTP tests; assisted local verification, bilingual presentation, documentation, and packaging work. |
| AI review agents | Independently reviewed requirement interpretation, protocol explanations, demonstration claims, and portable-package risks, and helped prepare documentation. |

These are AI-assisted development activities. They do not establish that the student independently wrote every component or personally performed every agent-executed check.

## Decisions that matter to the assignment

- Use actual `node:net` TCP and `node:dgram` UDP sockets in the backend, rather than representing all communication as an animation.
- Separate a slow receiving application from simulated network loss. The actual experiment exercises socket buffering and backpressure; the educational model supplies explicitly simulated loss and retries.
- Parse TCP as a byte stream with message framing, rather than assuming each `data` event is one application message.
- Label state age correctly. It includes application waiting and is not network RTT.
- Explain that observed sequence gaps are not a definitive packet-loss percentage and that UDP does not itself choose the newest state.
- Keep execution local, require no external npm packages, and document how the professor can download and run the system.

## Verification and its limits

The project includes protocol, experiment-engine, HTTP, and bilingual-interface tests, including real loopback socket operations. The latest agent-run Windows check passed **26 tests**. This is a record of agent-executed verification, not a claim that the student personally ran every check. The test command is:

```sh
node --test tests/*.test.mjs
```

Development validation has been on Windows. The code uses cross-platform Node.js APIs, but this record does not claim independent macOS or Linux testing. Screenshots show a particular run; OS timing and UDP buffer behavior can change subsequent results. The model is a simplified teaching tool, not a complete implementation of TCP or an internet performance measurement.

## Student explanation

Before presenting, the student should be able to explain why ordered completeness and fresh state can lead to different application choices, identify which mode uses real sockets, and read the CSV and screen metrics correctly.

If a personal work statement is required, add only specific actions actually completed, such as running a documented command, observing a particular experiment, or explaining a piece of code. This document intentionally does not invent manual testing, authorship, names, student IDs, or an uploaded repository URL.
