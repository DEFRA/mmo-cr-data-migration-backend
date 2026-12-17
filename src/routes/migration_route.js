import Boom from '@hapi/boom'
import Joi from 'joi'
import { mainLoop } from '#/services/migration.js'

export const migration = [
  {
    method: 'POST',
    path: '/migration',
    options: {
      validate: {
        payload: Joi.object({
          file: Joi.string().trim().min(1).max(255).required()
        })
      }
    },
    handler: async (request, h) => {
      try {
        const { file } = request.payload

        const result = await mainLoop(file)

        return h.response(result).code(result.status === 'failed' ? 422 : 200)
      } catch (err) {
        request.logger?.error(err, 'Migration failed')

        throw Boom.badImplementation(err.message)
      }
    }
  }
]
