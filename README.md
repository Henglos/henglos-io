<p align="center">
  <img src="assets/banner.jpg" alt="Henglos IO" width="100%">
</p>

<p align="center"><b>Program microcontrollers as visual workflows.</b></p>

<p align="center">
  <a href="https://hio.henglos.com"><img src="https://img.shields.io/badge/Try_online-hio.henglos.com-35d363?style=for-the-badge" alt="Try online at hio.henglos.com"></a>
  <a href="https://docs.henglos.com/henglos-io"><img src="https://img.shields.io/badge/Docs-docs.henglos.com-555555?style=for-the-badge" alt="Documentation"></a>
</p>

---

Henglos IO lets you wire sensors, actuators and logic on a visual canvas, run it on a real board,
and step through it action by action, with every value on screen. Boards run
[MicroPython](https://micropython.org); every board and component is a package you can install,
or write yourself. Use it online, with nothing to install, or host it on your own machine or server.

> [!WARNING]
> Henglos IO is in **beta**: things may still change between versions.

## Try it online

Open **[hio.henglos.com](https://hio.henglos.com)** and sign in with Google, GitHub or an email.
Then plug a board (an ESP32 to start with) into your computer by USB:

1. Create a workflow in the **Hub** and wire its actions on the canvas.
2. In the bottom bar, pick **Browser** as the driver and **Add device…** to choose the board's port.
3. **Compile**, **Flash**, then **Play**: the workflow is stored on the board and runs on its own.

Flashing from the browser uses Web Serial, so it needs Chrome or Edge on the desktop. To debug step
by step, [pair a driver](https://docs.henglos.com/henglos-io/getting-started/pair-a-driver).

## Host it yourself

You need [Docker](https://www.docker.com) and a board.

**1. Start Henglos IO**, using the installation script:

```bash
curl -fsSL https://get.henglos.com/henglos-io | sh
```

It downloads the deployment files into `./henglos`, generates the secrets and starts everything.
Open `http://hio.localhost` and create your account. To deploy it by hand, see
[Self-hosting](https://docs.henglos.com/henglos-io/getting-started/self-hosting).

**2. Connect your board**: flash it from the browser as above, or run a driver on the computer it's
plugged into:

```bash
npm install -g @henglosio/cli
hio driver configure http://localhost
hio driver login <pair-token> "My bench"     # the token from the studio's Drivers page
hio driver start
```

**3. Create a workflow** in the studio, pick your board and its port, then **Compile**, **Flash**
and **Play**.

## License

[Sustainable Use License](LICENSE): fair-code, free to use and modify for your own or your
company's internal use.
