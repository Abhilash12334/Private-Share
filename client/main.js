// client/main.js

require('dotenv').config({ path: require('path').join(__dirname, '../.env') }); 
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const io = require('socket.io-client');

let win = null;
let socket = null;

function createWindow() {
    win = new BrowserWindow({
        width: 800,
        height: 600,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    });
    win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

ipcMain.on('socket-connect', (event, { serverUrl, roomName }) => {
    if (socket) {
        socket.disconnect();
        socket = null;
    }

    socket = io(serverUrl, {
        transports: ['websocket', 'polling'],  // ✅ websocket first
        upgrade: false,
        reconnectionAttempts: 8,               // ✅ more retries
        reconnectionDelay: 1500,
        timeout: 60000                         // ✅ longer timeout for cold starts
    });

    socket.on('connect', () => {
        win.webContents.send('socket-event', { event: 'connect', data: null });
        socket.emit('join-room', roomName);
    });

    socket.on('connect_error', (err) => {
        win.webContents.send('socket-event', { event: 'connect_error', data: err.message });
    });

    socket.on('user-joined', (userId) => {
        win.webContents.send('socket-event', { event: 'user-joined', data: userId });
    });

    socket.on('callUser', (data) => {
        win.webContents.send('socket-event', { event: 'callUser', data });
    });

    socket.on('callAccepted', (signal) => {
        win.webContents.send('socket-event', { event: 'callAccepted', data: signal });
    });

    socket.on('disconnect', () => {
        win.webContents.send('socket-event', { event: 'disconnect', data: null });
    });
});

ipcMain.on('socket-emit', (event, { eventName, data }) => {
    if (socket && socket.connected) {
        socket.emit(eventName, data);
    }
});

ipcMain.on('socket-get-id', (event) => {
    event.returnValue = socket ? socket.id : null;
});

ipcMain.handle('get-env-config', () => ({
    stunUrl:       process.env.STUN_URL,
    turnUrl1:      process.env.TURN_URL_1,
    turnUrl2:      process.env.TURN_URL_2,
    turnUrl3:      process.env.TURN_URL_3,
    turnUrl4:      process.env.TURN_URL_4,
    turnUsername:  process.env.TURN_USERNAME,
    turnCredential:process.env.TURN_CREDENTIAL,
    globalServer:  process.env.GLOBAL_SERVER_URL,
}));