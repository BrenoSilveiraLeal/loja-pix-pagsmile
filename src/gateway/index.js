import { createJuntosSeFazGateway } from './juntosefaz.js';
import { createMockGateway } from './mock.js';
import { createPagsmileGateway } from './pagsmile.js';

export function createGateway(config) {
  if (config.gateway === 'juntosefaz') return createJuntosSeFazGateway(config.juntosefaz);
  if (config.gateway === 'pagsmile') return createPagsmileGateway(config.pagsmile);
  return createMockGateway();
}
