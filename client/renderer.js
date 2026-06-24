// client/renderer.js

const { ipcRenderer } = require('electron');
const Peer = require('simple-peer');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const { webUtils } = require('electron');

// --- 0. INITIALIZATION ---
let peer = null;
let fileQueue = [];
let isTransferring = false;
let speedInterval = null;
let currentStream = null;
let isPaused = false;
let amISender = false;
let mySocketId = null;
let peerConfiguration = {};   // ← filled after env loads
let GLOBAL_SERVER_URL = '';   // ← filled after env loads

// Load secrets from main process, then boot the app
ipcRenderer.invoke('get-env-config').then(env => {
    peerConfiguration = {
        iceServers: [
            { urls: env.stunUrl },
            { urls: env.turnUrl1, username: env.turnUsername, credential: env.turnCredential },
            { urls: env.turnUrl2, username: env.turnUsername, credential: env.turnCredential },
            { urls: env.turnUrl3, username: env.turnUsername, credential: env.turnCredential },
            { urls: env.turnUrl4, username: env.turnUsername, credential: env.turnCredential },
        ]
    };
    GLOBAL_SERVER_URL = env.globalServer;
});

// UI Elements
const connectionMode = document.getElementById('connectionMode');
const ipInput = document.getElementById('ipInput');
const roomInput = document.getElementById('roomInput');
const joinBtn = document.getElementById('joinBtn');
const statusDisplay = document.getElementById('status');
const fileInput = document.getElementById('fileInput');
const sendFileBtn = document.getElementById('sendFileBtn');
const pauseBtn = document.getElementById('pauseBtn');
const transferStatus = document.getElementById('transferStatus');
const progressBar = document.getElementById('progressBar');
const speedStatus = document.getElementById('speedStatus');
const chatBox = document.getElementById('chatBox');
const chatInput = document.getElementById('chatInput');
const sendMsgBtn = document.getElementById('sendMsgBtn');
const fileListDisplay = document.getElementById('fileList');
const peerList = document.getElementById('peerDiscoveryList');

// --- SPEED & ETA TRACKER ---
function startSpeedTracker(totalSize, getCurrentBytesFn) {
    let lastBytes = 0;
    let lastTime = Date.now();
    if (speedInterval) clearInterval(speedInterval);

    speedInterval = setInterval(() => {
        if (isPaused) return;
        const currentBytes = getCurrentBytesFn();
        const currentTime = Date.now();
        const bytesDiff = currentBytes - lastBytes;
        const timeDiff = (currentTime - lastTime) / 1000;

        if (timeDiff > 0 && bytesDiff > 0) {
            const speedMBps = ((bytesDiff / timeDiff) / (1024 * 1024)).toFixed(2);
            const remainingBytes = totalSize - currentBytes;
            const etaSeconds = Math.ceil(remainingBytes / (bytesDiff / timeDiff));
            speedStatus.innerText = `Speed: ${speedMBps} MB/s | ETA: ${etaSeconds}s`;
        }
        lastBytes = currentBytes;
        lastTime = currentTime;
    }, 500);
}

function stopSpeedTracker() {
    if (speedInterval) { clearInterval(speedInterval); speedInterval = null; }
    speedStatus.innerText = "Transfer Complete";
}

// --- 1. LOCAL IP & UDP DISCOVERY (untouched) ---
function getLocalIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) return iface.address;
        }
    }
    return '127.0.0.1';
}

const myIp = getLocalIp();
ipInput.value = myIp;
statusDisplay.innerText = `Your IP: ${myIp}`;

const discoveryPort = 41234;
const udpSocket = dgram.createSocket('udp4');
let discoveredPeers = {};

udpSocket.on('error', () => udpSocket.close());
udpSocket.on('message', (msg) => {
    try {
        const peerData = JSON.parse(msg.toString());
        if (peerData.ip && peerData.ip !== myIp) {
            if (!discoveredPeers[peerData.ip]) {
                discoveredPeers[peerData.ip] = peerData.name;
                updateDiscoveryUI();
            }
        }
    } catch (e) {}
});

udpSocket.bind(discoveryPort, () => udpSocket.setBroadcast(true));

setInterval(() => {
    if (connectionMode.value === 'local') {
        const payload = JSON.stringify({ ip: myIp, name: os.hostname() });
        udpSocket.send(payload, discoveryPort, '255.255.255.255');
    }
}, 3000);

function updateDiscoveryUI() {
    peerList.innerHTML = '<option value="">-- Select Nearby Peer --</option>';
    for (const [ip, name] of Object.entries(discoveredPeers)) {
        const opt = document.createElement('option');
        opt.value = ip;
        opt.text = `${name} (${ip})`;
        peerList.add(opt);
    }
}

peerList.addEventListener('change', () => {
    if (peerList.value) ipInput.value = peerList.value;
});

// --- 2. CONNECTION LOGIC ---
joinBtn.addEventListener('click', () => {
    const roomName = roomInput.value.trim();
    if (!roomName) return alert("Enter a room name!");

    if (connectionMode.value === 'local') {
        // ── LOCAL MODE: unchanged, direct socket.io in renderer ──
        const localIo = require('socket.io-client');
        const serverUrl = `http://${ipInput.value}:5000`;
        statusDisplay.innerText = "Connecting to Server...";

        const localSocket = localIo.connect(serverUrl);

        localSocket.on('connect', () => {
            statusDisplay.innerText = "Connected! Joining Room...";
            statusDisplay.style.color = "green";
            localSocket.emit('join-room', roomName);
        });

        localSocket.on('user-joined', (userId) => {
            statusDisplay.innerText = "Peer found! Handshaking...";
            statusDisplay.style.color = "orange";
            if (peer) peer.destroy();
            peer = new Peer({ initiator: true, trickle: true, config: peerConfiguration });
            peer.on('signal', data => localSocket.emit('callUser', { userToCall: userId, signalData: data, from: localSocket.id }));
            setupPeerEvents(peer);
        });

        localSocket.on('callUser', (data) => {
            if (!peer || peer.destroyed) {
                peer = new Peer({ initiator: false, trickle: true, config: peerConfiguration });
                peer.on('signal', signal => localSocket.emit('answerCall', { signal, to: data.from }));
                setupPeerEvents(peer);
            }
            peer.signal(data.signal);
        });

        localSocket.on('callAccepted', (signal) => {
            if (peer && !peer.destroyed) peer.signal(signal);
        });

    } else {
        // ── GLOBAL MODE: socket.io runs in main.js via IPC ──
        statusDisplay.innerText = "Connecting to Server...";
        statusDisplay.style.color = "orange";

        ipcRenderer.send('socket-connect', {
            serverUrl: GLOBAL_SERVER_URL,
            roomName
        });
    }
});

// ── GLOBAL MODE: receive all socket events from main.js ──
ipcRenderer.on('socket-event', (event, { event: evtName, data }) => {
    if (evtName === 'connect') {
        mySocketId = ipcRenderer.sendSync('socket-get-id');
        statusDisplay.innerText = "Connected! Joining Room...";
        statusDisplay.style.color = "green";
    }

    else if (evtName === 'connect_error') {
        statusDisplay.innerText = `Server Error: ${data}`;
        statusDisplay.style.color = "red";
    }

    else if (evtName === 'user-joined') {
        const userId = data;
        statusDisplay.innerText = "Peer found! Handshaking...";
        statusDisplay.style.color = "orange";

        if (peer) peer.destroy();
        peer = new Peer({ initiator: true, trickle: true, config: peerConfiguration });

        peer.on('signal', signalData => {
            ipcRenderer.send('socket-emit', {
                eventName: 'callUser',
                data: { userToCall: userId, signalData, from: mySocketId }
            });
        });
        setupPeerEvents(peer);
    }

    else if (evtName === 'callUser') {
        if (!peer || peer.destroyed) {
            peer = new Peer({ initiator: false, trickle: true, config: peerConfiguration });
            peer.on('signal', signal => {
                ipcRenderer.send('socket-emit', {
                    eventName: 'answerCall',
                    data: { signal, to: data.from }
                });
            });
            setupPeerEvents(peer);
        }
        peer.signal(data.signal);
    }

    else if (evtName === 'callAccepted') {
        if (peer && !peer.destroyed) peer.signal(data);
    }

    else if (evtName === 'disconnect') {
        statusDisplay.innerText = "Server disconnected.";
        statusDisplay.style.color = "red";
    }
});

// --- 3. PEER DATA & CHAT (untouched) ---
function setupPeerEvents(p) {
    p.on('connect', () => {
        statusDisplay.innerText = "Connected (Encrypted)";
        statusDisplay.style.color = "green";
        transferStatus.innerText = "Connected! Ready to transfer.";
        transferStatus.style.color = "green";
        sendFileBtn.disabled = fileQueue.length === 0;
        appendMessage('System', 'Secure connection established.');
    });

    p.on('error', (err) => {
        statusDisplay.innerText = "Connection Dropped!";
        statusDisplay.style.color = "red";
        stopSpeedTracker();
    });

    p.on('close', () => {
        statusDisplay.innerText = "Peer Disconnected.";
        statusDisplay.style.color = "red";
        stopSpeedTracker();
    });

    p.on('data', data => {
        try {
            const msg = JSON.parse(data.toString());
            if (msg.type === 'chat') appendMessage('Peer', msg.text);
            else if (msg.type === 'metadata') handleMetadata(msg);
            else if (msg.type === 'control') {
                isPaused = (msg.action === 'pause');
                pauseBtn.innerText = isPaused ? "Peer Paused" : "Pause";
                pauseBtn.disabled = isPaused;
                if (amISender && currentStream) isPaused ? currentStream.pause() : currentStream.resume();
                speedStatus.innerText = isPaused ? "Transfer Paused..." : "Resuming...";
            }
        } catch (e) {
            handleRawData(data);
        }
    });
}

function sendChatMessage() {
    const text = chatInput.value.trim();
    if (!text || !peer || !peer.connected) return;
    peer.send(JSON.stringify({ type: 'chat', text }));
    appendMessage('You', text);
    chatInput.value = '';
}
sendMsgBtn.addEventListener('click', sendChatMessage);
chatInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') sendChatMessage(); });

function appendMessage(sender, text) {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'display:flex; flex-direction:column; margin:2px 0;';

    if (sender === 'System') {
        wrapper.innerHTML = `<span style="text-align:center; font-size:0.78em; color:#6b7280; font-style:italic; padding:2px 0;">${text}</span>`;
    } else {
        const isYou = sender === 'You';
        wrapper.style.alignItems = isYou ? 'flex-end' : 'flex-start';

        // Sent = whitish blue | Received = pinkish purple
        const bg     = isYou ? 'rgba(180,220,255,0.18)' : 'rgba(220,150,220,0.18)';
        const border = isYou ? 'rgba(180,220,255,0.35)' : 'rgba(220,150,220,0.35)';
        const radius = isYou ? '12px 12px 3px 12px'    : '12px 12px 12px 3px';

        wrapper.innerHTML = `
            <span style="font-size:0.68em; color:${isYou ? '#a8d4f5' : '#e0a0e0'}; margin-bottom:3px; letter-spacing:0.5px;">${isYou ? 'You' : 'Peer'}</span>
            <span style="
                background: ${bg};
                border: 1px solid ${border};
                color: #ffffff;
                padding: 7px 12px;
                border-radius: ${radius};
                font-size: 0.88em;
                max-width: 75%;
                word-break: break-word;
                line-height: 1.45;
                display: inline-block;
            ">${text}</span>`;
    }

    chatBox.appendChild(wrapper);
    chatBox.scrollTop = chatBox.scrollHeight;
}

// --- 4. FILE TRANSFER LOGIC (untouched) ---
let incomingFile = null;
let incomingChunks = [];
let bytesRec = 0;
let bytesSent = 0;

pauseBtn.addEventListener('click', () => {
    isPaused = !isPaused;
    pauseBtn.innerText = isPaused ? "Resume" : "Pause";
    if (amISender && currentStream) isPaused ? currentStream.pause() : currentStream.resume();
    if (peer && peer.connected) peer.send(JSON.stringify({ type: 'control', action: isPaused ? 'pause' : 'resume' }));
    speedStatus.innerText = isPaused ? "Transfer Paused..." : "Resuming...";
});

function handleFiles(files) {
    fileQueue = [...fileQueue, ...Array.from(files)];
    fileListDisplay.style.display = 'block';
    fileListDisplay.innerHTML = `<b>Queue:</b> ${fileQueue.map(f => f.name).join(', ')}`;
    if (peer && peer.connected) sendFileBtn.disabled = false;
}

sendFileBtn.addEventListener('click', () => {
    if (isTransferring || fileQueue.length === 0) return;
    sendNextFile();
});

function sendNextFile() {
    if (fileQueue.length === 0) {
        isTransferring = false;
        transferStatus.innerText = "Transfers complete!";
        return;
    }

    isTransferring = true;
    amISender = true;
    isPaused = false;
    pauseBtn.style.display = 'inline-block';
    pauseBtn.innerText = "Pause";

    const file = fileQueue.shift();
    fileListDisplay.innerHTML = `<b>Remaining:</b> ${fileQueue.map(f => f.name).join(', ')}`;

    const realPath = webUtils.getPathForFile(file);
    if (!peer || !peer.connected) return;

    peer.send(JSON.stringify({ type: 'metadata', fileName: file.name, fileSize: file.size }));

    bytesSent = 0;
    transferStatus.innerText = `Sending: ${file.name}`;
    startSpeedTracker(file.size, () => bytesSent);

    const isGlobal = connectionMode.value === 'global';
    const CHUNK_SIZE = isGlobal ? 16 * 1024 : 64 * 1024;

    currentStream = fs.createReadStream(realPath, { highWaterMark: CHUNK_SIZE });

    currentStream.on('data', chunk => {
        if (peer && peer.connected && peer._channel) {
            try {
                peer.send(chunk);
                bytesSent += chunk.length;
                progressBar.style.width = Math.floor((bytesSent / file.size) * 100) + "%";
                if (isGlobal || peer._channel.bufferedAmount > 256 * 1024) {
                    currentStream.pause();
                }
            } catch (err) { currentStream.destroy(); }
        } else currentStream.destroy();
    });

    const drainInterval = setInterval(() => {
        if (peer && peer.connected && peer._channel && peer._channel.readyState === 'open') {
            if (peer._channel.bufferedAmount === 0 && !isPaused && currentStream && currentStream.isPaused()) {
                if (isGlobal) {
                    setTimeout(() => {
                        if (currentStream && currentStream.isPaused() && !isPaused) currentStream.resume();
                    }, 5);
                } else {
                    currentStream.resume();
                }
            }
        } else clearInterval(drainInterval);
    }, isGlobal ? 10 : 5);

    currentStream.on('end', () => {
        clearInterval(drainInterval);
        stopSpeedTracker();
        currentStream = null;
        pauseBtn.style.display = 'none';
        setTimeout(sendNextFile, 500);
    });
}

function handleMetadata(meta) {
    amISender = false;
    isPaused = false;
    pauseBtn.style.display = 'inline-block';
    pauseBtn.innerText = "Pause";
    incomingFile = meta;
    incomingChunks = [];
    bytesRec = 0;
    transferStatus.innerText = `Receiving: ${meta.fileName}`;
    startSpeedTracker(meta.fileSize, () => bytesRec);
}

function handleRawData(data) {
    if (!incomingFile) return;
    incomingChunks.push(data);
    bytesRec += data.length;
    progressBar.style.width = Math.floor((bytesRec / incomingFile.fileSize) * 100) + "%";

    if (bytesRec === incomingFile.fileSize) {
        stopSpeedTracker();
        pauseBtn.style.display = 'none';
        const buf = Buffer.concat(incomingChunks);
        fs.writeFileSync(path.join(os.homedir(), 'Downloads', incomingFile.fileName), buf);
        transferStatus.innerText = "File Saved to Downloads!";
        incomingFile = null;
    }
}

// --- 5. DRAG & DROP (untouched) ---
const dropZone = document.getElementById('dropZone');
dropZone.addEventListener('dragover', (e) => e.preventDefault());
dropZone.addEventListener('drop', (e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); });
dropZone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => handleFiles(e.target.files));