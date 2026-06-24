# ⬡ Private-Share

> **A cross-platform desktop app for secure peer-to-peer file transfer and real-time chat using Electron and WebRTC — no servers, no cloud, just direct encrypted connections.**

---

## ✨ Features

- 🔒 **End-to-end encrypted** — data flows directly between peers via WebRTC
- 🏠 **Local Wi-Fi mode** — works completely offline, no internet needed
- 🌍 **Global mode** — connect with anyone on the internet via a signaling server
- 📁 **Multi-file transfer** — queue and send multiple files in one session
- ⏸️ **Pause & resume** — control transfers mid-flight
- 💬 **Encrypted chat** — real-time messaging alongside file transfer
- 📡 **Auto peer discovery** — detects nearby devices on the same network via UDP broadcast
- 📊 **Live speed & ETA** — real-time transfer speed and estimated time remaining

---

## 🖥️ Tech Stack

| Layer | Technology |
|---|---|
| Desktop shell | Electron |
| P2P transport | WebRTC via `simple-peer` |
| Signaling (local) | Socket.IO (self-hosted) |
| Signaling (global) | Socket.IO on Render |
| Peer discovery | UDP broadcast |
| TURN/STUN | Metered.ca relay servers |

---

## 📁 Project Structure

```
P2P_PROJECT/
├── client/
│   ├── index.html       # UI
│   ├── main.js          # Electron main process
│   └── renderer.js      # App logic & WebRTC
├── server/
│   ├── index.js         # Signaling server (Socket.IO)
│   └── package.json
├── .env                 # ⚠️ Your secrets — never commit this
├── .env.example         # Template for required env variables
├── .gitignore
└── package.json
```

---

## 🚀 Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v18 or higher
- npm

### 1. Clone the repository

```bash
git clone https://github.com/your-username/private-share.git
cd private-share
```

### 2. Install dependencies

```bash
# Root (Electron app)
npm install

# Signaling server
cd server
npm install
cd ..
```

### 3. Set up environment variables

Copy the example file and fill in your own credentials:

```bash
cp .env.example .env
```

Open `.env` and replace the placeholder values:

```
METERED_API_URL=https://privateshare.metered.live/api/v1/turn/credentials?apiKey=your_api_key_here
GLOBAL_SERVER_URL=https://your-signaling-server.onrender.com
```

> Get your API key at [metered.ca](https://www.metered.ca/)

### 4. Run the app

```bash
# Start the Electron app
npm start
```

For **Global mode**, you also need to run the signaling server:

```bash
cd server
node index.js
```

---

## 🔌 How to Use

### Local Wi-Fi Mode (Offline)
1. Both devices must be on the **same Wi-Fi network**
2. Select **Local WiFi** mode
3. Nearby peers appear automatically in the dropdown — select one
4. Enter the same **Room Name** on both devices and click **Join**
5. Once connected, drag & drop files or use the file picker to send

### Global Internet Mode
1. Select **Global Internet** mode
2. Enter the same **Room Name** on both devices and click **Join**
3. The app connects through the hosted signaling server
4. Transfer files and chat as normal

---

## 🔐 Security

- All file and chat data is transmitted **directly between peers** over an encrypted WebRTC data channel
- The signaling server only brokers the initial handshake — it **never sees your files or messages**
- TURN servers are only used as a relay fallback when a direct connection isn't possible
- All secrets are stored in `.env` and never committed to the repository

---

## 🌐 Deploying the Signaling Server

The global signaling server can be deployed to [Render](https://render.com) for free:

1. Push the `server/` folder to a GitHub repo
2. Create a new **Web Service** on Render
3. Set the build command to `npm install` and start command to `node index.js`
4. Copy the deployed URL into your `.env` as `GLOBAL_SERVER_URL`

---

## 📄 Environment Variables Reference

| Variable | Description |
|---|---|
| `METERED_API_URL` | Full Metered API URL with your API key for TURN credentials |
| `GLOBAL_SERVER_URL` | Your deployed signaling server URL |

---

