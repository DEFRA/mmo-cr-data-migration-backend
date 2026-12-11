import Boom from '@hapi/boom';
import { mainLoop } from '#/services/migration.js';

export const migration = [
  {
    method: 'POST',
    path: '/migration',
    handler: async (request, h) => {
      try {
        const { file } = request.payload;

        const result = await mainLoop(file);

        return h.response(result).code(200);
      } catch (err) {
        request.logger?.error(err);

        return Boom.badImplementation(err.message);
      }
    }
  }
];