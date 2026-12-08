import { grayscale, createTemplate, findTemplate } from './pixel-tracker.js';

let template;
let previous;
let dimensions;
self.onmessage = ({ data }) => {
  try {
    const pixels = grayscale(new Uint8ClampedArray(data.pixels));
    if (data.type === 'init') {
      dimensions = { width: data.width, height: data.height };
      template = createTemplate(pixels, data.width, data.height, data.box);
      previous = { x: template.x, y: template.y };
      self.postMessage({ id: data.id, ready: true });
    } else {
      if (!template) throw new Error('Tracker is not initialized.');
      const result = findTemplate(pixels, dimensions.width, dimensions.height, template, previous);
      if (result.accepted) previous = { x: result.x, y: result.y };
      self.postMessage({ id: data.id, ...result });
    }
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
