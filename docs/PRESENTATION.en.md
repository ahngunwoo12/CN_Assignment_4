# Packet Lab: approximately three-minute demonstration

Before presenting, start the server, open its printed URL, select English, and keep **Auto movement** on. Leave the server console open. Read the spoken paragraphs; use the actions as prompts. Timings include brief observation pauses.

## 0:00–0:25 — Purpose

**Action:** Point to the source, TCP, and UDP panels.

“Packet Lab compares two ways to send the same live position updates: TCP and UDP. TCP provides reliable, ordered delivery while the connection remains usable. UDP does not guarantee delivery or order. This project asks what happens when a receiving application cannot process updates quickly enough.”

## 0:25–0:50 — Healthy link

**Action:** Select **Healthy link**, confirm **Real sockets**, check Auto movement, and observe for 5–10 seconds.

“The left panel is the source. The other panels show the received positions. Both should follow the source under normal conditions. This mode uses actual Node.js TCP and UDP sockets on this computer's loopback interface. It is not an internet speed test.”

## 0:50–1:30 — A slow receiver

**Action:** Select **Slow receiver** and wait 10–15 seconds. Point to TCP's **Current data age** and **Pending updates**, then UDP's **Observed seq. gaps**.

“Each receiver now waits after processing a message. TCP continues to deliver earlier inputs in order, so pending inputs and the age of the displayed state can increase. If the real UDP receive buffer fills, datagrams can be dropped and sequence numbers may be skipped. The exact gaps depend on the operating system and timing.

“Current data age means time since the displayed position was created, including application waiting. It is not network round-trip time. Here we are observing receiver overload, not measuring IP packet loss or TCP retransmissions.”

## 1:30–1:40 — Save the evidence

**Action:** Select **Save results as CSV** before changing the experiment.

“I will save the actual-socket results now. Changing the experiment starts a new record, so I save this evidence first.”

## 1:40–2:30 — A separate loss model

**Action:** Select **Loss experiment**. Confirm **Network model** and point to **EDUCATIONAL NETWORK MODEL**. Observe the initial 15% loss probability, raise it to 30%, and point to the event log and **Modeled losses**.

“From this point, the results come from a clearly labeled educational model. This does not inject real packet loss into the socket experiment. Both paths use the same loss probability, with independent draws for individual events.

“The TCP model retries a lost message and holds later messages for ordered delivery. The UDP model does not retry and the app chooses the newest arriving sequence number. Choosing the newest update is application behavior, not a UDP guarantee. These retry timings are simplified model rules, not measurements of real TCP.”

## 2:30–3:00 — Interpretation and development

“The conclusion is not that UDP is always faster. A file needs all its data, while a live position display may value a newer update more than an older one. The choice depends on the application and receiving conditions.

“Agentic AI assisted this project's design, implementation, and verification. I distinguish AI-assisted work from the checks and explanations I have personally completed.”

Before using the last sentence, prepare one truthful example of your own work. Do not claim that you wrote every component, independently ran every test, or verified another operating system unless you actually did. The [AI development record](AI-DEVELOPMENT.md) describes the collaboration without inventing student actions.

If a gap does not appear immediately, observe longer and describe the actual result. Do not read a predetermined drop count or present configured model probability as an exact measured loss rate.
