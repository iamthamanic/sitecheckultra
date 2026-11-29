import { parentPort } from 'node:worker_threads';
import { analyzePage, needsJsRender } from './analyzer.js';

parentPort.on('message', (msg) => {
  const { taskId, payload, checkSpa } = msg;
  try {
    const pageData = analyzePage(payload);
    const shouldRenderJs = Boolean(checkSpa && needsJsRender(pageData, payload.html));
    parentPort.postMessage({ taskId, ok: true, pageData, shouldRenderJs });
  } catch (err) {
    parentPort.postMessage({ taskId, ok: false, error: err.message || 'Parse error' });
  }
});
