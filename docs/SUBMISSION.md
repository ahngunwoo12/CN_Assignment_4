# Assignment 4 submission

The professor's notice requests a **GitHub repository link and screenshots of the developed system**. The professor will download, run, and evaluate the project. GitHub is strongly preferred; the notice permits a ZIP alternative if GitHub causes problems.

## What to submit

- Repository: https://github.com/ahngunwoo12/CN_Assignment_4
- Screenshot download: https://github.com/ahngunwoo12/CN_Assignment_4/releases/download/v1.0.0/CN_Assignment_4-screenshots.zip
- Optional Windows portable build: https://github.com/ahngunwoo12/CN_Assignment_4/releases/download/v1.0.0/packet-lab-windows-x64.zip
- The requested screenshots, attached through the course's submission interface. They are also included in this repository for convenient review:
  - [Healthy link — actual sockets](screenshots/01-normal-en.jpg).
  - [Slow receiver — actual sockets](screenshots/02-bottleneck-en.jpg).
  - [Loss experiment — educational model](screenshots/03-model-en.jpg).

Use English UI screenshots for the professor. Captions should distinguish actual socket measurements from the educational model. A repository link points to downloadable source; it is not itself a hosted running application.

## Make the download runnable

Include the source, `public/`, `package.json`, tests, launchers, and documentation. Check that the downloaded repository opens with:

```sh
node server.mjs
```

The source requires Node.js 20+ and a modern browser. It has no external npm dependencies. The README explains the server URL, an occupied-port alternative, the automatic-port launcher, shutdown, both experiment modes, and how to read the metrics.

If a portable package is provided, distribute the Windows x64 ZIP as a release asset or as the permitted ZIP alternative. It must contain the app, its launcher, the bundled runtime, and that runtime's license. The user must extract the whole archive before launching. A Windows runtime is not a cross-platform executable; source execution is a separate option. Testing has been on Windows only.

Generated `runtime/`, `releases/`, and `work/` folders belong outside the GitHub source history. Keep necessary source and screenshot assets in the repository. A source ZIP downloaded from GitHub requires Node.js; a portable ZIP must explicitly say that it includes Node.js.

## Final checks

- Download a clean copy rather than relying on files outside the repository.
- Run the documented command and confirm that the UI and real TCP/UDP receivers start.
- Confirm English is the default and the Korean language control works.
- Use **Save results as CSV** in **Real sockets** mode before switching to **Network model**.
- Confirm the three screenshot files render in the README.
- Confirm the professor can access the submitted repository or ZIP.
- Describe the AI collaboration honestly; add personal actions only when completed.

The repository and its contents are prepared separately from the course submission form. The student submits the repository link and screenshot attachments through the course platform; this project does not submit the assignment automatically.
