// One startup probe for cmd/main. Never send a bearer to a stale endpoint.
import net from 'node:net';
import { createUpstream } from './lib/upstream.mjs';

function listening(options) {
  return new Promise(resolve => {
    const socket = net.createConnection(options);
    function finish(ready) {
      socket.destroy();
      resolve(ready);
    }
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(500, () => finish(false));
  });
}

const [socketPath, dataDir] = process.argv.slice(2);
if (!await listening({ path: socketPath })) process.exit(2);
// During CLI sign-in the Host is intentionally stopped.
if (dataDir) {
  const upstream = createUpstream({ dataDir });
  const endpoint = await upstream.endpoint();
  if (!endpoint || !await upstream.token() || !await listening({ host: endpoint.hostname, port: endpoint.port })) process.exit(1);
}
