import { connect } from 'node:net';

export type ScanResult = { clean: true } | { clean: false; signature: string };

export class ScannerUnavailableError extends Error {
  constructor(reason: string) {
    super(`Virus scanner unavailable: ${reason}`);
    this.name = 'ScannerUnavailableError';
  }
}

/**
 * Minimal clamd client (INSTREAM over TCP): the file is streamed in chunks, clamd answers
 * "stream: OK" or "stream: <signature> FOUND". No file touches the disk.
 */
export class ClamAvScanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 15_000,
  ) {}

  scan(bytes: Buffer): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: this.host, port: this.port });
      let reply = '';
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        fn();
      };
      socket.setTimeout(this.timeoutMs, () => done(() => reject(new ScannerUnavailableError('timeout'))));
      socket.on('error', (e) => done(() => reject(new ScannerUnavailableError((e as NodeJS.ErrnoException).code ?? e.name))));
      socket.on('data', (d) => (reply += d.toString('utf8')));
      socket.on('end', () =>
        done(() => {
          const text = reply.replace(/\0/g, '').trim();
          if (/^stream: OK$/.test(text)) return resolve({ clean: true });
          const found = text.match(/^stream: (.+) FOUND$/);
          if (found) return resolve({ clean: false, signature: found[1]!.slice(0, 120) });
          reject(new ScannerUnavailableError(text.slice(0, 80) || 'empty answer'));
        }),
      );
      socket.on('close', () => done(() => reject(new ScannerUnavailableError('connection closed'))));
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        const CHUNK = 64 * 1024;
        for (let o = 0; o < bytes.length; o += CHUNK) {
          const part = bytes.subarray(o, o + CHUNK);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          socket.write(len);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4)); // zero length: end of stream
      });
    });
  }
}
