import Boom from '@hapi/boom'
import { upload } from '#/services/migration.js'

export const uploadRoute = [
  {
    method: 'POST',
    path: '/upload',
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
        console.error('Upload failed:', error)
        throw Boom.internal('Failed to upload file')
      }
    }
  }
]

