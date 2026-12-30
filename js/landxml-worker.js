import { decodeLandXML, parseLandXML } from './landxml-parser.js?v=20261228-corridor-target-codes-2';

self.onmessage = async event => {
  try {
    const text = event.data.file
      ? decodeLandXML(await event.data.file.arrayBuffer())
      : event.data.text;
    const data = parseLandXML(text);
    self.postMessage({ ok: true, data });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
