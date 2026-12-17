import Boom from '@hapi/boom'
import Joi from 'joi'
import { upload } from '#/services/migration.js'

export const uploadRoute = [
  {
    method: 'POST',
    path: '/upload',
    options: {
      validate: {
        payload: Joi.object({
          objectKey: Joi.string()
            .trim()
            .max(255)
            .pattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
            .custom((value, helpers) =>
              value.toLowerCase() === 'p0data.json'
                ? helpers.error('any.invalid')
                : value
            )
            .required(),
          input: Joi.alternatives().try(Joi.array(), Joi.object()).required()
        })
      }
    },
    handler: async (request, h) => {
      try {
        const { objectKey, input } = request.payload

        await upload(objectKey, input)

        return h
          .response({
            message: 'File uploaded successfully',
            objectKey
          })
          .code(200)
      } catch (error) {
        request.logger?.error(error, 'Upload failed')
        throw Boom.internal(error.message)
      }
    }
  }
]
