import {
  parseSurveyPointText,
  triangulateSurveyPoints
} from './survey-points.js?v=20261216-2';

self.onmessage = async event => {
  try {
    const result = event.data.action === 'parse'
      ? parseSurveyPointText(await event.data.file.text(), event.data.format)
      : triangulateSurveyPoints(event.data.points);
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
};
