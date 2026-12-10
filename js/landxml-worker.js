import { parseLandXML } from './landxml-parser.js?v=20261208-46';

self.onmessage = async event => {
  try {
    const text = event.data.file ? await event.data.file.text() : event.data.text;
    const data = parseLandXML(text);
    self.postMessage({ ok: true, data });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
