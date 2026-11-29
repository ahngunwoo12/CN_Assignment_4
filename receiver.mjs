import net from 'node:net';
import dgram from 'node:dgram';
import { parentPort, workerData } from 'node:worker_threads';
import { decodeFrame, FrameParser, FRAME_BYTES, UDP_BUFFER_BYTES } from './protocol.mjs';

const controls = new Int32Array(workerData.controls);
const protocol = workerData.protocol;

function receive(sample) {
  parentPort.postMessage({ type: 'receive', sample, receivedAt: Date.now(), bytes: FRAME_BYTES });
  // Each protocol has its own worker/event loop. Blocking THIS receiving app
  // leaves the OS sockets to do their real flow control/buffering. No TCP
  // messages are deliberately dropped and no synthetic IP loss is injected.
  const delay = Atomics.load(controls, 0);
  if (delay > 0 && !Atomics.load(controls, 1)) Atomics.wait(controls, 1, 0, delay);
}

function failure(error) {
  parentPort.postMessage({ type: 'error', message: error.message });
}

if (protocol === 'tcp') {
  const server = net.createServer(socket => {
    socket.setNoDelay(true);
    const parser = new FrameParser();
    socket.on('data', chunk => {
      try {
        for (const sample of parser.push(chunk)) {
          if (Atomics.load(controls, 1)) return;
          receive(sample);
        }
      } catch (error) { failure(error); socket.destroy(); }
    });
    socket.on('error', failure);
  });
  server.on('error', failure);
  server.listen(0, '127.0.0.1', () => {
    parentPort.postMessage({ type: 'ready', port: server.address().port });
  });
} else {
  const socket = dgram.createSocket('udp4');
  socket.on('error', failure);
  socket.on('message', message => {
    try { receive(decodeFrame(message)); } catch (error) { failure(error); }
  });
  socket.bind(0, '127.0.0.1', () => {
    socket.setRecvBufferSize(UDP_BUFFER_BYTES);
    parentPort.postMessage({
      type: 'ready', port: socket.address().port,
      recvBufferBytes: socket.getRecvBufferSize()
    });
  });
}
