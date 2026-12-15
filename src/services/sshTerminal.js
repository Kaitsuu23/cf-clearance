import { WebSocketServer } from 'ws';
import { Client } from 'ssh2';
import { logger } from '../utils/logger.js';

/**
 * Attach WebSocket-to-SSH bridge on `/ws/ssh`.
 * Credentials are supplied per-session by the client and never persisted on the server.
 */
export const attachSshTerminal = (httpServer) => {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws/ssh') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    let sshClient = null;
    let sshStream = null;
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;

    const send = (payload) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const cleanup = () => {
      if (sshStream) {
        try { sshStream.end(); } catch { /* ignore */ }
        sshStream = null;
      }
      if (sshClient) {
        try { sshClient.end(); } catch { /* ignore */ }
        sshClient = null;
      }
    };

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }

      if (msg.type === 'connect') {
        cleanup();

        const host = String(msg.host || '').trim();
        const port = Number.parseInt(msg.port, 10) || 22;
        const username = String(msg.username || '').trim();
        const password = typeof msg.password === 'string' ? msg.password : '';
        const privateKey = typeof msg.privateKey === 'string' ? msg.privateKey.trim() : '';
        const cols = Number.parseInt(msg.cols, 10) || 100;
        const rows = Number.parseInt(msg.rows, 10) || 28;

        if (!host || !username || (!password && !privateKey)) {
          send({ type: 'error', message: 'Host, username, dan password/private key wajib diisi.' });
          return;
        }

        logger.info('SSH terminal connecting', { host, port, username, clientIp });
        send({ type: 'status', status: 'connecting' });

        const conn = new Client();
        sshClient = conn;

        conn.on('ready', () => {
          send({ type: 'status', status: 'connected' });
          conn.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
            if (err) {
              send({ type: 'error', message: `Gagal membuka shell: ${err.message}` });
              cleanup();
              return;
            }

            sshStream = stream;

            stream.on('data', (chunk) => {
              send({ type: 'data', data: chunk.toString('utf8') });
            });

            stream.stderr.on('data', (chunk) => {
              send({ type: 'data', data: chunk.toString('utf8') });
            });

            stream.on('close', () => {
              send({ type: 'status', status: 'disconnected' });
              cleanup();
            });
          });
        });

        conn.on('error', (err) => {
          logger.warn('SSH terminal error', { host, username, error: err.message });
          send({ type: 'error', message: `SSH error: ${err.message}` });
          send({ type: 'status', status: 'disconnected' });
          cleanup();
        });

        conn.on('close', () => {
          send({ type: 'status', status: 'disconnected' });
          sshStream = null;
          sshClient = null;
        });

        conn.connect({
          host,
          port,
          username,
          ...(privateKey ? { privateKey } : { password }),
          readyTimeout: 15000,
        });
        return;
      }

      if (msg.type === 'input' && sshStream && typeof msg.data === 'string') {
        sshStream.write(msg.data);
        return;
      }

      if (msg.type === 'resize' && sshStream) {
        const cols = Number.parseInt(msg.cols, 10);
        const rows = Number.parseInt(msg.rows, 10);
        if (cols > 0 && rows > 0) {
          sshStream.setWindow(rows, cols, 0, 0);
        }
      }
    });

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  return wss;
};
