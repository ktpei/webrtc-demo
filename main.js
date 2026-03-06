// Corelink WebRTC Chat Demo
// Uses browser-native RTCPeerConnection + Corelink browser lib for control plane

const CONFIG = {
  host: '127.0.0.1',
  controlPort: 20012,
  username: 'Testuser',
  password: 'Testpassword',
  workspace: 'WebRTCDemo',
  datatype: 'chat',
}

// State
let nick = 'User-' + Math.random().toString(36).slice(2, 6)
let senderStreamID = null
let receiverStreamID = null
let senderPC = null
let senderDC = null
let receiverPC = null
let receiverDC = null

// DOM
const statusEl = document.getElementById('status')
const messagesEl = document.getElementById('messages')
const msgInput = document.getElementById('msg-input')
const sendBtn = document.getElementById('send-btn')
const nickInput = document.getElementById('nick-input')
const connStatus = document.getElementById('conn-status')

nickInput.value = nick
nickInput.addEventListener('change', () => { nick = nickInput.value || nick })

// --- Logging ---

function log(msg, type = '') {
  const time = new Date().toLocaleTimeString()
  const div = document.createElement('div')
  div.className = 'log ' + type
  div.textContent = `[${time}] ${msg}`
  statusEl.appendChild(div)
  statusEl.scrollTop = statusEl.scrollHeight
  console.log(`[${type || 'info'}] ${msg}`)
}

function addMessage(nickName, text, timestamp) {
  const div = document.createElement('div')
  div.className = 'message'
  const time = timestamp ? new Date(timestamp).toLocaleTimeString() : ''
  div.innerHTML = `<span class="nick">${escapeHtml(nickName)}</span><span class="time">${time}</span><br><span class="text">${escapeHtml(text)}</span>`
  messagesEl.appendChild(div)
  messagesEl.scrollTop = messagesEl.scrollHeight
}

function addSystemMessage(text) {
  const div = document.createElement('div')
  div.className = 'system-msg'
  div.textContent = text
  messagesEl.appendChild(div)
  messagesEl.scrollTop = messagesEl.scrollHeight
}

function escapeHtml(str) {
  const d = document.createElement('div')
  d.textContent = str
  return d.innerHTML
}

// --- Corelink Packet Framing ---

function buildPacket(streamID, payload) {
  const payloadBytes = new TextEncoder().encode(payload)
  const buf = new ArrayBuffer(8 + payloadBytes.length)
  const view = new DataView(buf)
  view.setUint16(0, 0, true)                  // header size
  view.setUint16(2, payloadBytes.length, true) // data size
  view.setUint32(4, streamID, true)            // stream ID
  new Uint8Array(buf).set(payloadBytes, 8)
  return buf
}

function parsePacket(arrayBuffer) {
  const buf = new Uint8Array(arrayBuffer)
  if (buf.length < 8) return null
  const headerSize = buf[0] | (buf[1] << 8)
  const sourceID = buf[4] | (buf[5] << 8) | (buf[6] << 16) | (buf[7] << 24)
  const payload = new TextDecoder().decode(buf.slice(8 + headerSize))
  return { sourceID, payload }
}

// --- WebRTC Signaling ---

async function webrtcSignal(streamID, pc) {
  log(`WebRTC: creating offer for stream ${streamID}...`, 'webrtc')
  const offer = await pc.createOffer()
  await pc.setLocalDescription(offer)

  // Wait for ICE gathering to complete
  await new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve()
    const timeout = setTimeout(() => {
      log('WebRTC: ICE gathering timeout, proceeding with current candidates', 'warn')
      resolve()
    }, 5000)
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timeout)
        resolve()
      }
    }
  })

  const candidateCount = pc.localDescription.sdp.split('a=candidate:').length - 1
  log(`WebRTC: ICE gathering complete (${candidateCount} candidates)`, 'webrtc')
  log(`WebRTC: SDP offer generated (${pc.localDescription.sdp.length} bytes)`, 'webrtc')

  // Send SDP offer to server via control plane
  log('WebRTC: sending offer to server via webrtcSignal...', 'webrtc')
  const resp = await corelink.generic({
    function: 'webrtcSignal',
    streamID,
    sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
  })

  log('WebRTC: received SDP answer from server', 'ok')
  await pc.setRemoteDescription(new RTCSessionDescription(resp.sdp))
  log('WebRTC: remote description set', 'webrtc')
}

// --- Setup Sender WebRTC ---

async function setupSenderWebRTC() {
  log('Registering sender stream with protocol: webrtc...', '')
  const resp = await corelink.generic({
    function: 'sender',
    workspace: CONFIG.workspace,
    proto: 'webrtc',
    IP: '0.0.0.0',
    port: 0,
    alert: false,
    type: CONFIG.datatype,
    meta: '',
    from: nick,
  })
  senderStreamID = resp.streamID
  log(`Sender stream created (ID: ${senderStreamID})`, 'ok')

  // Create RTCPeerConnection + DataChannel
  log('WebRTC: creating peer connection for sender...', 'webrtc')
  senderPC = new RTCPeerConnection()
  senderDC = senderPC.createDataChannel('corelink')

  senderDC.binaryType = 'arraybuffer'
  senderPC.onconnectionstatechange = () => {
    log(`WebRTC sender connection state: ${senderPC.connectionState}`, 'webrtc')
  }

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('DataChannel open timeout')), 10000)
    senderDC.onopen = () => {
      clearTimeout(timeout)
      log('WebRTC: sender DataChannel opened', 'ok')
      resolve()
    }
    senderDC.onerror = (e) => {
      clearTimeout(timeout)
      reject(e)
    }
    // Start signaling (this triggers the server to accept the DataChannel)
    webrtcSignal(senderStreamID, senderPC).catch(reject)
  })
}

// --- Setup Receiver WebRTC ---

async function setupReceiverWebRTC() {
  log('Registering receiver stream with protocol: webrtc...', '')
  const resp = await corelink.generic({
    function: 'receiver',
    workspace: CONFIG.workspace,
    streamIDs: [],
    proto: 'webrtc',
    IP: '0.0.0.0',
    port: 0,
    echo: true,
    alert: true,
    type: [CONFIG.datatype],
  })
  receiverStreamID = resp.streamID
  log(`Receiver stream created (ID: ${receiverStreamID})`, 'ok')

  // Create RTCPeerConnection + DataChannel for receiver
  log('WebRTC: creating peer connection for receiver...', 'webrtc')
  receiverPC = new RTCPeerConnection()
  receiverDC = receiverPC.createDataChannel('corelink')

  receiverDC.binaryType = 'arraybuffer'
  receiverPC.onconnectionstatechange = () => {
    log(`WebRTC receiver connection state: ${receiverPC.connectionState}`, 'webrtc')
  }

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Receiver DataChannel open timeout')), 10000)
    receiverDC.onopen = () => {
      clearTimeout(timeout)
      log('WebRTC: receiver DataChannel opened', 'ok')
      resolve()
    }
    receiverDC.onerror = (e) => {
      clearTimeout(timeout)
      reject(e)
    }
    webrtcSignal(receiverStreamID, receiverPC).catch(reject)
  })

  // Listen for incoming data on the receiver DataChannel
  receiverDC.onmessage = (event) => {
    log(`Received data on receiver DC: ${event.data.byteLength} bytes`, 'webrtc')
    const parsed = parsePacket(event.data)
    if (!parsed) { log('Failed to parse packet (too small)', 'err'); return }
    log(`Parsed packet: sourceID=${parsed.sourceID}, payload=${parsed.payload.substring(0, 100)}`, 'webrtc')
    try {
      const msg = JSON.parse(parsed.payload)
      addMessage(msg.nick || 'Unknown', msg.text || '', msg.timestamp)
    } catch (e) {
      log(`Failed to parse message JSON: ${e.message}`, 'err')
    }
  }

  // Subscribe to existing streams if any
  log(`Receiver response streamList: ${JSON.stringify(resp.streamList)}`, 'webrtc')
  if (resp.streamList && resp.streamList.length > 0) {
    const streamIDs = resp.streamList.map(s => s.streamID)
    log(`Found ${streamIDs.length} existing stream(s), subscribing to: ${JSON.stringify(streamIDs)}`, '')
    const subResp = await corelink.generic({
      function: 'subscribe',
      receiverID: receiverStreamID,
      streamIDs,
    })
    log(`Subscribe response: ${JSON.stringify(subResp)}`, 'ok')
  } else {
    log('No existing streams to subscribe to', 'warn')
  }
}

// --- Send Message ---

function sendMessage() {
  const text = msgInput.value.trim()
  if (!text || !senderDC || senderDC.readyState !== 'open') return

  const payload = JSON.stringify({ nick, text, timestamp: Date.now() })
  const packet = buildPacket(senderStreamID, payload)
  senderDC.send(packet)
  addMessage(nick, text, Date.now())
  msgInput.value = ''
}

sendBtn.addEventListener('click', sendMessage)
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage()
})

// --- Auto-subscribe to new streams ---

const pendingStreams = []

corelink.on('receiver', async (data) => {
  log(`New stream available: ${data.streamID}`, '')
  if (!receiverStreamID) {
    log(`Receiver not ready yet, queuing stream ${data.streamID}`, 'warn')
    pendingStreams.push(data.streamID)
    return
  }
  await subscribeToStream(data.streamID)
})

async function subscribeToStream(streamID) {
  try {
    await corelink.generic({
      function: 'subscribe',
      receiverID: receiverStreamID,
      streamIDs: [streamID],
    })
    log(`Subscribed to stream ${streamID}`, 'ok')
    addSystemMessage(`A new participant joined.`)
  } catch (e) {
    log(`Failed to subscribe to ${streamID}: ${e.message}`, 'err')
  }
}

async function subscribePending() {
  for (const id of pendingStreams) {
    await subscribeToStream(id)
  }
  pendingStreams.length = 0
}

// --- Main ---

async function init() {
  try {
    log('Connecting to Corelink server...', '')
    connStatus.textContent = 'Connecting...'

    const connected = await corelink.connect(
      { username: CONFIG.username, password: CONFIG.password },
      { ControlIP: CONFIG.host, ControlPort: CONFIG.controlPort }
    )

    if (!connected) throw new Error('Connection returned false')
    log('Authenticated with Corelink server', 'ok')
    connStatus.textContent = 'Authenticated'

    // Setup receiver FIRST (before sender) to avoid server-initiated
    // notifications consuming the browser lib's retry limit during setup
    await setupReceiverWebRTC()

    // Setup sender (WebRTC)
    await setupSenderWebRTC()

    // Subscribe to any streams that arrived while setting up
    await subscribePending()

    // Enable chat UI
    msgInput.disabled = false
    sendBtn.disabled = false
    msgInput.focus()
    connStatus.textContent = 'Connected (WebRTC)'
    connStatus.style.color = '#53d769'
    log('Ready to chat!', 'ok')
    addSystemMessage('Connected. Type a message and press Enter.')
  } catch (e) {
    log(`Error: ${e.message}`, 'err')
    connStatus.textContent = 'Error'
    connStatus.style.color = '#ff453a'
    console.error(e)
  }
}

init()
