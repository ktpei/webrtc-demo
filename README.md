# Corelink WebRTC Chat Demo

A browser-based chat room that uses **WebRTC DataChannels** as the data transport through Corelink's server relay. Proves that WebRTC works as a first-class Corelink protocol using the browser's native `RTCPeerConnection` API.

## What This Proves

| Milestone 1 Claim | How This Demo Shows It |
|----|-----|
| WebRTC works as a Corelink protocol | Browser sends/receives data via WebRTC DataChannels through the server |
| Protocol is plug-and-play | Uses the same workspace/type system as UDP/TCP/WS streams |
| Server relay is protocol-agnostic | Data enters via DataChannel, is relayed by the same `relayData()` that handles UDP/TCP/WS |
| Signaling via control plane | SDP exchange happens over the existing WS control connection |

## Prerequisites

**Directory layout** (all repos as siblings):

```
parent/
  corelink-server/            # Corelink server with WebRTC support
  corelink-client-webrtc/     # Client libraries (browser lib used by demo)
  webrtc-demo/                # This project
```

**Setup**:

```bash
# 1. Install server dependencies
cd corelink-server && npm install

# 2. Install client lib dependencies (needed for browser lib)
cd ../corelink-client-webrtc/javascript && npm install

# 3. Start the server
cd ../../corelink-server && node corelink.js
```

## Quick Start

```bash
# Serve the demo (from webrtc-demo directory)
npx http-server . -c-1

# Open http://localhost:8080 in two browser tabs
# Type a message in one tab -> it appears in the other
```

Or open `index.html` directly in Chrome (may require `--allow-file-access-from-files` for local file access).

## Scenarios to Try

| Scenario | How | What It Proves |
|----------|-----|----------------|
| Two-tab chat | Open 2 tabs, type in one | WebRTC DataChannel works end-to-end through Corelink |
| Watch signaling | Check the status panel on the right | SDP offer/answer exchange is visible |
| Late join | Open a 3rd tab after others are chatting | `alert: true` auto-discovers existing streams |
| Disconnect | Close one tab | Other tabs continue working |
| DevTools | Open `chrome://webrtc-internals` | Confirms active RTCPeerConnection with bytes flowing |
| Network tab | Open DevTools -> Network | Chat messages do NOT appear as WS frames (they go via DataChannel) |

## How to Verify WebRTC Is Working

1. **Status panel**: Shows the full WebRTC handshake — SDP offer generated, ICE candidates gathered, SDP answer received, DataChannel opened
2. **`chrome://webrtc-internals`**: Open in a new tab to see live peer connections, DTLS state, SCTP channels, bytes sent/received
3. **Network tab absence**: The WS connection (control plane) is visible, but individual chat messages are NOT — because they travel via DataChannel (UDP/DTLS), not WebSocket

## How It Works

```
Browser Tab                          Corelink Server
-----------                          ---------------
                   WS Control Plane
  connect() ──────────────────────→  authenticate
  generic(sender, proto:webrtc) ──→  register source[streamID]
  generic(receiver, proto:webrtc) →  register target[streamID]

                   WebRTC Signaling (over WS)
  create RTCPeerConnection
  create DataChannel('corelink')
  generate SDP offer ─────────────→  create server-side RTCPeerConnection
                                     set remote description
                                     create SDP answer
  set remote description ←────────  return SDP answer

                   WebRTC DataChannel (DTLS/SCTP)
  dc.send(8-byte header + payload) → relayData() → dc.send() to receivers
  dc.onmessage ←────────────────── relayed data from other senders
```

## Cross-Protocol Testing

To verify that Corelink routes across protocols (WebRTC ↔ UDP/WS), you can run a Node.js client alongside this browser demo:

```bash
cd ../corelink-client-webrtc/javascript

# Create a simple sender/receiver that uses UDP but targets the same workspace/type
node -e "
const corelink = require('./corelink.lib');
const path = require('path');
(async () => {
  await corelink.connect(
    { username: 'Testuser', password: 'Testpassword' },
    { ControlIP: '127.0.0.1', ControlPort: 20012 },
    path.resolve(__dirname, '../../corelink-server/config/ca-crt.pem')
  );
  corelink.on('data', (id, data) => console.log('Received:', data.toString()));
  await corelink.createReceiver({ workspace: 'WebRTCDemo', protocol: 'udp', type: ['chat'], echo: false, alert: true });
  corelink.on('receiver', async (d) => { await corelink.subscribe({ streamIDs: [d.streamID] }); });
  console.log('UDP receiver ready. Messages from browser WebRTC will appear here.');
})();
"
```

Messages typed in the browser (WebRTC) should appear in the Node.js terminal (UDP).

## File Overview

| File | Purpose |
|------|---------|
| `index.html` | Chat UI with status panel |
| `main.js` | Corelink connection, WebRTC signaling, chat logic |
| `README.md` | This file |
