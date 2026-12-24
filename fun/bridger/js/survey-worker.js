import { prepareRiver } from './mission.js';
import { isWorkshop, prepareWorkshop } from './workshop.js';

// Solve a workshop river, or an incoming procedural link and its alternative
// hints, before play.
self.onmessage = ({ data: seed }) => {
  try { self.postMessage(isWorkshop(seed) ? prepareWorkshop(seed) : prepareRiver(seed)); }
  catch (error) { self.postMessage({ error: error.message }); }
};
